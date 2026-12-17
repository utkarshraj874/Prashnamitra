import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowUp,
  BookOpen,
  Check,
  FileText,
  LoaderCircle,
  MessageSquareText,
  Plus,
  Sparkles,
  UploadCloud,
  X,
} from "lucide-react";

const CURRENT_THREAD_KEY = "prashnamitra.current-thread";
const HISTORY_PREFIX = "prashnamitra.history.";
const SUGGESTIONS = [
  { title: "Summarize this document", detail: "Get the key takeaways", icon: BookOpen },
  { title: "Create a study guide", detail: "Review important concepts", icon: Sparkles },
  { title: "Generate questions", detail: "Test your understanding", icon: MessageSquareText },
  { title: "Calculate 25% of 800", detail: "Try the built-in calculator", icon: ArrowUp },
];

function readHistory(threadId) {
  try {
    const saved = localStorage.getItem(`${HISTORY_PREFIX}${threadId}`);
    return saved ? JSON.parse(saved) : [];
  } catch {
    return [];
  }
}

function getErrorMessage(error) {
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}

function getDocumentLabel(filename) {
  return filename.replace(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}_/i,
    "",
  );
}

export default function App() {
  const [threadId, setThreadId] = useState(
    () => localStorage.getItem(CURRENT_THREAD_KEY) || crypto.randomUUID(),
  );
  const [messages, setMessages] = useState(() =>
    readHistory(localStorage.getItem(CURRENT_THREAD_KEY) || threadId),
  );
  const [question, setQuestion] = useState("");
  const [documents, setDocuments] = useState([]);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");
  const [contextMessage, setContextMessage] = useState(null);
  const fileInput = useRef(null);
  const textarea = useRef(null);
  const endOfMessages = useRef(null);

  useEffect(() => {
    localStorage.setItem(CURRENT_THREAD_KEY, threadId);
    localStorage.setItem(`${HISTORY_PREFIX}${threadId}`, JSON.stringify(messages));
  }, [threadId, messages]);

  useEffect(() => {
    fetch("/api/documents")
      .then(async (response) => {
        if (!response.ok) {
          const body = await response.json();
          throw new Error(body.detail || "Could not load indexed documents.");
        }
        return response.json();
      })
      .then((data) => setDocuments(data.documents || []))
      .catch(() => {
        // Document listing is optional until a document index exists.
      });
  }, []);

  useEffect(() => {
    endOfMessages.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, busy]);

  useEffect(() => {
    const handleShortcut = (event) => {
      if (!busy && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        startNewChat();
      }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [busy]);

  const startNewChat = () => {
    if (busy) return;
    const nextThread = crypto.randomUUID();
    setThreadId(nextThread);
    setMessages([]);
    setError("");
    setContextMessage(null);
    setQuestion("");
  };

  const uploadFile = async (file) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".pdf")) {
      setError("Choose a PDF file to upload.");
      return;
    }

    setError("");
    setUploading(true);
    const formData = new FormData();
    formData.append("file", file);

    try {
      const response = await fetch("/api/upload", { method: "POST", body: formData });
      const body = await response.json();
      if (!response.ok) throw new Error(body.detail || "The PDF could not be uploaded.");
      setDocuments((current) =>
        current.includes(body.filename) ? current : [...current, body.filename],
      );
    } catch (uploadError) {
      setError(getErrorMessage(uploadError));
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  const sendMessage = async (value) => {
    const text = value.trim();
    if (!text || busy) return;

    const userMessage = { role: "user", content: text };
    const previousMessages = messages;
    setMessages((current) => [...current, userMessage]);
    setQuestion("");
    setError("");
    setBusy(true);

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: text,
          thread_id: threadId,
          history_messages: previousMessages.slice(-8),
        }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.detail || "The answer could not be generated.");
      setMessages((current) => [
        ...current,
        {
          role: "assistant",
          content: body.answer || "I could not generate a response.",
          context: body.context || "",
          route: body.route || "general",
        },
      ]);
    } catch (chatError) {
      setError(getErrorMessage(chatError));
    } finally {
      setBusy(false);
      textarea.current?.focus();
    }
  };

  const onSubmit = (event) => {
    event.preventDefault();
    sendMessage(question);
  };

  const onComposerKeyDown = (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      sendMessage(question);
    }
  };

  const visibleDocuments = [
    ...new Map(documents.map((document) => [getDocumentLabel(document), document])).values(),
  ];

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="/" aria-label="PrashnaMitra home">
          <span className="brand-mark"><BookOpen size={19} strokeWidth={2.2} /></span>
          <span className="brand-name">prashna<span>mitra</span></span>
        </a>
        <div className="sidebar-label">WORKSPACE</div>
        <button className="new-chat-button" onClick={startNewChat} disabled={busy}>
          <Plus size={17} />
          <span>New conversation</span>
          <span className="shortcut">⌘ K</span>
        </button>

        <div className="sidebar-section">
          <div className="section-heading">
            <span>YOUR DOCUMENTS</span>
            <button
              className="icon-button add-document"
              onClick={() => fileInput.current?.click()}
              aria-label="Add a PDF"
              disabled={uploading}
            >
              {uploading ? <LoaderCircle className="spin" size={16} /> : <Plus size={17} />}
            </button>
          </div>
          <button
            className={`upload-card${dragging ? " is-dragging" : ""}`}
            onClick={() => fileInput.current?.click()}
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              uploadFile(event.dataTransfer.files[0]);
            }}
            disabled={uploading}
          >
            <span className="upload-icon">
              {uploading ? <LoaderCircle className="spin" size={18} /> : <UploadCloud size={18} />}
            </span>
            <span className="upload-copy">
              <strong>{uploading ? "Indexing PDF..." : "Add a document"}</strong>
              <small>PDF up to 20 MB · drop or browse</small>
            </span>
          </button>
          <input
            ref={fileInput}
            className="visually-hidden"
            type="file"
            accept=".pdf,application/pdf"
            onChange={(event) => uploadFile(event.target.files?.[0])}
          />
          <div className="document-list">
            {visibleDocuments.map((document) => (
              <div className="document-item" key={document} title={document}>
                <span className="document-icon"><FileText size={15} /></span>
                <span className="document-name">{getDocumentLabel(document)}</span>
                <Check className="document-check" size={14} />
              </div>
            ))}
            {!documents.length && !uploading && (
              <p className="empty-documents">Your indexed PDFs will show up here.</p>
            )}
          </div>
        </div>

        <div className="sidebar-footer">
          <div className="status-dot" />
          <span>Workspace active</span>
          <span className="footer-version">AI workspace</span>
        </div>
      </aside>

      <main className="main-panel">
        <header className="topbar">
          <div className="breadcrumb">
            <span className="breadcrumb-muted">Workspace</span>
            <span className="breadcrumb-divider">/</span>
            <span>{messages.length ? "New conversation" : "Ask your documents"}</span>
          </div>
          <div className="topbar-right">
            <span className="model-indicator"><span className="model-dot" /> AI assistant</span>
            <span className="topbar-avatar">P</span>
          </div>
        </header>

        <section className={`conversation${messages.length ? " has-messages" : ""}`}>
          {messages.length === 0 ? (
            <div className="welcome">
              <div className="welcome-eyebrow"><span className="eyebrow-line" /> YOUR DOCUMENTS, IN CONTEXT</div>
              <h1>Good questions<br /><span>start here.</span></h1>
              <p className="welcome-description">
                Ask anything about your PDFs, get a clear summary, or turn your notes into a study guide.
              </p>
              <div className="suggestion-grid">
                {SUGGESTIONS.map(({ title, detail, icon: Icon }) => (
                  <button className="suggestion-card" key={title} onClick={() => sendMessage(title)}>
                    <span className="suggestion-icon"><Icon size={17} /></span>
                    <span className="suggestion-text">
                      <strong>{title}</strong>
                      <small>{detail}</small>
                    </span>
                    <ArrowUp className="suggestion-arrow" size={15} />
                  </button>
                ))}
              </div>
              {!documents.length && (
                <div className="welcome-note">
                  <span className="note-icon"><FileText size={15} /></span>
                  <span><strong>Start with a PDF</strong> — add one from the left to ask document-specific questions.</span>
                </div>
              )}
            </div>
          ) : (
            <div className="message-list">
              {messages.map((message, index) => (
                <article className={`message message-${message.role}`} key={`${index}-${message.role}`}>
                  <div className={`message-avatar ${message.role === "assistant" ? "assistant-avatar" : ""}`}>
                    {message.role === "assistant" ? <Sparkles size={16} /> : "Y"}
                  </div>
                  <div className="message-body">
                    <div className="message-meta">
                      <strong>{message.role === "assistant" ? "PrashnaMitra" : "You"}</strong>
                      {message.route && message.route !== "general" && (
                        <span className="route-badge">{message.route.replace("_", " ")}</span>
                      )}
                    </div>
                    <div className="message-content">{message.content}</div>
                    {message.context && (
                      <button
                        className="context-toggle"
                        onClick={() => setContextMessage(contextMessage === index ? null : index)}
                      >
                        <FileText size={14} />
                        {contextMessage === index ? "Hide sources" : "View document context"}
                      </button>
                    )}
                    {contextMessage === index && (
                      <div className="context-panel">{message.context}</div>
                    )}
                  </div>
                </article>
              ))}
              {busy && (
                <article className="message message-assistant">
                  <div className="message-avatar assistant-avatar"><Sparkles size={16} /></div>
                  <div className="message-body">
                    <div className="message-meta"><strong>PrashnaMitra</strong></div>
                    <div className="thinking"><span /><span /><span /> <small>Thinking through it</small></div>
                  </div>
                </article>
              )}
              <div ref={endOfMessages} />
            </div>
          )}
        </section>

        <div className="composer-area">
          {error && (
            <div className="error-banner" role="alert">
              <AlertCircle size={16} />
              <span>{error}</span>
              <button onClick={() => setError("")} aria-label="Dismiss error"><X size={15} /></button>
            </div>
          )}
          <form className="composer" onSubmit={onSubmit}>
            <textarea
              ref={textarea}
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              onKeyDown={onComposerKeyDown}
              placeholder="Ask a question or give PrashnaMitra a task..."
              rows={1}
              maxLength={4000}
              aria-label="Your message"
              disabled={busy}
            />
            <div className="composer-bottom">
              <div className="composer-hint">
                <button type="button" className="attach-button" onClick={() => fileInput.current?.click()}>
                  <Plus size={15} /><span>Add PDF</span>
                </button>
                <span className="hint-divider" />
                <span>Shift + Enter for a new line</span>
              </div>
              <button className="send-button" type="submit" disabled={!question.trim() || busy} aria-label="Send message">
                {busy ? <LoaderCircle className="spin" size={17} /> : <ArrowUp size={18} />}
              </button>
            </div>
          </form>
          <p className="disclaimer">
            PrashnaMitra can make mistakes. Check important information against your source documents.
          </p>
        </div>
      </main>
    </div>
  );
}
