from pathlib import Path
from typing import Literal
from uuid import uuid4

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from config.settings import CHROMA_DIR, UPLOAD_DIR
from src.agent import AgentManager
from src.embeddings import EmbeddingGenerator
from src.loader import PDFLoader
from src.logger import logger
from src.splitter import DocumentSplitter
from src.utils import delete_file
from src.vectordb import VectorStoreManager

MAX_UPLOAD_BYTES = 20 * 1024 * 1024
FRONTEND_DIST = Path(__file__).resolve().parent / "frontend" / "dist"

app = FastAPI(title="PrashnaMitra API")
vectorstore = None
agent = None


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=4000)


class ChatRequest(BaseModel):
    question: str = Field(min_length=1, max_length=4000)
    thread_id: str = Field(min_length=1, max_length=255)
    history_messages: list[ChatMessage] = Field(default_factory=list, max_length=8)


def _get_vectorstore():
    global vectorstore
    if vectorstore is None and (CHROMA_DIR / "chroma.sqlite3").is_file():
        try:
            vectorstore = VectorStoreManager(persist_directory=CHROMA_DIR).load_vectorstore()
        except Exception as exc:
            logger.exception("Could not load the persisted document index")
            raise HTTPException(
                status_code=503,
                detail="The document index could not be loaded. Check the embedding API configuration.",
            ) from exc
    return vectorstore


def _get_agent():
    global agent
    if agent is None:
        try:
            agent = AgentManager(vectorstore=_get_vectorstore())
        except ValueError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
    return agent


@app.get("/api/health")
def health():
    return {
        "status": "ok",
        "document_ready": vectorstore is not None or (CHROMA_DIR / "chroma.sqlite3").is_file(),
    }


@app.get("/api/documents")
def documents():
    store = _get_vectorstore()
    if store is None:
        return {"documents": []}

    metadata = store.get(include=["metadatas"]).get("metadatas") or []
    names = sorted({item["source_file"] for item in metadata if item.get("source_file")})
    return {"documents": names}


@app.post("/api/upload")
async def upload_pdf(file: UploadFile = File(...)):
    filename = Path((file.filename or "").replace("\\", "/")).name
    if not filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=415, detail="Only PDF files are supported.")

    content = await file.read(MAX_UPLOAD_BYTES + 1)
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="PDF must be 20 MB or smaller.")
    if not content:
        raise HTTPException(status_code=400, detail="The uploaded PDF is empty.")

    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    pdf_path = UPLOAD_DIR / f"{uuid4().hex}_{filename}"
    try:
        pdf_path.write_bytes(content)
        pages = PDFLoader(pdf_path).load()
        chunks = DocumentSplitter().split(pages)
        if not chunks:
            raise HTTPException(status_code=422, detail="No readable text was found in the PDF.")

        embeddings = EmbeddingGenerator().get_embedding_model()
        from langchain_chroma import Chroma

        global vectorstore, agent
        vectorstore = Chroma.from_documents(
            documents=chunks,
            embedding=embeddings,
            persist_directory=str(CHROMA_DIR),
        )
        if agent is not None:
            agent.vectorstore = vectorstore
        return {"filename": filename, "pages": len(pages), "chunks": len(chunks)}
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("PDF upload and indexing failed")
        raise HTTPException(
            status_code=503,
            detail="The PDF could not be indexed. Check the embedding API configuration and server logs.",
        ) from exc
    finally:
        delete_file(pdf_path)
        await file.close()


@app.post("/api/chat")
def chat(payload: ChatRequest):
    question = payload.question.strip()
    if not question:
        raise HTTPException(status_code=422, detail="Please enter a question.")

    manager = _get_agent()
    store = _get_vectorstore()
    if store is not None:
        manager.vectorstore = store

    result = manager.process(
        question,
        vectorstore=store,
        thread_id=payload.thread_id,
        history_messages=[message.model_dump() for message in payload.history_messages],
    )
    return {
        "answer": result.get("answer", ""),
        "context": result.get("context", ""),
        "route": result.get("route", "general"),
        "error": result.get("error", ""),
    }


@app.get("/")
def frontend():
    index = FRONTEND_DIST / "index.html"
    if not index.is_file():
        return {
            "message": "Frontend is not built. Run `npm --prefix frontend run build` to create it."
        }
    from fastapi.responses import FileResponse

    return FileResponse(index)


if FRONTEND_DIST.is_dir():
    app.mount("/", StaticFiles(directory=FRONTEND_DIST), name="frontend-assets")
