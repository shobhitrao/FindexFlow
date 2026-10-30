"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangeEvent, DragEvent, FormEvent, KeyboardEvent } from "react";

const API = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000").replace(/\/$/, "");

type Doc = {
  id: string;
  filename: string;
  page_count: number;
  chunk_count: number;
  uploaded_at: string;
  byte_size: number;
};
type Source = { filename: string; page_number: number; text: string; score: number };
type Message = { role: "user" | "assistant"; content: string; sources?: Source[] };

const prompts = [
  "Give me a quick overview of my documents",
  "What are the key dates and deadlines?",
  "Summarize the most important recommendations",
];

export default function HomePage() {
  const [docs, setDocs] = useState<Doc[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [question, setQuestion] = useState("");
  const [online, setOnline] = useState(false);
  const [ollama, setOllama] = useState(false);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    try {
      const [docRes, healthRes] = await Promise.all([
        fetch(API + "/api/documents"),
        fetch(API + "/api/health"),
      ]);
      if (!docRes.ok) throw new Error();
      setDocs((await docRes.json()) as Doc[]);
      const health = healthRes.ok ? await healthRes.json() : null;
      setOnline(true);
      setOllama(Boolean(health?.ollama_available && health?.configured_model_available));
      setError("");
    } catch {
      setOnline(false);
      setOllama(false);
      setError("Backend se connection nahi ho raha. FastAPI server start karo.");
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages, loading]);

  async function uploadFiles(fileList: FileList | File[]) {
    const files = Array.from(fileList).filter((f) => f.name.toLowerCase().endsWith(".pdf"));
    if (!files.length) { setError("Sirf PDF files upload kar sakte ho."); return; }
    setUploading(true);
    setError("");
    setNotice("");
    let added = 0;
    let skipped = 0;
    for (const file of files) {
      const form = new FormData();
      form.append("file", file);
      try {
        const response = await fetch(API + "/api/documents/upload", { method: "POST", body: form });
        const data = await response.json();
        if (!response.ok) throw new Error(data.detail || "Upload fail hua.");
        if (data.status === "duplicate") skipped += 1;
        else added += 1;
      } catch (e) {
        setError(file.name + ": " + (e instanceof Error ? e.message : "Upload fail hua."));
      }
    }
    await refresh();
    if (added || skipped) {
      setNotice(added + " PDF indexed" + (added === 1 ? "" : "s") +
        (skipped ? " Â· " + skipped + " already indexed" : ""));
    }
    setUploading(false);
    setMenuOpen(false);
  }

  function onFileChange(event: ChangeEvent<HTMLInputElement>) {
    if (event.target.files?.length) void uploadFiles(event.target.files);
    event.target.value = "";
  }

  async function removeDoc(doc: Doc) {
    setError("");
    try {
      const response = await fetch(API + "/api/documents/" + encodeURIComponent(doc.id), { method: "DELETE" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || "Delete fail hua.");
      setDocs((current) => current.filter((item) => item.id !== doc.id));
      setNotice(doc.filename + " library se hata diya.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Delete fail hua.");
    }
  }

  async function sendQuestion() {
    const text = question.trim();
    if (!text || loading || !docs.length) return;
    setQuestion("");
    setError("");
    setNotice("");
    setMessages((current) => [...current, { role: "user", content: text }]);
    setLoading(true);
    try {
      const response = await fetch(API + "/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: text, top_k: 4, minimum_score: 0.35 }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || "Jawab nahi aa paya.");
      setMessages((current) => [...current, {
        role: "assistant",
        content: data.answer,
        sources: data.sources || [],
      }]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Jawab nahi aa paya.");
    } finally {
      setLoading(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void sendQuestion();
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void sendQuestion();
    }
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    if (event.dataTransfer.files.length) void uploadFiles(event.dataTransfer.files);
  }

  const hasMessages = messages.length > 0;

  return (
    <div className="site-shell">
      <aside className={menuOpen ? "sidebar sidebar-open" : "sidebar"}>
        <div className="brand">
          <div className="brand-mark">F</div>
          <div><strong>FindexFlow</strong><small>DOCUMENT INTELLIGENCE</small></div>
          <button className="close-menu" aria-label="Close menu" onClick={() => setMenuOpen(false)}>Ã—</button>
        </div>

        <div className="side-label">WORKSPACE</div>
        <div className="workspace">
          <span className="workspace-icon">âŒ‚</span>
          <span><b>Personal library</b><small>Local workspace</small></span>
          <i>âŒ„</i>
        </div>
        <button className="new-chat" onClick={() => { setMessages([]); setMenuOpen(false); }}>
          <span>ï¼‹</span> New conversation
        </button>

        <div className="library-title">
          <span>YOUR DOCUMENTS</span><b>{docs.length}</b>
        </div>
        <div className="doc-list">
          {docs.map((doc) => (
            <div className="doc-row" key={doc.id}>
              <div className="pdf-tag">PDF</div>
              <div className="doc-name">
                <strong title={doc.filename}>{doc.filename}</strong>
                <small>{doc.page_count} pages Â· {doc.chunk_count} passages</small>
              </div>
              <button className="remove-doc" title="Remove document" aria-label={"Remove " + doc.filename} onClick={() => void removeDoc(doc)}>Ã—</button>
            </div>
          ))}
          {!docs.length && <div className="empty-library"><span>â–¤</span><b>No documents yet</b><small>Your PDFs will appear here.</small></div>}
        </div>

        <div
          className={dragging ? "upload-zone upload-active" : "upload-zone"}
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
        >
          <input ref={inputRef} type="file" accept=".pdf,application/pdf" multiple hidden onChange={onFileChange} />
          <div className="upload-icon">â†‘</div>
          <b>{uploading ? "Indexing PDFsâ€¦" : "Add documents"}</b>
          <small>Drop PDFs here or browse</small>
          <button disabled={uploading} onClick={() => inputRef.current?.click()}>Browse files</button>
        </div>

        <div className="privacy">
          <span>â—</span><div><b>Private by default</b><small>Local-first workspace</small></div>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div className="crumbs">
            <button className="menu-button" aria-label="Open menu" onClick={() => setMenuOpen(true)}>â˜°</button>
            <span>Workspace</span><i>/</i><b>Knowledge assistant</b>
          </div>
          <div className="top-actions">
            <div className={online && ollama ? "status status-good" : "status"}>
              <span />{!online ? "Connecting" : ollama ? "AI ready" : "Backend connected"}
            </div>
            <div className="avatar">A</div>
          </div>
        </header>

        <section className={hasMessages ? "main-content has-chat" : "main-content"}>
          {!hasMessages ? (
            <div className="welcome">
              <div className="eyebrow"><span>âœ¦</span> YOUR DOCUMENTS, IN CONVERSATION</div>
              <h1>Everything you need,<br /><em>already in your files.</em></h1>
              <p className="intro">Ask a question. Get a clear answer grounded in your PDFs, with the exact pages that support it.</p>
              <div className="trust-row"><span>â—ˆ &nbsp;Answers with sources</span><i /><span>âŒ‚ &nbsp;Local-first workspace</span></div>

              {docs.length ? (
                <div className="suggestions">
                  <div className="suggestion-label">A FEW WAYS TO BEGIN</div>
                  <div className="suggestion-grid">
                    {prompts.map((prompt, i) => (
                      <button key={prompt} onClick={() => setQuestion(prompt)}>
                        <span className={"suggestion-icon icon-" + i}>{i === 0 ? "âœ¦" : i === 1 ? "â—·" : "â‰‹"}</span>
                        <span>{prompt}</span><i>â†—</i>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="first-file">
                  <div className="first-file-icon">ï¼‹</div>
                  <div><b>Start with a PDF</b><p>Add a report, handbook, or notes to create your searchable library.</p></div>
                  <button onClick={() => inputRef.current?.click()}>Choose PDF</button>
                </div>
              )}
            </div>
          ) : (
            <div className="conversation">
              <div className="conversation-top">
                <div><div className="eyebrow"><span>âœ¦</span> DOCUMENT ASSISTANT</div><h2>Conversation</h2></div>
                <button className="start-over" onClick={() => setMessages([])}>Start over</button>
              </div>
              {messages.map((message, index) => (
                <article className={"message message-" + message.role} key={index}>
                  <div className="message-avatar">{message.role === "user" ? "A" : "f"}</div>
                  <div className="message-body">
                    <div className="message-name">{message.role === "user" ? "You" : "FindexFlow"}
                      {message.role === "assistant" && <span>GROUNDED ANSWER</span>}
                    </div>
                    <div className="message-text">{message.content}</div>
                    {!!message.sources?.length && (
                      <div className="sources">
                        <div className="sources-title"><b>Sources</b><small>{message.sources.length} passages</small></div>
                        <div className="source-grid">
                          {message.sources.map((source, i) => (
                            <div className="source" key={source.filename + source.page_number + i}>
                              <span className="source-index">[{i + 1}]</span>
                              <div><b>{source.filename}</b><small>Page {source.page_number} Â· match {source.score.toFixed(2)}</small><p>{source.text}</p></div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </article>
              ))}
              {loading && <div className="message message-assistant"><div className="message-avatar">F</div><div className="message-body"><div className="message-name">FindexFlow</div><div className="typing"><span /><span /><span /><i>Searching your documents</i></div></div></div>}
              <div ref={endRef} />
            </div>
          )}

          {error && <div className="notice error" role="alert"><b>!</b>{error}<button onClick={() => setError("")}>Ã—</button></div>}
          {notice && !error && <div className="notice success" role="status"><b>âœ“</b>{notice}<button onClick={() => setNotice("")}>Ã—</button></div>}

          <div className="composer-wrap">
            {!online && <div className="backend-hint">Start the backend server to upload and chat.</div>}
            {online && !ollama && <div className="backend-hint">Start Ollama and load a model to generate answers.</div>}
            <form className="composer" onSubmit={submit}>
              <textarea
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={onKeyDown}
                placeholder={docs.length ? "Ask anything about your documentsâ€¦" : "Add a PDF first to start a conversation"}
                rows={1}
                disabled={!online || !ollama || !docs.length || loading}
                aria-label="Ask your documents"
              />
              <div className="composer-bottom">
                <span className="grounding"><i /> Answers grounded in your PDFs</span>
                <div><small>Enter to send Â· Shift + Enter for a new line</small>
                  <button type="submit" aria-label="Send question" disabled={!question.trim() || !online || !docs.length || loading}>â†‘</button>
                </div>
              </div>
            </form>
            <div className="disclaimer">FindexFlow can make mistakes. Check cited pages for important details.</div>
          </div>
        </section>
      </main>
    </div>
  );
}


