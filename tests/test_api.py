from fastapi.testclient import TestClient

import api


def test_chat_endpoint_passes_history_and_returns_agent_result(monkeypatch):
    class FakeAgent:
        vectorstore = None

        def process(self, question, vectorstore, thread_id, history_messages):
            assert question == "What is the main idea?"
            assert vectorstore == "test-store"
            assert thread_id == "thread-123"
            assert history_messages == [{"role": "user", "content": "Summarize this."}]
            return {
                "answer": "The main idea is...",
                "context": "Source passage",
                "route": "rag",
                "error": "",
            }

    monkeypatch.setattr(api, "_get_agent", lambda: FakeAgent())
    monkeypatch.setattr(api, "_get_vectorstore", lambda: "test-store")

    response = TestClient(api.app).post(
        "/api/chat",
        json={
            "question": "What is the main idea?",
            "thread_id": "thread-123",
            "history_messages": [{"role": "user", "content": "Summarize this."}],
        },
    )

    assert response.status_code == 200
    assert response.json() == {
        "answer": "The main idea is...",
        "context": "Source passage",
        "route": "rag",
        "error": "",
    }


def test_upload_endpoint_rejects_non_pdf_files():
    response = TestClient(api.app).post(
        "/api/upload",
        files={"file": ("notes.txt", b"not a PDF", "text/plain")},
    )

    assert response.status_code == 415
    assert response.json()["detail"] == "Only PDF files are supported."
