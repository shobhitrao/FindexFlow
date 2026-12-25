/**
 * FindexFlow - AI Knowledge Workspace
 * frontend/app/page.tsx
 *
 * Core interactive chat, document management, and live citations interface.
 * https://findexflow.app
 */

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  ChangeEvent,
  DragEvent,
  FormEvent,
  KeyboardEvent,
} from "react";

import { startDemoSession } from "./demoAuth";
import { AuthProvider, useAuth } from "./context/AuthContext";
import type { ModalAuthUser } from "./components/LoginModal";
import {
  FALLBACK_PREVIEW_DATA,
  fetchPreviewWorkspaceData,
} from "./previewData";
import type { PreviewConversationDetail } from "./previewData";

const API = (
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000"
).replace(/\/$/, "");

function authFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const token =
    typeof window !== "undefined"
      ? localStorage.getItem("findexflow_token")
      : null;
  const headers = new Headers(init.headers || {});
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  return fetch(url, {
    ...init,
    credentials: "include",
    headers,
  });
}

type User = {
  id: string;
  email: string;
  display_name: string;
  role?: "user" | "demo";
  is_demo?: boolean;
  created_at?: string;
};

type Doc = {
  id: string;
  filename: string;
  page_count: number;
  chunk_count: number;
  uploaded_at: string;
  byte_size: number;
};

type Source = {
  filename: string;
  page_number: number;
  text: string;
  score: number;
};

type Message = {
  role: "user" | "assistant";
  content: string;
  sources?: Source[];
  created_at?: string;
};

type GroupedPage = {
  page_number: number;
  count: number;
  indices: number[];
  maxScore: number;
  filename: string;
};

function getGroupedSources(sources: Source[]): GroupedPage[] {
  const map = new Map<number, GroupedPage>();
  sources.forEach((src, idx) => {
    const existing = map.get(src.page_number);
    if (existing) {
      existing.count += 1;
      existing.indices.push(idx);
      if (src.score > existing.maxScore) {
        existing.maxScore = src.score;
      }
    } else {
      map.set(src.page_number, {
        page_number: src.page_number,
        count: 1,
        indices: [idx],
        maxScore: src.score,
        filename: src.filename,
      });
    }
  });

  return Array.from(map.values()).sort((a, b) => a.page_number - b.page_number);
}

type Conversation = {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  message_count: number;
};

function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + " " + sizes[i];
}

function getRelativeTime(dateString: string): string {
  try {
    const date = new Date(dateString);
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffMins = Math.floor(diffMs / (1000 * 60));
    if (diffMins < 1) return "Just now";
    if (diffMins < 60) return `${diffMins} min ago`;
    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24) return `${diffHours} hour${diffHours === 1 ? "" : "s"} ago`;
    const diffDays = Math.floor(diffHours / 24);
    if (diffDays < 7) return `${diffDays} day${diffDays === 1 ? "" : "s"} ago`;
    return date.toLocaleDateString();
  } catch {
    return "Recent";
  }
}

function formatMessageTimestamp(dateString?: string): string {
  if (!dateString) return "Just now";
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return "Just now";
  const now = new Date();
  const timeStr = date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (date.toDateString() === now.toDateString()) return `Today, ${timeStr}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return `Yesterday, ${timeStr}`;
  return `${date.toLocaleDateString([], { month: "short", day: "numeric" })}, ${timeStr}`;
}

function getFileBadge(filename: string): { label: string; className: string } {
  const ext = filename.split(".").pop()?.toLowerCase();
  if (ext === "pdf") return { label: "PDF", className: "badge-pdf" };
  if (ext === "docx" || ext === "doc") return { label: "DOC", className: "badge-doc" };
  if (ext === "txt") return { label: "TXT", className: "badge-txt" };
  if (ext === "md" || ext === "markdown") return { label: "MD", className: "badge-md" };
  return { label: "DOC", className: "badge-doc" };
}

function getDocSampleQA(filename: string, pageCount: number) {
  const lower = filename.toLowerCase();
  if (lower.includes("resume") || lower.includes("cv") || lower.includes("profile")) {
    return {
      question: "Summarize candidate's key skills & experience",
      answer: "Full Stack Engineer with proven expertise in building high-performance web applications, scalable backend APIs, database management, and cloud architecture...",
      page: 1,
      sources: ["Page 1"],
    };
  }
  if (lower.includes("dbms") || lower.includes("database") || lower.includes("sql")) {
    return {
      question: "Explain normalization in simple terms",
      answer: "Normalization is a process of organizing data in a database to reduce redundancy and eliminate anomalies...",
      page: Math.min(pageCount || 45, 45),
      sources: [`Page ${Math.min(pageCount || 45, 45)}`, `Page ${Math.min(pageCount || 46, 46)}`],
    };
  }
  if (lower.includes("note") || lower.includes("study") || lower.includes("question") || lower.includes("exam")) {
    return {
      question: "Give me a quick overview of key exam topics",
      answer: "Key topics covered include core definitions, fundamental principles, architectural diagrams, and comprehensive review summaries...",
      page: 1,
      sources: ["Page 1", `Page ${Math.min(pageCount || 2, 2)}`],
    };
  }
  return {
    question: `What are the key points in ${filename.length > 25 ? filename.slice(0, 22) + "…" : filename}?`,
    answer: "This document contains structured knowledge passages indexed for instant semantic retrieval, grounded answers, and verified page citations...",
    page: 1,
    sources: ["Page 1"],
  };
}

function renderInlineFormatting(text: string, sources?: Source[]) {
  if (!text) return null;

  // Split on unicode citations (【1†L9-L12】 or 【1】), standard brackets ([1], [Page 1]), bold (**bold**), inline code (`code`), and italics (*italic*)
  const regex = /(【\d+(?:[†‡][^】]*)?】|\[\d+\]|\[Page \d+\]|\*\*.*?\*\*|`.*?`|(?<!\*)\*[^*]+?\*(?!\*))/gi;
  const parts = text.split(regex);

  return parts.map((part, i) => {
    if (!part) return null;

    // Unicode citation format 【1†L9-L12】 or 【1】
    const unicodeMatch = part.match(/^【(\d+)(?:[†‡][^】]*)?】$/);
    if (unicodeMatch) {
      const idx = parseInt(unicodeMatch[1], 10);
      let pageNum = idx;
      if (sources && sources.length >= idx && idx > 0) {
        pageNum = sources[idx - 1].page_number || idx;
      }
      return (
        <span key={i} className="citation-pill" title={`Source citation: Page ${pageNum}`}>
          <span className="citation-dot" aria-hidden="true" /> Page {pageNum}
        </span>
      );
    }

    // Standard citation format [1] or [Page 1]
    if (/^\[\d+\]$/.test(part) || /^\[Page \d+\]$/i.test(part)) {
      const cleanNum = parseInt(part.replace(/[^\d]/g, ""), 10);
      let pageNum = cleanNum;
      if (sources && sources.length >= cleanNum && cleanNum > 0) {
        pageNum = sources[cleanNum - 1].page_number || cleanNum;
      }
      return (
        <span key={i} className="citation-pill" title={`Source citation: Page ${pageNum}`}>
          <span className="citation-dot" aria-hidden="true" /> Page {pageNum}
        </span>
      );
    }

    // Bold formatting **text**
    if (part.startsWith("**") && part.endsWith("**") && part.length >= 4) {
      return <strong key={i} className="highlight-term">{part.slice(2, -2)}</strong>;
    }

    // Inline code `text`
    if (part.startsWith("`") && part.endsWith("`") && part.length >= 2) {
      return (
        <code key={i} className="inline-code">
          {part.slice(1, -1)}
        </code>
      );
    }

    // Italic formatting *text*
    if (part.startsWith("*") && part.endsWith("*") && part.length >= 3) {
      return <em key={i} className="highlight-italic">{part.slice(1, -1)}</em>;
    }

    return part;
  });
}

function CodeBlock({ code, language }: { code: string; language: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard write may fail without HTTPS or permission
    }
  };

  return (
    <div className="code-block-container">
      <div className="code-block-header">
        <span className="code-lang-label">{language || "CODE"}</span>
        <button type="button" className="code-copy-btn" onClick={handleCopy}>
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="code-block-pre">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function TableBlock({ lines, sources }: { lines: string[]; sources?: Source[] }) {
  if (lines.length < 2) return null;

  const parseRow = (line: string) => {
    const trimmed = line.trim();
    const withoutEdges = trimmed.replace(/^\|/, "").replace(/\|$/, "");
    return withoutEdges.split("|").map((cell) => cell.trim());
  };

  const isSeparator = (line: string) => {
    return /^\|?(\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?$/.test(line.trim());
  };

  const headerCells = parseRow(lines[0]);
  const dataRows: string[][] = [];

  for (let i = 1; i < lines.length; i++) {
    if (isSeparator(lines[i])) continue;
    const cells = parseRow(lines[i]);
    if (cells.length > 0 && cells.some((c) => c.length > 0)) {
      dataRows.push(cells);
    }
  }

  return (
    <div className="table-wrapper">
      <table className="formatted-table">
        <thead>
          <tr>
            {headerCells.map((h, i) => (
              <th key={i}>{renderInlineFormatting(h, sources)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {dataRows.map((row, rIdx) => (
            <tr key={rIdx}>
              {row.map((cell, cIdx) => (
                <td key={cIdx}>{renderInlineFormatting(cell, sources)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function isAnswerNotFound(content: string): boolean {
  if (!content) return false;
  const lower = content.toLowerCase();
  return (
    lower.includes("could not find the answer in the uploaded documents") ||
    lower.includes("not found in the uploaded documents") ||
    lower.includes("no relevant excerpts were found in the uploaded documents") ||
    lower.includes("no information found in the uploaded documents") ||
    lower.includes("not present in the uploaded documents") ||
    lower.includes("document search notice")
  );
}

function FormattedMessage({
  content,
  sources,
  isStreaming = false,
}: {
  content: string;
  sources?: Source[];
  isStreaming?: boolean;
}) {
  if (!content) return null;
  const lines = content.split("\n");
  const elements: React.ReactNode[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // 1. Empty lines
    if (!trimmed) {
      elements.push(<div key={`sp-${i}`} style={{ height: 6 }} />);
      i++;
      continue;
    }

    // 2. Fenced Code Block: starts with ```
    if (trimmed.startsWith("```")) {
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++; // skip closing ```
      const fullCode = codeLines.join("\n");
      elements.push(<CodeBlock key={`cb-${i}`} code={fullCode} language={lang} />);
      continue;
    }

    // 3. Markdown Table: starts and ends with |
    if (trimmed.startsWith("|") && trimmed.endsWith("|") && trimmed.includes("|", 1)) {
      const tableLines: string[] = [];
      while (i < lines.length) {
        const cur = lines[i].trim();
        if (cur.startsWith("|") && cur.endsWith("|")) {
          tableLines.push(cur);
          i++;
        } else {
          break;
        }
      }
      elements.push(<TableBlock key={`tbl-${i}`} lines={tableLines} sources={sources} />);
      continue;
    }

    // 3.5. Suppress redundant trailing References/Sources list (already shown in Sources drawer)
    const lower = trimmed.toLowerCase();
    if (
      lower === "reference:" ||
      lower === "references:" ||
      lower === "sources:" ||
      lower === "bibliography:" ||
      lower === "## references" ||
      lower === "### references" ||
      lower === "## sources" ||
      lower === "### sources"
    ) {
      break;
    }

    // 3.6. Highlight "Not Found in Uploaded Documents" Notice Card
    const isNotFoundMatch =
      lower.includes("could not find the answer in the uploaded documents") ||
      lower.includes("not found in the uploaded documents") ||
      lower.includes("no relevant excerpts were found in the uploaded documents") ||
      lower.includes("no information found in the uploaded documents") ||
      lower.includes("not present in the uploaded documents");

    if (isNotFoundMatch) {
      elements.push(
        <div key={`nf-card-${i}`} className="not-found-highlight-card">
          <div className="not-found-card-header">
            <div className="not-found-icon-pulse">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="11" cy="11" r="8" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
                <line x1="8" y1="11" x2="14" y2="11" />
              </svg>
            </div>
            <div className="not-found-card-text">
              <span className="not-found-tag">Document search notice</span>
              <h4 className="not-found-main-title">I could not find the answer in the uploaded documents.</h4>
            </div>
          </div>
          <p className="not-found-subtext">
            The indexed pages in your uploaded documents do not contain passages directly matching this question.
          </p>
          <div className="not-found-tips">
            <span className="not-found-tips-title">Tips</span>
            <ul className="not-found-tips-list">
              <li>Try searching with different keywords, synonyms, or specific topic names.</li>
              <li>Check if the relevant document is uploaded or if an active document scope filter is enabled.</li>
              <li>Answers are strictly restricted to your uploaded documents to ensure verified accuracy.</li>
            </ul>
          </div>
        </div>
      );

      // Stop parsing any further lines to ensure no external general knowledge is ever rendered
      break;
    }

    // 4. Badges (Document-Based Answer / General Knowledge / Supplementary Knowledge)
    if (
      trimmed.startsWith("**Document-Based Answer**") ||
      trimmed.startsWith("**PDF-Based Answer**") ||
      trimmed.startsWith("### Document-Based Answer") ||
      trimmed.startsWith("## Document-Based Answer")
    ) {
      elements.push(
        <div key={`doc-${i}`} className="answer-section-badge doc-badge">
          <span className="badge-pulse-dot doc-dot" />
          <svg className="badge-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <polyline points="14 2 14 8 20 8" />
          </svg>
          <span className="badge-title">Document-Based Answer</span>
          <span className="badge-sub-label">Grounded in uploaded document</span>
        </div>
      );
      i++;
      continue;
    }

    if (
      trimmed.startsWith("**General Knowledge**") ||
      trimmed.startsWith("### General Knowledge") ||
      trimmed.startsWith("## General Knowledge")
    ) {
      elements.push(
        <div key={`gk-${i}`} className="answer-section-badge gk-badge">
          <span className="badge-pulse-dot gk-dot" />
          <svg className="badge-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="10" />
            <line x1="2" y1="12" x2="22" y2="12" />
            <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
          </svg>
          <span className="badge-title">General Knowledge</span>
          <span className="badge-sub-label">Supplemental context</span>
        </div>
      );
      i++;
      continue;
    }

    if (
      trimmed.startsWith("**Supplementary Knowledge**") ||
      trimmed.startsWith("### Supplementary Knowledge") ||
      trimmed.startsWith("## Supplementary Knowledge")
    ) {
      elements.push(
        <div key={`supp-${i}`} className="answer-section-badge gk-badge">
          <span className="badge-pulse-dot gk-dot" />
          <svg className="badge-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="16" x2="12" y2="12" />
            <line x1="12" y1="8" x2="12.01" y2="8" />
          </svg>
          <span className="badge-title">Supplementary Knowledge</span>
          <span className="badge-sub-label">Additional context</span>
        </div>
      );
      i++;
      continue;
    }

    // 5. Headings (#, ##, ###, ####, #####, ######)
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const headingText = headingMatch[2].trim();
      if (level === 1) {
        elements.push(
          <h1 key={`h1-${i}`} className="formatted-h1">
            {renderInlineFormatting(headingText, sources)}
          </h1>
        );
      } else if (level === 2) {
        elements.push(
          <h2 key={`h2-${i}`} className="formatted-h2">
            {renderInlineFormatting(headingText, sources)}
          </h2>
        );
      } else if (level === 3) {
        elements.push(
          <h3 key={`h3-${i}`} className="formatted-h3">
            {renderInlineFormatting(headingText, sources)}
          </h3>
        );
      } else {
        // level 4, 5, 6 (e.g. #### Why Use Views?)
        elements.push(
          <h4 key={`h4-${i}`} className="formatted-h4">
            {renderInlineFormatting(headingText, sources)}
          </h4>
        );
      }
      i++;
      continue;
    }

    // 6. Bullets (- , * , • )
    if (/^[-*•]\s+/.test(trimmed)) {
      const bulletText = trimmed.replace(/^[-*•]\s+/, "");
      elements.push(
        <div key={`b-${i}`} className="formatted-bullet">
          <span className="bullet-marker">
            <span className="bullet-glow-dot" />
          </span>
          <div className="bullet-content">{renderInlineFormatting(bulletText, sources)}</div>
        </div>
      );
      i++;
      continue;
    }

    // 7. Numbered lists (1. , 2. ) or bare numbers followed by item on next line
    const numMatch = trimmed.match(/^(\d+)\.\s*(.*)/);
    if (numMatch) {
      if (numMatch[2]) {
        elements.push(
          <div key={`num-${i}`} className="formatted-numbered">
            <span className="num-badge">{numMatch[1]}</span>
            <div className="bullet-content">{renderInlineFormatting(numMatch[2], sources)}</div>
          </div>
        );
      } else if (i + 1 < lines.length && lines[i + 1].trim()) {
        elements.push(
          <div key={`num-${i}`} className="formatted-numbered">
            <span className="num-badge">{numMatch[1]}</span>
            <div className="bullet-content">{renderInlineFormatting(lines[i + 1].trim(), sources)}</div>
          </div>
        );
        i += 2;
        continue;
      }
      i++;
      continue;
    }

    const bareNumMatch = trimmed.match(/^(\d+)$/);
    if (bareNumMatch && i + 1 < lines.length && lines[i + 1].trim()) {
      elements.push(
        <div key={`num-${i}`} className="formatted-numbered">
          <span className="num-badge">{bareNumMatch[1]}</span>
          <div className="bullet-content">{renderInlineFormatting(lines[i + 1].trim(), sources)}</div>
        </div>
      );
      i += 2;
      continue;
    }

    // 8. Standard paragraph
    elements.push(
      <p key={`p-${i}`} className="formatted-paragraph">
        {renderInlineFormatting(line, sources)}
      </p>
    );
    i++;
  }

  if (isStreaming) {
    elements.push(<span key="streaming-cursor" className="streaming-cursor" />);
  }

  return <div className="formatted-message">{elements}</div>;
}

// ==========================================================
// EXECUTIVE PDF GENERATION HELPERS
// ==========================================================
function escapePdfHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function formatPdfInline(text: string): string {
  if (!text) return "";
  let s = escapePdfHtml(text);
  // Bold: **text**
  s = s.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  // Italic: *text*
  s = s.replace(/(?<!\*)\*([^*]+?)\*(?!\*)/g, "<em>$1</em>");
  // Inline code: `code`
  s = s.replace(/`([^`]+)`/g, '<code class="pdf-inline-code">$1</code>');
  // Citations: [Page X], [X], or 【X†...】
  s = s.replace(/(?:【(\d+)(?:[†‡][^】]*)?】|\[(?:Page\s*)?(\d+)\])/gi, (_m, p1, p2) => {
    const num = p1 || p2;
    return `<span class="pdf-citation-tag">Page ${num}</span>`;
  });
  return s;
}

function markdownToPdfHtml(content: string): string {
  if (!content) return "";
  const lines = content.split("\n");
  const htmlParts: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced Code Block
    if (trimmed.startsWith("```")) {
      const lang = escapePdfHtml(trimmed.slice(3).trim());
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      htmlParts.push(`
        <div class="pdf-code-block page-break-avoid">
          ${lang ? `<div class="pdf-code-lang">${lang}</div>` : ""}
          <pre><code>${escapePdfHtml(codeLines.join("\n"))}</code></pre>
        </div>
      `);
      continue;
    }

    // Markdown Table
    if (trimmed.startsWith("|") && trimmed.endsWith("|") && trimmed.includes("|", 1)) {
      const tableLines: string[] = [];
      while (i < lines.length) {
        const cur = lines[i].trim();
        if (cur.startsWith("|") && cur.endsWith("|")) {
          tableLines.push(cur);
          i++;
        } else {
          break;
        }
      }
      if (tableLines.length >= 2) {
        const parseRow = (r: string) =>
          r
            .replace(/^\|/, "")
            .replace(/\|$/, "")
            .split("|")
            .map((c) => c.trim());
        const headerCells = parseRow(tableLines[0]);
        const dataRows: string[][] = [];
        for (let j = 1; j < tableLines.length; j++) {
          if (tableLines[j].replace(/[\s|:-]/g, "").length === 0) continue;
          dataRows.push(parseRow(tableLines[j]));
        }
        let tblHtml = `<div class="pdf-table-wrapper page-break-avoid"><table class="pdf-table"><thead><tr>`;
        headerCells.forEach((h) => {
          tblHtml += `<th>${formatPdfInline(h)}</th>`;
        });
        tblHtml += `</tr></thead><tbody>`;
        dataRows.forEach((row) => {
          tblHtml += `<tr>`;
          row.forEach((cell) => {
            tblHtml += `<td>${formatPdfInline(cell)}</td>`;
          });
          tblHtml += `</tr>`;
        });
        tblHtml += `</tbody></table></div>`;
        htmlParts.push(tblHtml);
        continue;
      }
    }

    // Trailing References list suppressor
    const lower = trimmed.toLowerCase();
    if (
      lower === "reference:" ||
      lower === "references:" ||
      lower === "sources:" ||
      lower === "bibliography:" ||
      lower === "## references" ||
      lower === "### references" ||
      lower === "## sources" ||
      lower === "### sources"
    ) {
      break;
    }

    // "Not found in documents" notice
    if (
      lower.includes("could not find the answer in the uploaded documents") ||
      lower.includes("not found in the uploaded documents") ||
      lower.includes("no relevant excerpts were found in the uploaded documents") ||
      lower.includes("no information found in the uploaded documents")
    ) {
      htmlParts.push(`
        <div class="pdf-not-found-card page-break-avoid">
          <div class="pdf-not-found-badge">DOCUMENT SEARCH NOTICE</div>
          <div class="pdf-not-found-title">⚠️ I could not find the answer in the uploaded documents.</div>
          <p class="pdf-not-found-desc">The indexed pages in your uploaded documents do not contain passages matching this inquiry.</p>
        </div>
      `);
      break;
    }

    // Badges
    if (
      trimmed.startsWith("**Document-Based Answer**") ||
      trimmed.startsWith("### Document-Based Answer") ||
      trimmed.startsWith("## Document-Based Answer")
    ) {
      htmlParts.push(`
        <div class="pdf-section-badge pdf-badge-doc">
          <span>📘</span> <strong>Document-Based Answer</strong> — Grounded in uploaded document
        </div>
      `);
      i++;
      continue;
    }
    if (
      trimmed.startsWith("**General Knowledge**") ||
      trimmed.startsWith("### General Knowledge") ||
      trimmed.startsWith("## General Knowledge")
    ) {
      htmlParts.push(`
        <div class="pdf-section-badge pdf-badge-gk">
          <span>🌐</span> <strong>General Knowledge</strong> — Supplemental context
        </div>
      `);
      i++;
      continue;
    }

    // Headings
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const headingText = formatPdfInline(headingMatch[2].trim());
      const tag = level === 1 ? "h2" : level === 2 ? "h3" : level === 3 ? "h4" : "h5";
      htmlParts.push(`<${tag} class="pdf-heading pdf-h${level}">${headingText}</${tag}>`);
      i++;
      continue;
    }

    // Bullet lists
    if (/^[-*•]\s+/.test(trimmed)) {
      const listItems: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        listItems.push(lines[i].trim().replace(/^[-*•]\s+/, ""));
        i++;
      }
      let ulHtml = `<ul class="pdf-bullet-list">`;
      listItems.forEach((li) => {
        ulHtml += `<li>${formatPdfInline(li)}</li>`;
      });
      ulHtml += `</ul>`;
      htmlParts.push(ulHtml);
      continue;
    }

    // Numbered lists
    if (/^\d+\.\s+/.test(trimmed)) {
      const listItems: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        listItems.push(lines[i].trim().replace(/^\d+\.\s+/, ""));
        i++;
      }
      let olHtml = `<ol class="pdf-num-list">`;
      listItems.forEach((li) => {
        olHtml += `<li>${formatPdfInline(li)}</li>`;
      });
      olHtml += `</ol>`;
      htmlParts.push(olHtml);
      continue;
    }

    // Standard paragraph
    htmlParts.push(`<p class="pdf-paragraph">${formatPdfInline(line)}</p>`);
    i++;
  }

  return htmlParts.join("\n");
}

function generateChatPdfHtml({
  title,
  dateStr,
  filterLabel,
  messages,
  userDisplayName,
}: {
  title: string;
  dateStr: string;
  filterLabel: string;
  messages: Message[];
  userDisplayName: string;
}): string {
  const userCount = messages.filter((m) => m.role === "user").length;
  const assistantCount = messages.filter((m) => m.role === "assistant").length;
  const groundedCount = messages.filter(
    (m) => m.role === "assistant" && m.sources && m.sources.length > 0
  ).length;

  let messagesHtml = "";
  messages.forEach((m, idx) => {
    const isUser = m.role === "user";
    if (isUser) {
      messagesHtml += `
        <div class="pdf-msg-card pdf-msg-user page-break-avoid">
          <div class="pdf-msg-header">
            <div class="pdf-msg-sender">
              <span class="pdf-avatar-icon">👤</span>
              <span>${escapePdfHtml(userDisplayName || "User")}</span>
            </div>
            <span class="pdf-msg-num">#${idx + 1}</span>
          </div>
          <div class="pdf-msg-body pdf-user-text">
            ${escapePdfHtml(m.content)}
          </div>
        </div>
      `;
    } else {
      const hasSources = !!m.sources && m.sources.length > 0;
      const isNotFound = isAnswerNotFound(m.content || "");

      let sourcesHtml = "";
      if (hasSources && m.sources && !isNotFound) {
        sourcesHtml += `
          <div class="pdf-sources-section page-break-avoid">
            <div class="pdf-sources-header">
              <span>📌</span> <strong>Verified Document Sources &amp; Citations</strong> (${m.sources.length} passage${m.sources.length > 1 ? "s" : ""}):
            </div>
            <div class="pdf-sources-list">
        `;
        m.sources.forEach((s) => {
          sourcesHtml += `
            <div class="pdf-source-card">
              <div class="pdf-source-top">
                <span class="pdf-source-filename">📄 ${escapePdfHtml(s.filename)}</span>
                <span class="pdf-source-page">Page ${s.page_number}</span>
              </div>
              <div class="pdf-source-quote">“${escapePdfHtml(s.text.replace(/\n+/g, " ").trim())}”</div>
            </div>
          `;
        });
        sourcesHtml += `
            </div>
          </div>
        `;
      }

      messagesHtml += `
        <div class="pdf-msg-card pdf-msg-assistant page-break-avoid">
          <div class="pdf-msg-header">
            <div class="pdf-msg-sender">
              <span class="pdf-avatar-icon">✦</span>
              <span>FindexFlow Assistant</span>
              ${
                hasSources
                  ? `<span class="pdf-grounded-pill">✓ Grounded in Document</span>`
                  : isNotFound
                  ? `<span class="pdf-not-grounded-pill">⚠️ Not In Documents</span>`
                  : ""
              }
            </div>
            <span class="pdf-msg-num">#${idx + 1}</span>
          </div>
          <div class="pdf-msg-body">
            ${markdownToPdfHtml(m.content)}
            ${sourcesHtml}
          </div>
        </div>
      `;
    }
  });

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>FindexFlow - ${escapePdfHtml(title)}</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 15mm 12mm 16mm 12mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      color: #0f172a;
      background: #ffffff;
      margin: 0;
      padding: 0;
      font-size: 13px;
      line-height: 1.6;
    }
    .pdf-container {
      max-width: 820px;
      margin: 0 auto;
      padding: 10px 0;
    }
    .pdf-header {
      border-bottom: 2px solid #0f172a;
      padding-bottom: 14px;
      margin-bottom: 16px;
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
    }
    .pdf-brand-title {
      font-size: 22px;
      font-weight: 800;
      color: #0b192c;
      letter-spacing: -0.5px;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .pdf-brand-sub {
      font-size: 12px;
      color: #64748b;
      font-weight: 500;
      margin-top: 3px;
    }
    .pdf-header-badge {
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      color: #4338ca;
      background: #eef2ff;
      border: 1px solid #c7d2fe;
      padding: 4px 10px;
      border-radius: 6px;
    }
    .pdf-meta-box {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 12px 16px;
      margin-bottom: 22px;
      font-size: 12px;
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 8px 20px;
    }
    .pdf-meta-item strong {
      color: #475569;
      font-weight: 600;
    }
    .pdf-meta-item span {
      color: #0f172a;
      font-weight: 500;
    }
    .page-break-avoid {
      break-inside: avoid !important;
      page-break-inside: avoid !important;
    }
    .pdf-msg-card {
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      margin-bottom: 16px;
      overflow: hidden;
    }
    .pdf-msg-user {
      background: #f8fafc;
      border-left: 4px solid #3b82f6;
    }
    .pdf-msg-assistant {
      background: #ffffff;
      border-left: 4px solid #4f46e5;
    }
    .pdf-msg-header {
      padding: 7px 14px;
      background: rgba(0, 0, 0, 0.025);
      border-bottom: 1px solid #e2e8f0;
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 11.5px;
      font-weight: 700;
    }
    .pdf-msg-sender {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .pdf-msg-user .pdf-msg-sender {
      color: #1d4ed8;
    }
    .pdf-msg-assistant .pdf-msg-sender {
      color: #3730a3;
    }
    .pdf-msg-num {
      color: #94a3b8;
      font-size: 10.5px;
      font-weight: 500;
    }
    .pdf-msg-body {
      padding: 12px 14px;
      color: #1e293b;
      font-size: 12.5px;
      line-height: 1.6;
    }
    .pdf-user-text {
      white-space: pre-wrap;
      font-weight: 500;
      color: #0f172a;
    }
    .pdf-grounded-pill {
      font-size: 10px;
      font-weight: 600;
      padding: 1px 7px;
      border-radius: 12px;
      background: #ecfdf5;
      color: #047857;
      border: 1px solid #a7f3d0;
      margin-left: 6px;
    }
    .pdf-not-grounded-pill {
      font-size: 10px;
      font-weight: 600;
      padding: 1px 7px;
      border-radius: 12px;
      background: #fffbeb;
      color: #b45309;
      border: 1px solid #fde68a;
      margin-left: 6px;
    }
    .pdf-paragraph {
      margin: 0 0 10px 0;
    }
    .pdf-paragraph:last-child {
      margin-bottom: 0;
    }
    .pdf-heading {
      color: #0f172a;
      font-weight: 700;
      margin: 14px 0 6px 0;
    }
    .pdf-h1, .pdf-h2 {
      font-size: 15px;
      border-bottom: 1px solid #e2e8f0;
      padding-bottom: 3px;
    }
    .pdf-h3 { font-size: 14px; }
    .pdf-h4, .pdf-h5 { font-size: 13px; }
    .pdf-bullet-list, .pdf-num-list {
      margin: 6px 0 10px 0;
      padding-left: 20px;
    }
    .pdf-bullet-list li, .pdf-num-list li {
      margin-bottom: 4px;
    }
    .pdf-inline-code {
      background: #f1f5f9;
      color: #0f172a;
      padding: 1px 5px;
      border-radius: 4px;
      font-family: 'Consolas', 'Courier New', monospace;
      font-size: 11px;
      border: 1px solid #e2e8f0;
    }
    .pdf-citation-tag {
      display: inline-block;
      background: #eef2ff;
      color: #4338ca;
      border: 1px solid #c7d2fe;
      border-radius: 4px;
      padding: 0 5px;
      font-size: 10px;
      font-weight: 600;
      margin: 0 2px;
    }
    .pdf-section-badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 4px 10px;
      border-radius: 6px;
      font-size: 11px;
      font-weight: 600;
      margin: 10px 0;
    }
    .pdf-badge-doc {
      background: #eff6ff;
      color: #1d4ed8;
      border: 1px solid #bfdbfe;
    }
    .pdf-badge-gk {
      background: #f0fdf4;
      color: #15803d;
      border: 1px solid #bbf7d0;
    }
    .pdf-code-block {
      background: #0f172a;
      color: #f8fafc;
      border-radius: 6px;
      padding: 10px 12px;
      margin: 10px 0;
      overflow-x: auto;
    }
    .pdf-code-lang {
      color: #94a3b8;
      font-size: 9.5px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      margin-bottom: 4px;
    }
    .pdf-code-block pre {
      margin: 0;
      font-family: 'Consolas', 'Courier New', monospace;
      font-size: 11px;
      line-height: 1.5;
    }
    .pdf-table-wrapper {
      margin: 12px 0;
      overflow-x: auto;
    }
    .pdf-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 11.5px;
    }
    .pdf-table th, .pdf-table td {
      border: 1px solid #cbd5e1;
      padding: 6px 10px;
      text-align: left;
    }
    .pdf-table th {
      background: #f1f5f9;
      font-weight: 700;
      color: #1e293b;
    }
    .pdf-not-found-card {
      background: #fffbeb;
      border: 1px solid #fde68a;
      border-radius: 6px;
      padding: 10px 12px;
      margin: 10px 0;
    }
    .pdf-not-found-badge {
      font-size: 9.5px;
      font-weight: 700;
      color: #b45309;
      letter-spacing: 0.5px;
    }
    .pdf-not-found-title {
      font-size: 12.5px;
      font-weight: 700;
      color: #92400e;
      margin: 3px 0;
    }
    .pdf-not-found-desc {
      font-size: 11.5px;
      color: #a16207;
      margin: 0;
    }
    .pdf-sources-section {
      margin-top: 14px;
      padding-top: 10px;
      border-top: 1px dashed #cbd5e1;
    }
    .pdf-sources-header {
      font-size: 11px;
      font-weight: 700;
      color: #4338ca;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      margin-bottom: 8px;
    }
    .pdf-source-card {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 7px 10px;
      margin-bottom: 6px;
      font-size: 11px;
    }
    .pdf-source-top {
      display: flex;
      justify-content: space-between;
      font-weight: 600;
      color: #0f172a;
      margin-bottom: 3px;
    }
    .pdf-source-page {
      background: #e0e7ff;
      color: #3730a3;
      padding: 1px 6px;
      border-radius: 4px;
      font-size: 10px;
    }
    .pdf-source-quote {
      color: #475569;
      font-style: italic;
      line-height: 1.45;
    }
    .pdf-footer {
      margin-top: 30px;
      padding-top: 12px;
      border-top: 1px solid #e2e8f0;
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 11px;
      color: #94a3b8;
    }
  </style>
</head>
<body>
  <div class="pdf-container">
    <div class="pdf-header">
      <div>
        <div class="pdf-brand-title">
          <span>✦</span> FindexFlow
        </div>
        <div class="pdf-brand-sub">Enterprise AI Document Intelligence &amp; RAG System</div>
      </div>
      <div class="pdf-header-badge">Executive Conversation Report</div>
    </div>

    <div class="pdf-meta-box page-break-avoid">
      <div class="pdf-meta-item">
        <strong>Conversation Title:</strong> <span>${escapePdfHtml(title)}</span>
      </div>
      <div class="pdf-meta-item">
        <strong>Export Date &amp; Time:</strong> <span>${escapePdfHtml(dateStr)}</span>
      </div>
      <div class="pdf-meta-item">
        <strong>Document Scope Filter:</strong> <span>${escapePdfHtml(filterLabel)}</span>
      </div>
      <div class="pdf-meta-item">
        <strong>Exchanges:</strong> <span>${messages.length} messages (${userCount} questions, ${assistantCount} responses • ${groundedCount} grounded)</span>
      </div>
    </div>

    <div class="pdf-transcript">
      ${messagesHtml}
    </div>

    <div class="pdf-footer page-break-avoid">
      <div>FindexFlow • Confidential &amp; Grounded AI Intelligence</div>
      <div>Exported for ${escapePdfHtml(userDisplayName || "Authenticated User")}</div>
    </div>
  </div>
</body>
</html>`;
}

export default function HomePage() {
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const authCompleteRef = useRef<
    ((authedUser: ModalAuthUser, pendingAction?: (() => void) | null) => void) | null
  >(null);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const savedTheme = localStorage.getItem("findexflow_theme");
      if (savedTheme === "dark" || savedTheme === "light") {
        setTheme(savedTheme);
        document.documentElement.setAttribute("data-theme", savedTheme);
      } else if (
        window.matchMedia &&
        window.matchMedia("(prefers-color-scheme: dark)").matches
      ) {
        setTheme("dark");
        document.documentElement.setAttribute("data-theme", "dark");
      }
    }
  }, []);

  return (
    <AuthProvider
      apiBase={API}
      theme={theme}
      onAuthComplete={(authedUser, pendingAction) => {
        authCompleteRef.current?.(authedUser, pendingAction);
      }}
    >
      <WorkspaceContent
        theme={theme}
        setTheme={setTheme}
        authCompleteRef={authCompleteRef}
      />
    </AuthProvider>
  );
}

function WorkspaceContent({
  theme,
  setTheme,
  authCompleteRef,
}: {
  theme: "light" | "dark";
  setTheme: (next: "light" | "dark") => void;
  authCompleteRef: React.MutableRefObject<
    ((authedUser: ModalAuthUser, pendingAction?: (() => void) | null) => void) | null
  >;
}) {
  const { user, setUser, isGuest, openLoginModal, requireAuth } = useAuth();
  const [previewDetails, setPreviewDetails] = useState<
    Record<string, PreviewConversationDetail>
  >(FALLBACK_PREVIEW_DATA.conversation_details);
  const [authChecking, setAuthChecking] = useState(true);
  const [slowAuthLoad, setSlowAuthLoad] = useState(false);
  const [authError, setAuthError] = useState("");
  const [demoSwitching, setDemoSwitching] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);

  const [docs, setDocs] = useState<Doc[]>([]);
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [scopeMenuOpen, setScopeMenuOpen] = useState(false);
  const selectedDocs = docs.filter((d) => selectedDocIds.includes(d.id));
  const selectedDoc = selectedDocs.length === 1 ? selectedDocs[0] : null;
  const activePreviewDoc = selectedDocs.length > 0 ? selectedDocs[0] : (docs.length > 0 ? docs[0] : null);
  const backgroundDoc = selectedDocs.length > 0
    ? docs.find((d) => !selectedDocIds.includes(d.id)) || null
    : docs.length > 1
    ? docs[1]
    : null;

  function toggleDocSelection(id: string) {
    setSelectedDocIds((prev) =>
      prev.includes(id) ? prev.filter((d) => d !== id) : [...prev, id]
    );
  }

  function selectAllDocs() {
    setSelectedDocIds(docs.map((d) => d.id));
  }

  function clearDocSelection() {
    setSelectedDocIds([]);
  }

  const bgBadge = backgroundDoc
    ? getFileBadge(backgroundDoc.filename)
    : { label: "PDF", className: "badge-pdf" };

  const sampleQA = activePreviewDoc
    ? getDocSampleQA(activePreviewDoc.filename, activePreviewDoc.page_count)
    : {
        question: "What can FindexFlow do with my documents?",
        answer: "FindexFlow indexes your PDFs and documents to answer complex questions, synthesize key takeaways, and provide verified page citations with zero outside hallucinations...",
        page: 2,
        sources: ["Page 1", "Page 2", "Page 4"],
      };

  const [messages, setMessages] = useState<Message[]>([]);
  const [question, setQuestion] = useState("");
  const [online, setOnline] = useState(false);
  const [ollama, setOllama] = useState(false);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadStatusText, setUploadStatusText] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
  const [expandedSources, setExpandedSources] = useState<Record<number, boolean>>({});
  const [copiedPassageId, setCopiedPassageId] = useState<string | null>(null);
  const [messageReactions, setMessageReactions] = useState<Record<number, "like" | "dislike" | null>>({});

  const [activeTab, setActiveTab] = useState<"home" | "documents" | "conversations" | "library" | "settings">("home");
  const [viewMode, setViewMode] = useState<"dashboard" | "chat">("dashboard");
  const [howItWorksOpen, setHowItWorksOpen] = useState(false);
  const [insightsOpen, setInsightsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<"security" | "profile" | "appearance" | "rag" | "data">("security");

  // Password change state
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPasswords, setShowPasswords] = useState(false);
  const [passwordLoading, setPasswordLoading] = useState(false);
  const [passwordSuccess, setPasswordSuccess] = useState("");
  const [passwordError, setPasswordError] = useState("");

  // Profile update state
  const [profileName, setProfileName] = useState("");
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileSuccess, setProfileSuccess] = useState("");
  const [profileError, setProfileError] = useState("");

  // RAG knobs state
  const [topK, setTopK] = useState(3);
  const [minScore, setMinScore] = useState(0.15);
  const [activeModel, setActiveModel] = useState("qwen2.5:3b");
  const [embeddingModel, setEmbeddingModel] = useState("intfloat/multilingual-e5-small");
  const [cloudProvider, setCloudProvider] = useState<string | null>(null);

  // All Documents Modal state
  const [allDocsOpen, setAllDocsOpen] = useState(false);
  const [docSearchQuery, setDocSearchQuery] = useState("");
  const [docFormatFilter, setDocFormatFilter] = useState<"all" | "pdf" | "doc" | "txt" | "md">("all");
  const [docSortBy, setDocSortBy] = useState<"date" | "name" | "size">("date");

  // Conversation Rename state
  const [editingConvId, setEditingConvId] = useState<string | null>(null);
  const [editingConvTitle, setEditingConvTitle] = useState("");

  // Abort Controller for Streaming
  const abortControllerRef = useRef<AbortController | null>(null);

  // Desktop sidebar collapse, mobile drawer & workspace drag-and-drop upload state
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const dragCounterRef = useRef(0);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(max-width: 980px)");
    const update = () => setIsMobileViewport(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  function toggleSidebar() {
    if (typeof window !== "undefined" && window.innerWidth <= 980) {
      setMobileMenuOpen((prev) => !prev);
    } else {
      setSidebarCollapsed((prev) => !prev);
    }
  }

  function openUserProfile() {
    requireAuth("Sign in to access your account and profile settings.", () => {
      if (user?.display_name) {
        setProfileName(user.display_name);
      }
      setProfileSuccess("");
      setProfileError("");
      setSettingsTab("profile");
      setSettingsOpen(true);
    });
  }

  function triggerUpload() {
    requireAuth("Sign in to upload your documents.", () => {
      inputRef.current?.click();
    });
  }

  const inputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);

  // Voice Dictation & Read Aloud state
  const [isListening, setIsListening] = useState(false);
  const [speakingIndex, setSpeakingIndex] = useState<number | null>(null);
  const [openMsgMenuIndex, setOpenMsgMenuIndex] = useState<number | null>(null);
  const recognitionRef = useRef<any>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Auto-resize textarea as text grows (no scrollbar under 180px)
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      const scrollH = textareaRef.current.scrollHeight;
      if (scrollH > 180) {
        textareaRef.current.style.height = "180px";
        textareaRef.current.style.overflowY = "auto";
      } else {
        textareaRef.current.style.height = `${scrollH}px`;
        textareaRef.current.style.overflowY = "hidden";
      }
    }
  }, [question]);

  function toggleVoiceInput() {
    if (typeof window === "undefined") return;
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!SpeechRecognition) {
      setNotice("Voice dictation is not supported in this browser.");
      setTimeout(() => setNotice(""), 3000);
      return;
    }

    if (isListening) {
      try {
        recognitionRef.current?.stop();
      } catch {}
      setIsListening(false);
      return;
    }

    try {
      const recognition = new SpeechRecognition();
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.lang = "en-US";

      recognition.onstart = () => {
        setIsListening(true);
        setNotice("Listening... Speak your question.");
      };

      recognition.onresult = (event: any) => {
        let transcript = "";
        for (let i = event.resultIndex; i < event.results.length; ++i) {
          transcript += event.results[i][0].transcript;
        }
        if (transcript) {
          setQuestion((prev) => (prev ? prev + " " + transcript.trim() : transcript.trim()));
        }
      };

      recognition.onerror = () => {
        setIsListening(false);
      };

      recognition.onend = () => {
        setIsListening(false);
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch (err) {
      console.error("Speech recognition error:", err);
      setIsListening(false);
    }
  }

  // LOAD SAVED RAG SETTINGS
  useEffect(() => {
    if (typeof window !== "undefined") {
      const savedTopK = localStorage.getItem("findexflow_top_k");
      if (savedTopK) {
        const parsedTopK = parseInt(savedTopK, 10);
        if (Number.isFinite(parsedTopK) && parsedTopK >= 1 && parsedTopK <= 8) {
          setTopK(parsedTopK);
        }
      }
      const savedMinScore = localStorage.getItem("findexflow_min_score");
      if (savedMinScore !== null) {
        const parsed = parseFloat(savedMinScore);
        if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 0.9) {
          setMinScore(parsed);
        }
      }
    }
  }, []);

  function handleTopKChange(val: number) {
    setTopK(val);
    if (typeof window !== "undefined") {
      localStorage.setItem("findexflow_top_k", val.toString());
    }
  }

  function handleMinScoreChange(val: number) {
    setMinScore(val);
    if (typeof window !== "undefined") {
      localStorage.setItem("findexflow_min_score", val.toString());
    }
  }

  function toggleTheme(targetTheme?: "light" | "dark") {
    const nextTheme = targetTheme || (theme === "light" ? "dark" : "light");
    setTheme(nextTheme);
    if (typeof window !== "undefined") {
      localStorage.setItem("findexflow_theme", nextTheme);
      document.documentElement.setAttribute("data-theme", nextTheme);
    }
  }

  // KEYBOARD SHORTCUTS (CTRL + K, ESCAPE)
  useEffect(() => {
    function handleKeyDown(e: globalThis.KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === "Escape") {
        setAllDocsOpen(false);
        setHowItWorksOpen(false);
        setInsightsOpen(false);
        setSettingsOpen(false);
        setMobileMenuOpen(false);
        setScopeMenuOpen(false);
        setExportMenuOpen(false);
        setUserMenuOpen(false);
        setOpenMsgMenuIndex(null);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // AUTO-DISMISS TRANSIENT NOTICES
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 3500);
    return () => clearTimeout(timer);
  }, [notice]);

  // CLOSE MENUS ON OUTSIDE CLICK
  useEffect(() => {
    function handleDocClick() {
      setExportMenuOpen(false);
      setUserMenuOpen(false);
      setScopeMenuOpen(false);
      setOpenMsgMenuIndex(null);
    }
    if (exportMenuOpen || userMenuOpen || scopeMenuOpen || openMsgMenuIndex !== null) {
      window.addEventListener("click", handleDocClick);
      return () => window.removeEventListener("click", handleDocClick);
    }
  }, [exportMenuOpen, userMenuOpen, scopeMenuOpen, openMsgMenuIndex]);

  useEffect(() => {
    return () => {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const enterGuestPreviewMode = useCallback(async () => {
    setUser(null);
    setDocs(FALLBACK_PREVIEW_DATA.documents);
    setConversations(FALLBACK_PREVIEW_DATA.conversations);
    setPreviewDetails(FALLBACK_PREVIEW_DATA.conversation_details);
    setSelectedDocIds([]);
    setActiveConversationId(null);
    setMessages([]);
    setViewMode("dashboard");
    setAuthChecking(false);

    const livePreview = await fetchPreviewWorkspaceData(API);
    setDocs(livePreview.documents);
    setConversations(livePreview.conversations);
    setPreviewDetails(livePreview.conversation_details);
  }, [setUser]);

  const redirectToLogin = useCallback(
    (reason = "Your session expired. Please sign in to continue.") => {
      const hadToken =
        typeof window !== "undefined" && Boolean(localStorage.getItem("findexflow_token"));
      if (typeof window !== "undefined") {
        localStorage.removeItem("findexflow_token");
        localStorage.removeItem("findexflow_user_cache");
        localStorage.removeItem("findexflow_docs_cache");
        localStorage.removeItem("findexflow_convs_cache");
      }
      void enterGuestPreviewMode();
      if (hadToken) {
        openLoginModal({ mode: "login", reason });
      }
    },
    [enterGuestPreviewMode, openLoginModal]
  );

  // LOAD CONVERSATIONS
  async function loadConversations() {
    try {
      const response = await authFetch(API + "/api/conversations", {
        cache: "no-store",
      });

      if (response.status === 401) {
        redirectToLogin();
        return;
      }

      if (!response.ok) return;

      const data = await response.json();
      const convList = Array.isArray(data) ? data : data.conversations || [];
      setConversations(convList);
      if (typeof window !== "undefined") {
        try {
          localStorage.setItem("findexflow_convs_cache", JSON.stringify(convList.slice(0, 25)));
        } catch {
          // Ignore storage quota errors
        }
      }
    } catch (err) {
      console.error("Conversation load error:", err);
    }
  }

  // CREATE CONVERSATION
  async function createConversation(clearMessages = false): Promise<string | null> {
    try {
      const response = await authFetch(API + "/api/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "New conversation" }),
      });

      if (response.status === 401) {
        redirectToLogin();
        return null;
      }

      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || "Failed to create new conversation.");

      const newId = (data.id || data.conversation?.id) as string;
      if (!newId) throw new Error("Conversation ID not received.");

      setActiveConversationId(newId);
      if (clearMessages) {
        setMessages([]);
      }
      await loadConversations();
      return newId;
    } catch (err) {
      setError(err instanceof Error ? err.message : "New chat failed.");
      return null;
    }
  }

  function resetChatUiState() {
    setExpandedSources({});
    setMessageReactions({});
    setCopiedIndex(null);
    setCopiedPassageId(null);
    setOpenMsgMenuIndex(null);
    setSpeakingIndex(null);
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }

  async function startNewChat() {
    if (
      !requireAuth("Sign in to start a new conversation.", () => {
        void startNewChatInternal();
      })
    ) {
      return;
    }
    await startNewChatInternal();
  }

  async function startNewChatInternal() {
    setError("");
    setNotice("");
    setQuestion("");
    setMessages([]);
    resetChatUiState();
    setActiveConversationId(null);
    setViewMode("chat");
    setActiveTab("conversations");
    setMobileMenuOpen(false);
    await createConversation(true);
  }

  async function openConversation(id: string) {
    setError("");
    resetChatUiState();
    setViewMode("chat");
    setActiveTab("conversations");
    setMobileMenuOpen(false);

    if (isGuest || id.startsWith("preview-conv-")) {
      const detail = previewDetails[id];
      if (detail) {
        setActiveConversationId(id);
        setMessages(
          detail.messages.map((message) => ({
            role: message.role,
            content: message.content,
            sources: isAnswerNotFound(message.content) ? [] : (message.sources || []),
            created_at: message.created_at,
          }))
        );
      } else {
        setError("Preview conversation not found.");
      }
      return;
    }

    try {
      const response = await authFetch(
        API + "/api/conversations/" + encodeURIComponent(id),
        { cache: "no-store" }
      );

      if (response.status === 401) {
        redirectToLogin();
        return;
      }

      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || "Conversation load failed.");

      setActiveConversationId(id);
      setMessages(
        (data.messages || []).map((message: Message) => ({
          role: message.role,
          content: message.content,
          sources: isAnswerNotFound(message.content) ? [] : (message.sources || []),
          created_at: message.created_at,
        }))
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Conversation load failed.");
    }
  }

  async function removeConversation(id: string) {
    if (
      !requireAuth("Sign in to delete conversations.", () => {
        void removeConversationInternal(id);
      })
    ) {
      return;
    }
    await removeConversationInternal(id);
  }

  async function removeConversationInternal(id: string) {
    const confirmed = window.confirm("Are you sure you want to delete this conversation?");
    if (!confirmed) return;

    try {
      const response = await authFetch(
        API + "/api/conversations/" + encodeURIComponent(id),
        { method: "DELETE" }
      );

      if (response.status === 401) {
        redirectToLogin();
        return;
      }

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.detail || "Failed to delete conversation.");
      }

      if (activeConversationId === id) {
        setActiveConversationId(null);
        setMessages([]);
        resetChatUiState();
      }

      await loadConversations();
      setNotice("Conversation deleted.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed.");
    }
  }

  // RENAME CONVERSATION
  async function handleRenameConversation(id: string, newTitle: string) {
    if (isGuest) {
      setEditingConvId(null);
      openLoginModal({
        mode: "login",
        reason: "Sign in to rename conversations.",
      });
      return;
    }
    const trimmed = newTitle.trim();
    if (!trimmed) {
      setEditingConvId(null);
      return;
    }

    try {
      const response = await authFetch(
        API + "/api/conversations/" + encodeURIComponent(id),
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: trimmed }),
        }
      );

      if (response.status === 401) {
        redirectToLogin();
        return;
      }

      if (response.ok) {
        setConversations((prev) =>
          prev.map((c) => (c.id === id ? { ...c, title: trimmed } : c))
        );
        setNotice("Conversation renamed.");
      }
    } catch (err) {
      console.error("Rename failed", err);
    } finally {
      setEditingConvId(null);
    }
  }

  // EXPORT CHAT AS PDF (.pdf)
  function exportChatAsPDF() {
    if (
      !requireAuth("Sign in to export your conversation as PDF.", () => {
        exportChatAsPDFInternal();
      })
    ) {
      return;
    }
    exportChatAsPDFInternal();
  }

  function exportChatAsPDFInternal() {
    if (!messages.length) return;
    const activeConv = conversations.find((c) => c.id === activeConversationId);
    const title = activeConv?.title || "Conversation";
    const dateStr = new Date().toLocaleString("en-US", {
      dateStyle: "medium",
      timeStyle: "short",
    });
    const filterLabel =
      selectedDocIds.length === 1
        ? selectedDocs[0]?.filename || "Document"
        : selectedDocIds.length > 1
        ? `${selectedDocIds.length} Selected Documents (${selectedDocs.map((d) => d.filename).join(", ")})`
        : "All Indexed Documents Library";
    const sanitizedTitle =
      title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "chat";

    setNotice("Preparing PDF export. Select Save as PDF in the print preview.");

    const htmlContent = generateChatPdfHtml({
      title,
      dateStr,
      filterLabel,
      messages,
      userDisplayName: user?.display_name || "User",
    });

    try {
      const iframe = document.createElement("iframe");
      iframe.style.position = "fixed";
      iframe.style.right = "0";
      iframe.style.bottom = "0";
      iframe.style.width = "0";
      iframe.style.height = "0";
      iframe.style.border = "0";
      iframe.style.visibility = "hidden";
      iframe.setAttribute("aria-hidden", "true");
      document.body.appendChild(iframe);

      const pri = iframe.contentWindow;
      if (!pri) {
        throw new Error("Iframe window not accessible");
      }

      pri.document.open();
      pri.document.write(htmlContent);
      pri.document.close();
      pri.document.title = `findexflow-${sanitizedTitle}`;

      setTimeout(() => {
        try {
          pri.focus();
          pri.print();
        } catch (err) {
          console.warn("Iframe print invocation failed, falling back to popup", err);
          const win = window.open("", "_blank");
          if (win) {
            win.opener = null;
            win.document.write(htmlContent);
            win.document.title = `findexflow-${sanitizedTitle}`;
            win.document.close();
            win.focus();
            win.print();
          }
        } finally {
          setTimeout(() => {
            if (document.body.contains(iframe)) {
              document.body.removeChild(iframe);
            }
          }, 30000);
        }
      }, 300);
    } catch (err) {
      console.error("PDF generation failed, falling back to window", err);
      const win = window.open("", "_blank");
      if (win) {
        win.opener = null;
        win.document.write(htmlContent);
        win.document.title = `findexflow-${sanitizedTitle}`;
        win.document.close();
        win.focus();
        win.print();
      }
    }
  }

  // EXPORT CHAT AS MARKDOWN (.md)
  function exportChatAsMarkdown() {
    if (
      !requireAuth("Sign in to export your conversation as Markdown.", () => {
        exportChatAsMarkdownInternal();
      })
    ) {
      return;
    }
    exportChatAsMarkdownInternal();
  }

  function exportChatAsMarkdownInternal() {
    if (!messages.length) return;
    const activeConv = conversations.find((c) => c.id === activeConversationId);
    const title = activeConv?.title || "Conversation";
    const dateStr = new Date().toLocaleString();

    let md = `# FindexFlow Chat: ${title}\n\n`;
    md += `*Exported on: ${dateStr}*\n\n---\n\n`;

    messages.forEach((m) => {
      if (m.role === "user") {
        md += `### 👤 User:\n\n${m.content}\n\n`;
      } else {
        md += `### ✦ FindexFlow:\n\n${m.content}\n\n`;
        if (m.sources && m.sources.length > 0 && !isAnswerNotFound(m.content)) {
          md += `**Sources & Citations:**\n`;
          m.sources.forEach((s) => {
            md += `- **${s.filename}** (Page ${s.page_number}): "${s.text.replace(/\n+/g, " ").trim()}"\n`;
          });
          md += `\n`;
        }
      }
      md += `---\n\n`;
    });

    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `findexflow-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setNotice("Chat exported as Markdown file.");
  }

  // STOP GENERATING STREAM
  function handleStopGeneration() {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
  }

  // REFRESH DOCS & HEALTH
  const refresh = useCallback(async () => {
    try {
      const [docRes, healthRes] = await Promise.all([
        authFetch(API + "/api/documents", { cache: "no-store" }),
        authFetch(API + "/api/health", { cache: "no-store" }),
      ]);

      if (docRes.status === 401) {
        redirectToLogin();
        return;
      }

      if (!docRes.ok) {
        throw new Error("Failed to load documents.");
      }

      const documents = (await docRes.json()) as Doc[];
      setDocs(documents);
      if (typeof window !== "undefined") {
        try {
          localStorage.setItem("findexflow_docs_cache", JSON.stringify(documents));
        } catch {
          // Ignore storage quota errors
        }
      }

      const health = healthRes.ok ? await healthRes.json() : null;
      setOnline(true);
      setOllama(Boolean(health?.ollama_available && health?.configured_model_available));
      if (health?.active_model) setActiveModel(health.active_model);
      if (health?.embedding_model) setEmbeddingModel(health.embedding_model);
      setCloudProvider(health?.cloud_provider || null);
      setError("");
    } catch {
      setOnline(false);
      setOllama(false);
      setError("Connecting to backend server... If this is a fresh wakeup, please wait a few seconds.");
    }
  }, [redirectToLogin]);

  // VERIFY SESSION (instant hydration for returning sessions, or Guest Preview Mode)
  useEffect(() => {
    let active = true;
    let hasOptimisticUser = false;

    if (typeof window !== "undefined") {
      const savedTheme = localStorage.getItem("findexflow_theme");
      if (savedTheme === "dark" || savedTheme === "light") {
        document.documentElement.setAttribute("data-theme", savedTheme);
      }

      const token = localStorage.getItem("findexflow_token");
      const rawCachedUser = localStorage.getItem("findexflow_user_cache");
      const rawCachedDocs = localStorage.getItem("findexflow_docs_cache");
      const rawCachedConvs = localStorage.getItem("findexflow_convs_cache");

      if (token) {
        let initialUser: User = {
          id: "pending",
          email: localStorage.getItem("findexflow_remember_email") || "",
          display_name: "Workspace",
        };
        if (rawCachedUser) {
          try {
            const parsed = JSON.parse(rawCachedUser) as User;
            if (parsed && parsed.id) {
              initialUser = parsed;
            }
          } catch {
            localStorage.removeItem("findexflow_user_cache");
          }
        }
        if (rawCachedDocs) {
          try {
            const parsedDocs = JSON.parse(rawCachedDocs);
            if (Array.isArray(parsedDocs)) setDocs(parsedDocs as Doc[]);
          } catch {
            localStorage.removeItem("findexflow_docs_cache");
          }
        }
        if (rawCachedConvs) {
          try {
            const parsedConvs = JSON.parse(rawCachedConvs);
            if (Array.isArray(parsedConvs)) setConversations(parsedConvs as Conversation[]);
          } catch {
            localStorage.removeItem("findexflow_convs_cache");
          }
        }
        hasOptimisticUser = true;
        setUser(initialUser);
        setAuthChecking(false);
      } else {
        // Immediately render Guest Preview Mode without blocking on network
        setDocs(FALLBACK_PREVIEW_DATA.documents);
        setConversations(FALLBACK_PREVIEW_DATA.conversations);
        setPreviewDetails(FALLBACK_PREVIEW_DATA.conversation_details);
        setAuthChecking(false);
      }
    }

    const slowTimer = window.setTimeout(() => {
      if (active) setSlowAuthLoad(true);
    }, 2400);

    async function verifySession() {
      try {
        const authPromise = authFetch(API + "/api/auth/me", {
          method: "GET",
          cache: "no-store",
        });

        const hasToken =
          typeof window !== "undefined" && Boolean(localStorage.getItem("findexflow_token"));
        const dataPromise = hasToken ? Promise.all([refresh(), loadConversations()]) : null;
        const response = await authPromise;

        if (!active) return;
        if (response.status === 401) {
          if (typeof window !== "undefined") {
            localStorage.removeItem("findexflow_token");
            localStorage.removeItem("findexflow_user_cache");
            localStorage.removeItem("findexflow_docs_cache");
            localStorage.removeItem("findexflow_convs_cache");
          }
          await enterGuestPreviewMode();
          return;
        }

        const data = await response.json();
        if (!data.authenticated || !data.user) {
          await enterGuestPreviewMode();
          return;
        }

        const verifiedUser = data.user as User;
        setUser(verifiedUser);
        if (typeof window !== "undefined") {
          try {
            localStorage.setItem("findexflow_user_cache", JSON.stringify(verifiedUser));
          } catch {
            // Ignore storage quota errors
          }
        }
        setAuthChecking(false);
        if (dataPromise) {
          await dataPromise;
        } else {
          await Promise.all([refresh(), loadConversations()]);
        }
      } catch {
        if (!active) return;
        if (!hasOptimisticUser) {
          await enterGuestPreviewMode();
        }
      } finally {
        window.clearTimeout(slowTimer);
      }
    }

    void verifySession();
    return () => {
      active = false;
      window.clearTimeout(slowTimer);
    };
  }, [enterGuestPreviewMode, refresh, setUser]);

  // Handle post-authentication hydration when signing in via LoginModal
  useEffect(() => {
    authCompleteRef.current = (_authedUser, pendingAction) => {
      setError("");
      setAuthError("");
      setMessages([]);
      setActiveConversationId(null);
      setViewMode("dashboard");
      void Promise.all([refresh(), loadConversations()]).then(() => {
        if (pendingAction) {
          pendingAction();
        }
      });
    };
  });

  // LOGOUT (returns to Guest Preview Mode unless an explicit target path is given)
  async function logout(redirectTarget?: string) {
    try {
      await authFetch(API + "/api/auth/logout", {
        method: "POST",
      });
    } catch {
      // Proceed with local cleanup even if backend is unreachable
    } finally {
      if (typeof window !== "undefined") {
        localStorage.removeItem("findexflow_token");
        localStorage.removeItem("findexflow_user_cache");
        localStorage.removeItem("findexflow_docs_cache");
        localStorage.removeItem("findexflow_convs_cache");
      }
      if (redirectTarget) {
        setUser(null);
        window.location.replace(redirectTarget);
      } else {
        resetChatUiState();
        await enterGuestPreviewMode();
        setNotice("Signed out. Exploring in Guest Preview Mode.");
      }
    }
  }

  // SCROLL
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  // UPLOAD
  async function uploadFiles(fileList: FileList | File[]) {
    const allowedExt = /\.(pdf|docx|txt|md|markdown)$/i;
    const files = Array.from(fileList).filter((file) => allowedExt.test(file.name));

    if (!files.length) {
      setError("Only PDF, Word (.docx), and Text (.txt, .md) files are supported for upload.");
      return;
    }

    setUploading(true);
    setUploadStatusText("Uploading...");
    setError("");
    setNotice("");

    let added = 0;
    let skipped = 0;
    let lastUploadedDocId: string | null = null;

    for (const file of files) {
      const form = new FormData();
      form.append("file", file);
      setUploadStatusText(`Uploading ${file.name}...`);

      try {
        const response = await authFetch(API + "/api/documents/upload?async=true", {
          method: "POST",
          body: form,
        });

        if (response.status === 401) {
          redirectToLogin();
          return;
        }

        const data = await response.json();
        if (!response.ok) throw new Error(data.detail || "Upload failed.");

        let finalResult = data;

        if (data.status === "processing" && data.job_id) {
          const startedAt = Date.now();
          const maxWaitMs = 10 * 60 * 1000;
          setUploadStatusText(data.message || "Indexing document...");

          while (Date.now() - startedAt < maxWaitMs) {
            await new Promise((resolve) => setTimeout(resolve, 900));
            const jobRes = await authFetch(
              API + `/api/documents/jobs/${encodeURIComponent(data.job_id)}`,
              { cache: "no-store" }
            );
            if (jobRes.status === 401) {
              redirectToLogin();
              return;
            }
            const jobData = await jobRes.json().catch(() => ({}));
            if (!jobRes.ok) {
              throw new Error(jobData.detail || "Unable to read indexing status.");
            }
            if (jobData.message) {
              setUploadStatusText(jobData.message);
            }
            if (jobData.status === "failed") {
              throw new Error(jobData.error || jobData.message || "Document indexing failed.");
            }
            if (jobData.status === "indexed" || jobData.status === "duplicate") {
              finalResult = jobData;
              break;
            }
          }

          if (finalResult.status === "processing") {
            throw new Error("Document indexing timed out. Please try again.");
          }
        }

        if (finalResult.status === "duplicate") {
          skipped += 1;
        } else {
          added += 1;
        }

        if (finalResult.document?.id) {
          lastUploadedDocId = finalResult.document.id;
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : "Upload failed.";
        const friendlyMsg =
          msg === "Failed to fetch"
            ? "Connection lost or file exceeds server limit (max 25 MB). Please check file size and try again."
            : msg;
        setError(file.name + ": " + friendlyMsg);
      }
    }

    await refresh();
    if (lastUploadedDocId) {
      setSelectedDocIds((prev) => Array.from(new Set([...prev, lastUploadedDocId])));
    }
    if (added || skipped) {
      setNotice(
        added +
        " document" +
        (added === 1 ? "" : "s") +
        " indexed" +
        (skipped ? " · " + skipped + " already indexed" : "")
      );
    }
    setUploadStatusText("");
    setUploading(false);
  }

  function onFileChange(event: ChangeEvent<HTMLInputElement>) {
    if (event.target.files?.length) {
      void uploadFiles(event.target.files);
    }
    event.target.value = "";
  }

  // DELETE DOC
  async function removeDoc(doc: Doc) {
    if (
      !requireAuth("Sign in to manage or delete documents.", () => {
        void removeDocInternal(doc);
      })
    ) {
      return;
    }
    await removeDocInternal(doc);
  }

  async function removeDocInternal(doc: Doc) {
    const confirmed = window.confirm(`Are you sure you want to remove "${doc.filename}" from the library?`);
    if (!confirmed) return;

    setError("");
    try {
      const response = await authFetch(
        API + "/api/documents/" + encodeURIComponent(doc.id),
        { method: "DELETE" }
      );

      if (response.status === 401) {
        redirectToLogin();
        return;
      }

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.detail || "Failed to delete document.");
      }

      setDocs((current) => {
        const nextDocs = current.filter((item) => item.id !== doc.id);
        try {
          localStorage.setItem("findexflow_docs_cache", JSON.stringify(nextDocs));
        } catch {
          // Ignore storage quota errors
        }
        return nextDocs;
      });
      setSelectedDocIds((current) => current.filter((id) => id !== doc.id));
      setNotice(`"${doc.filename}" removed from library.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to delete document.");
    }
  }

  // COPY CLIPBOARD
  async function copyToClipboard(text: string, index: number) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedIndex(index);
      setTimeout(() => {
        setCopiedIndex((prev) => (prev === index ? null : prev));
      }, 2000);
    } catch {
      setError("Failed to copy to clipboard.");
    }
  }

  function toggleSources(msgIdx: number) {
    setExpandedSources((prev) => ({
      ...prev,
      [msgIdx]: !prev[msgIdx],
    }));
  }

  async function copyPassage(text: string, passageKey: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedPassageId(passageKey);
      setTimeout(() => {
        setCopiedPassageId((prev) => (prev === passageKey ? null : prev));
      }, 2000);
    } catch {
      setError("Failed to copy passage.");
    }
  }

  function handleReaction(msgIdx: number, type: "like" | "dislike") {
    setMessageReactions((prev) => {
      const current = prev[msgIdx];
      const next = current === type ? null : type;
      if (next === "like") {
        setNotice("Feedback saved: Helpful response 👍");
        setTimeout(() => setNotice(""), 2200);
      } else if (next === "dislike") {
        setNotice("Feedback saved: Thanks for letting us know");
        setTimeout(() => setNotice(""), 2200);
      }
      return { ...prev, [msgIdx]: next };
    });
  }

  async function regenerateLastResponse() {
    if (loading || !messages.length) return;
    let lastUserIdx = -1;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === "user") {
        lastUserIdx = i;
        break;
      }
    }
    if (lastUserIdx === -1) return;

    const lastUserContent = messages[lastUserIdx].content;
    setMessages((prev) => prev.slice(0, lastUserIdx));

    await sendQuestion(lastUserContent);
  }

  function toggleSpeakMessage(text: string, index: number) {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      setError("Read aloud is not supported in this browser.");
      return;
    }
    window.speechSynthesis.cancel();
    if (speakingIndex === index) {
      setSpeakingIndex(null);
      return;
    }
    const cleanText = text
      .replace(/```[\s\S]*?```/g, " code block ")
      .replace(/【[^】]+】|\[(?:Page\s*)?\d+\]/gi, "")
      .replace(/[*_`>#-]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!cleanText) return;
    const utterance = new SpeechSynthesisUtterance(cleanText);
    utterance.onend = () => setSpeakingIndex((prev) => (prev === index ? null : prev));
    utterance.onerror = () => setSpeakingIndex((prev) => (prev === index ? null : prev));
    setSpeakingIndex(index);
    window.speechSynthesis.speak(utterance);
  }

  async function shareMessage(message: Message) {
    const pages = message.sources?.length && !isAnswerNotFound(message.content)
      ? getGroupedSources(message.sources).map((g) => `Page ${g.page_number}`).join(", ")
      : "";
    const shareText = pages ? `${message.content}\n\nSources: ${pages}` : message.content;

    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: "FindexFlow Response",
          text: shareText,
        });
        return;
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") return;
      }
    }

    try {
      await navigator.clipboard.writeText(shareText);
      setNotice("Response copied for sharing");
    } catch {
      setError("Failed to copy response for sharing.");
    }
  }

  async function branchInNewChat(msgIdx: number) {
    const targetMsg = messages[msgIdx];
    const prevUserMsg = msgIdx > 0 && messages[msgIdx - 1]?.role === "user"
      ? messages[msgIdx - 1].content
      : "";
    const seed = (prevUserMsg || targetMsg?.content || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 90);
    setOpenMsgMenuIndex(null);
    resetChatUiState();
    const newId = await createConversation(true);
    if (!newId) return;
    if (seed) {
      setQuestion(`Follow up on "${seed}": `);
    }
    setNotice("Branched into a new chat");
    setTimeout(() => {
      textareaRef.current?.focus();
    }, 60);
  }

  // PASSWORD CHANGE HANDLER
  async function handlePasswordChange(e: FormEvent) {
    e.preventDefault();
    setPasswordError("");
    setPasswordSuccess("");

    if (!currentPassword) {
      setPasswordError("Current password is required.");
      return;
    }
    if (newPassword.length < 8) {
      setPasswordError("New password must be at least 8 characters long.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError("New password and confirm password do not match.");
      return;
    }
    if (currentPassword === newPassword) {
      setPasswordError("New password must be different from your current password.");
      return;
    }

    setPasswordLoading(true);
    try {
      const response = await authFetch(API + "/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          current_password: currentPassword,
          new_password: newPassword,
        }),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.detail || "Failed to update password.");
      }

      setPasswordSuccess("Password updated.");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
    } catch (err) {
      setPasswordError(err instanceof Error ? err.message : "Failed to update password.");
    } finally {
      setPasswordLoading(false);
    }
  }

  // PROFILE SAVE HANDLER
  async function handleProfileSave(e: FormEvent) {
    e.preventDefault();
    setProfileError("");
    setProfileSuccess("");

    const trimmed = profileName.trim();
    if (!trimmed) {
      setProfileError("Display name cannot be empty.");
      return;
    }

    setProfileLoading(true);
    try {
      const response = await authFetch(API + "/api/auth/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ display_name: trimmed }),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.detail || "Failed to update profile.");
      }

      setUser((prev) => {
        const nextUser = prev ? { ...prev, display_name: trimmed } : null;
        if (nextUser && typeof window !== "undefined") {
          try {
            localStorage.setItem("findexflow_user_cache", JSON.stringify(nextUser));
          } catch {
            // Ignore storage quota errors
          }
        }
        return nextUser;
      });
      setProfileSuccess("Profile updated.");
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : "Failed to update profile.");
    } finally {
      setProfileLoading(false);
    }
  }

  // LOGOUT ALL SESSIONS
  async function handleLogoutAll() {
    const confirmed = window.confirm("Are you sure you want to sign out of all active devices and browsers?");
    if (!confirmed) return;

    try {
      await authFetch(API + "/api/auth/logout-all", {
        method: "POST",
      });
      redirectToLogin();
    } catch {
      redirectToLogin();
    }
  }

  // CLEAR ALL CONVERSATIONS
  async function handleClearAllConversations() {
    if (
      !requireAuth("Sign in to clear conversations.", () => {
        void handleClearAllConversationsInternal();
      })
    ) {
      return;
    }
    await handleClearAllConversationsInternal();
  }

  async function handleClearAllConversationsInternal() {
    const confirmed = window.confirm("Are you sure you want to permanently delete all conversations? This action cannot be undone.");
    if (!confirmed) return;

    try {
      const response = await authFetch(API + "/api/conversations/clear", {
        method: "DELETE",
      });
      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.detail || "Failed to clear conversations.");
      }
      setConversations([]);
      try {
        localStorage.removeItem("findexflow_convs_cache");
      } catch {
        // Ignore storage errors
      }
      setActiveConversationId(null);
      setMessages([]);
      resetChatUiState();
      setViewMode("dashboard");
      setNotice("All conversations have been deleted.");
      setSettingsOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "An error occurred while deleting conversations.");
    }
  }

  // CLEAR ALL DOCUMENTS
  async function handleClearAllDocuments() {
    if (
      !requireAuth("Sign in to clear your document library.", () => {
        void handleClearAllDocumentsInternal();
      })
    ) {
      return;
    }
    await handleClearAllDocumentsInternal();
  }

  async function handleClearAllDocumentsInternal() {
    const confirmed = window.confirm("Are you sure you want to permanently delete all uploaded documents? All text chunks and embeddings will be removed.");
    if (!confirmed) return;

    try {
      const response = await authFetch(API + "/api/documents/clear", {
        method: "DELETE",
      });
      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.detail || "Failed to clear document library.");
      }
      setDocs([]);
      setSelectedDocIds([]);
      try {
        localStorage.removeItem("findexflow_docs_cache");
      } catch {
        // Ignore storage errors
      }
      setNotice("All documents have been removed from your library.");
      setSettingsOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "An error occurred while clearing document library.");
    }
  }

  // CHAT STREAM
  async function sendQuestion(overrideText?: string) {
    const text = (overrideText !== undefined ? overrideText : question).trim();
    if (!text || loading) return;

    if (
      !requireAuth("Sign in to run an AI analysis on your documents.", () => {
        void sendQuestionInternal(text, overrideText === undefined);
      })
    ) {
      return;
    }
    await sendQuestionInternal(text, overrideText === undefined);
  }

  async function sendQuestionInternal(text: string, clearInput: boolean) {
    if (!text || loading) return;

    if (clearInput) {
      setQuestion("");
    }
    setError("");
    setNotice("");
    setLoading(true);
    setViewMode("chat");

    setMessages((current) => [
      ...current,
      { role: "user", content: text, created_at: new Date().toISOString() },
    ]);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      let currentConversationId = activeConversationId;
      if (!currentConversationId) {
        currentConversationId = await createConversation(false);
      }

      if (!currentConversationId) {
        throw new Error("Failed to create conversation.");
      }

      const response = await authFetch(API + "/api/chat/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          question: text,
          top_k: topK,
          minimum_score: minScore,
          conversation_id: currentConversationId,
          document_id: selectedDocIds.length === 1 ? selectedDocIds[0] : undefined,
          document_ids: selectedDocIds.length > 0 ? selectedDocIds : undefined,
        }),
      });

      if (response.status === 401) {
        redirectToLogin();
        return;
      }

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.detail || "Failed to generate answer.");
      }

      if (!response.body) throw new Error("Stream not supported.");

      // Add assistant placeholder
      setMessages((current) => [
        ...current,
        { role: "assistant", content: "", sources: [], created_at: new Date().toISOString() },
      ]);

      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";

      const applySseLines = (linesToProcess: string[]) => {
        let accumulatedTokens = "";
        let newSources: Source[] | null = null;
        let doneText: string | null = null;

        for (const line of linesToProcess) {
          const trimmed = line.trim();
          if (!trimmed || !trimmed.startsWith("data: ")) continue;
          const payloadStr = trimmed.slice(6);

          try {
            const data = JSON.parse(payloadStr);
            if (data.type === "sources") {
              newSources = data.sources || [];
            } else if (data.type === "token") {
              accumulatedTokens += data.token;
            } else if (data.type === "done") {
              if (typeof data.full_text === "string") {
                doneText = data.full_text;
              }
              if (Array.isArray(data.sources)) {
                newSources = data.sources;
              }
            } else if (data.type === "error") {
              setError(data.error || "Generation error.");
            }
          } catch {
            // ignore malformed JSON lines
          }
        }

        if (accumulatedTokens || newSources !== null || doneText !== null) {
          setMessages((current) => {
            const updated = [...current];
            const last = updated[updated.length - 1];
            if (last && last.role === "assistant") {
              const newContent = doneText !== null ? doneText : (last.content + accumulatedTokens);
              const notFound = isAnswerNotFound(newContent);
              const effectiveSources = notFound
                ? []
                : (newSources !== null ? newSources : last.sources);
              updated[updated.length - 1] = {
                ...last,
                content: newContent,
                sources: effectiveSources,
              };
            }
            return updated;
          });
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          buffer += decoder.decode();
          if (buffer.trim()) {
            applySseLines(buffer.split("\n"));
          }
          break;
        }

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";
        applySseLines(lines);
      }

      await loadConversations();
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") {
        setNotice("Generation stopped.");
      } else {
        setMessages((current) => {
          const last = current[current.length - 1];
          if (last && last.role === "assistant" && !last.content) {
            return current.slice(0, -1);
          }
          return current;
        });
        setError(e instanceof Error ? e.message : "Failed to generate answer.");
      }
    } finally {
      abortControllerRef.current = null;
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

  function handleWorkspaceDragEnter(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer?.types?.includes("Files")) return;
    event.preventDefault();
    dragCounterRef.current += 1;
    setIsDraggingFile(true);
  }

  function handleWorkspaceDragOver(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer?.types?.includes("Files")) return;
    event.preventDefault();
  }

  function handleWorkspaceDragLeave(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer?.types?.includes("Files")) return;
    event.preventDefault();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setIsDraggingFile(false);
    }
  }

  function handleWorkspaceDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    dragCounterRef.current = 0;
    setIsDraggingFile(false);
    if (isGuest) {
      openLoginModal({
        mode: "login",
        reason: "Sign in to upload your documents.",
      });
      return;
    }
    if (event.dataTransfer?.files?.length) {
      void uploadFiles(event.dataTransfer.files);
    }
  }

  const hasMessages = messages.length > 0;

  // AUTH LOADING STATE
  if (authChecking) {
    return (
      <div className="splash-screen">
        <div className="splash-stage">
          <div className="splash-logo-stage" aria-hidden="true">
            <div className="splash-glow" />
            <div className="splash-ring" />
            <div className="splash-logo-card">
              <img src="/logo.png" alt="FindexFlow" />
            </div>
          </div>
          <h2 className="splash-brand">FindexFlow</h2>
          <div className="splash-progress-track" aria-hidden="true">
            <div className="splash-progress-bar" />
          </div>
          <p className="splash-status">
            {slowAuthLoad ? "Waking up workspace server" : "Checking session"}
            <span className="splash-dots" aria-hidden="true">
              <span>.</span>
              <span>.</span>
              <span>.</span>
            </span>
          </p>
        </div>
      </div>
    );
  }

  const isDemoUser = Boolean(user?.is_demo || user?.role === "demo");

  const filteredDocs = docs
    .filter((d) => {
      const matchesSearch = d.filename.toLowerCase().includes(docSearchQuery.toLowerCase());
      if (!matchesSearch) return false;
      if (docFormatFilter === "all") return true;
      const ext = d.filename.split(".").pop()?.toLowerCase();
      if (docFormatFilter === "pdf") return ext === "pdf";
      if (docFormatFilter === "doc") return ext === "docx" || ext === "doc";
      if (docFormatFilter === "txt") return ext === "txt";
      if (docFormatFilter === "md") return ext === "md" || ext === "markdown";
      return true;
    })
    .sort((a, b) => {
      if (docSortBy === "name") return a.filename.localeCompare(b.filename);
      if (docSortBy === "size") return b.byte_size - a.byte_size;
      return new Date(b.uploaded_at).getTime() - new Date(a.uploaded_at).getTime();
    });

  return (
    <div
      className={"app-shell" + (sidebarCollapsed ? " sidebar-collapsed" : "")}
      data-theme={theme}
      onDragEnter={handleWorkspaceDragEnter}
      onDragOver={handleWorkspaceDragOver}
      onDragLeave={handleWorkspaceDragLeave}
      onDrop={handleWorkspaceDrop}
    >
      {/* DRAG & DROP FILE UPLOAD OVERLAY */}
      {isDraggingFile && (
        <div className="drag-drop-overlay" aria-live="polite">
          <div className="drag-drop-card">
            <div className="drag-drop-icon">
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="17 8 12 3 7 8" />
                <line x1="12" y1="3" x2="12" y2="15" />
              </svg>
            </div>
            <h3>Drop documents to index</h3>
            <p>Supports PDF, Word (.docx), Text (.txt), and Markdown (.md)</p>
          </div>
        </div>
      )}

      {/* MOBILE SIDEBAR BACKDROP */}
      {mobileMenuOpen && (
        <div
          className="sidebar-backdrop"
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* HIDDEN FILE INPUT */}
      <input
        ref={inputRef}
        type="file"
        accept=".pdf,.docx,.txt,.md,.markdown,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown"
        multiple
        hidden
        onChange={onFileChange}
      />

      {/* ==========================================================
          SIDEBAR (DESKTOP FIXED + MOBILE SLIDE-IN DRAWER)
      ========================================================== */}
      <aside className={"sidebar " + (mobileMenuOpen ? "sidebar-mobile-open" : "")}>
        {/* BRAND LOGO & TITLE */}
        <div className="brand-section">
          <div className="brand-logo-wrap">
            <img src="/logo.png" alt="FindexFlow" className="brand-logo-img" />
          </div>
          <div className="brand-text">
            <h1>FindexFlow</h1>
            <span>Document intelligence</span>
          </div>
          <button
            type="button"
            className="sidebar-mobile-close"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close navigation menu"
          >
            ✕
          </button>
        </div>

        {/* PRIMARY NAVIGATION */}
        <nav className="nav-menu">
          <button
            type="button"
            className={"nav-item " + (activeTab === "home" ? "nav-item-active" : "")}
            onClick={() => {
              setActiveTab("home");
              setViewMode("dashboard");
              setMobileMenuOpen(false);
            }}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
              <path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
              <polyline points="9 22 9 12 15 12 15 22" />
            </svg>
            <span>Home</span>
          </button>

          <button
            type="button"
            className={"nav-item " + (activeTab === "documents" ? "nav-item-active" : "")}
            onClick={() => {
              setActiveTab("documents");
              setAllDocsOpen(true);
              setMobileMenuOpen(false);
            }}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <polyline points="14 2 14 8 20 8" />
            </svg>
            <span>My Documents</span>
          </button>

          <button
            type="button"
            className={"nav-item " + (activeTab === "conversations" ? "nav-item-active" : "")}
            onClick={() => {
              setActiveTab("conversations");
              setMobileMenuOpen(false);
              if (messages.length > 0) {
                setViewMode("chat");
              } else {
                void startNewChat();
              }
            }}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
              <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
            </svg>
            <span>Conversations</span>
          </button>

          <button
            type="button"
            className={"nav-item " + (activeTab === "library" ? "nav-item-active" : "")}
            onClick={() => {
              setActiveTab("library");
              setAllDocsOpen(true);
              setMobileMenuOpen(false);
            }}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
              <path d="m16.5 9.4-9-5.19M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
            </svg>
            <span>Library</span>
          </button>

          <button
            type="button"
            className={"nav-item " + (activeTab === "settings" ? "nav-item-active" : "")}
            onClick={() => {
              requireAuth("Sign in to access your account and workspace settings.", () => {
                setActiveTab("settings");
                setSettingsOpen(true);
                setMobileMenuOpen(false);
                setPasswordSuccess("");
                setPasswordError("");
                setProfileSuccess("");
                setProfileError("");
                if (user) setProfileName(user.display_name || "");
              });
            }}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
            <span>Settings</span>
          </button>
        </nav>

        {/* RECENT CONVERSATIONS */}
        <div className="sidebar-section-title">
          <span>Recent conversations</span>
          <button type="button" onClick={() => void startNewChat()}>
            See all →
          </button>
        </div>

        <div className="conv-list">
          {conversations.map((conv) => (
            <div
              key={conv.id}
              className={"conv-row " + (activeConversationId === conv.id ? "conv-row-active" : "")}
              onClick={() => void openConversation(conv.id)}
            >
              <div className="conv-icon">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                </svg>
              </div>
              <div className="conv-meta">
                {editingConvId === conv.id ? (
                  <input
                    className="conv-rename-input"
                    autoFocus
                    value={editingConvTitle}
                    onChange={(e) => setEditingConvTitle(e.target.value)}
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void handleRenameConversation(conv.id, editingConvTitle);
                      if (e.key === "Escape") setEditingConvId(null);
                    }}
                    onBlur={() => void handleRenameConversation(conv.id, editingConvTitle)}
                  />
                ) : (
                  <>
                    <strong title={conv.title || "New conversation"}>
                      {conv.title || "New conversation"}
                    </strong>
                    <small>{getRelativeTime(conv.updated_at || conv.created_at)}</small>
                  </>
                )}
              </div>
              <div className="conv-actions">
                <button
                  type="button"
                  className="conv-action-btn"
                  title="Rename chat"
                  aria-label="Rename chat"
                  onClick={(e) => {
                    e.stopPropagation();
                    requireAuth("Sign in to rename conversations.", () => {
                      setEditingConvId(conv.id);
                      setEditingConvTitle(conv.title || "");
                    });
                  }}
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 20h9" />
                    <path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                  </svg>
                </button>
                <button
                  type="button"
                  className="conv-action-btn"
                  title="Delete chat"
                  aria-label="Delete chat"
                  onClick={(e) => {
                    e.stopPropagation();
                    void removeConversation(conv.id);
                  }}
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </button>
              </div>
            </div>
          ))}

          {!conversations.length && (
            <div style={{ padding: "12px 10px", fontSize: 11, color: "var(--text-muted)" }}>
              No conversations yet.
            </div>
          )}
        </div>

        {/* SIDEBAR BOTTOM SECTION */}
        <div className="sidebar-bottom">
          {/* UPGRADE TO PRO CARD */}
          <div className="upgrade-card" onClick={() => setHowItWorksOpen(true)}>
            <div className="upgrade-icon-wrap" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
              </svg>
            </div>
            <div className="upgrade-text">
              <b>Workspace Guide</b>
              <p>Indexing limits, formats & tips</p>
            </div>
            <span className="upgrade-arrow" aria-hidden="true">›</span>
          </div>

          {/* USER PROFILE ROW */}
          <div
            className="user-profile-row"
            onClick={openUserProfile}
            title={isGuest ? "Sign in or create an account" : "Open Profile & Account"}
          >
            <div className="user-avatar">
              {isGuest ? "G" : user?.display_name?.charAt(0)?.toUpperCase() || "A"}
            </div>
            <div className="user-details">
              <span className="user-name">
                {isGuest ? "Guest Visitor" : user?.display_name || "User"}
                {isGuest && <span className="sidebar-demo-pill">Preview</span>}
                {isDemoUser && <span className="sidebar-demo-pill">Demo</span>}
              </span>
              <span className="user-email">
                {isGuest
                  ? "Read-only sample workspace"
                  : isDemoUser
                  ? "Isolated Sandbox Session"
                  : user?.email}
              </span>
            </div>
            <button
              type="button"
              className="user-menu-btn"
              onClick={(e) => {
                e.stopPropagation();
                if (isGuest) {
                  openLoginModal({ mode: "login" });
                } else {
                  setUserMenuOpen((prev) => !prev);
                }
              }}
              aria-label="User menu"
              title="More options"
            >
              ⋮
            </button>

            {userMenuOpen && !isGuest && (
              <div className="logout-dropdown" onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  onClick={() => {
                    setUserMenuOpen(false);
                    openUserProfile();
                  }}
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                    <circle cx="12" cy="7" r="4" />
                  </svg>
                  <span>Profile & Account</span>
                </button>
                {isDemoUser ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setUserMenuOpen(false);
                        void logout("/login?mode=register");
                      }}
                    >
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                        <circle cx="8.5" cy="7" r="4" />
                        <line x1="20" y1="8" x2="20" y2="14" />
                        <line x1="23" y1="11" x2="17" y2="11" />
                      </svg>
                      <span>Create Account</span>
                    </button>
                    <button
                      type="button"
                      className="logout-danger-btn"
                      onClick={() => {
                        setUserMenuOpen(false);
                        void logout("/login");
                      }}
                    >
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                        <polyline points="16 17 21 12 16 7" />
                        <line x1="21" y1="12" x2="9" y2="12" />
                      </svg>
                      <span>Exit Demo</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="logout-danger-btn"
                    onClick={() => {
                      setUserMenuOpen(false);
                      void logout("/login");
                    }}
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                      <polyline points="16 17 21 12 16 7" />
                      <line x1="21" y1="12" x2="9" y2="12" />
                    </svg>
                    <span>Log out</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </aside>

      {/* ==========================================================
          MAIN CONTENT (TOPBAR + DASHBOARD / CHAT)
      ========================================================== */}
      <main className="main-wrapper">
        {/* TOP NAVBAR */}
        <header className="top-navbar">
          <button
            type="button"
            className="nav-icon-btn sidebar-toggle-btn"
            onClick={toggleSidebar}
            aria-label="Toggle sidebar"
            aria-expanded={isMobileViewport ? mobileMenuOpen : !sidebarCollapsed}
            title={
              isMobileViewport
                ? mobileMenuOpen
                  ? "Hide sidebar"
                  : "Show sidebar"
                : sidebarCollapsed
                ? "Show sidebar"
                : "Hide sidebar"
            }
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="3" y1="6" x2="21" y2="6" />
              <line x1="3" y1="12" x2="21" y2="12" />
              <line x1="3" y1="18" x2="21" y2="18" />
            </svg>
          </button>

          <div className="mobile-navbar-brand" aria-hidden="true">
            <img src="/logo.png" alt="" width={20} height={20} className="mobile-navbar-logo" />
            <span>FindexFlow</span>
          </div>

          <div className="search-bar-wrap">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <input
              id="workspace-search"
              name="workspace-search"
              ref={searchInputRef}
              type="text"
              className="search-input"
              placeholder="Search documents"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  void sendQuestion();
                }
              }}
            />
            <span className="search-shortcut">Ctrl K</span>
          </div>

          <div className="top-navbar-actions">
            {isGuest && (
              <div className="demo-topbar-controls">
                <span
                  className="demo-mode-badge"
                  title="You are exploring FindexFlow in Guest Preview Mode with synthetic sample data"
                >
                  <span className="demo-mode-dot" aria-hidden="true" />
                  <span>Preview Mode</span>
                </span>
                <button
                  type="button"
                  className="demo-exit-btn"
                  onClick={() => openLoginModal({ mode: "login" })}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  className="demo-create-btn"
                  onClick={() => openLoginModal({ mode: "register" })}
                >
                  Create Account
                </button>
              </div>
            )}

            {isDemoUser && (
              <div className="demo-topbar-controls">
                <span
                  className="demo-mode-badge"
                  title="You are exploring an isolated, temporary Demo Mode sandbox"
                >
                  <span className="demo-mode-dot" aria-hidden="true" />
                  <span>Demo Mode</span>
                </span>
                <button
                  type="button"
                  className="demo-create-btn"
                  onClick={() => void logout("/login?mode=register")}
                >
                  Create Account
                </button>
                <button
                  type="button"
                  className="demo-exit-btn"
                  onClick={() => void logout("/login")}
                >
                  Exit Demo
                </button>
              </div>
            )}

            <button
              type="button"
              className="nav-icon-btn theme-toggle-btn"
              title={theme === "light" ? "Switch to Dark Mode" : "Switch to Light Mode"}
              onClick={() => toggleTheme()}
              aria-label="Toggle theme"
            >
              {theme === "light" ? (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                </svg>
              ) : (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="5" />
                  <line x1="12" y1="1" x2="12" y2="3" />
                  <line x1="12" y1="21" x2="12" y2="23" />
                  <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
                  <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
                  <line x1="1" y1="12" x2="3" y2="12" />
                  <line x1="21" y1="12" x2="23" y2="12" />
                  <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
                  <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
                </svg>
              )}
            </button>

            <button
              type="button"
              className="nav-icon-btn"
              title="Notifications"
              onClick={() => setNotice("No new notifications.")}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
                <path d="M13.73 21a2 2 0 0 1-3.46 0" />
              </svg>
              <span className="bell-badge" />
            </button>

            {!isGuest && (
              <div
                className="user-avatar top-navbar-avatar"
                title="Open Profile & Account"
                onClick={openUserProfile}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    openUserProfile();
                  }
                }}
              >
                {user?.display_name?.charAt(0)?.toUpperCase() || "A"}
              </div>
            )}
          </div>
        </header>

        {/* PAGE CONTENT */}
        <div className="page-container">
          {viewMode === "dashboard" || !hasMessages ? (
            <>
              {/* HERO BANNER SECTION */}
              <section className="hero-banner">
                <div className="hero-left">
                  <div className="hero-eyebrow">
                    Your documents, in conversation
                  </div>

                  <h1 className="hero-title">
                    Ask. Learn. Draft.
                    <em>All from your Docs.</em>
                  </h1>

                  <p className="hero-desc">
                    Get grounded answers with page references and build your personal knowledge library.
                  </p>

                  <div className="hero-cta-group">
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={triggerUpload}
                      disabled={uploading}
                    >
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                        <polyline points="17 8 12 3 7 8" />
                        <line x1="12" y1="3" x2="12" y2="15" />
                      </svg>
                      <span>{uploading ? (uploadStatusText || "Uploading...") : "Upload PDF →"}</span>
                    </button>

                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => setHowItWorksOpen(true)}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                        <polygon points="5 3 19 12 5 21 5 3" />
                      </svg>
                      <span>See How It Works</span>
                    </button>
                  </div>

                  {/* 4 FEATURES ROW */}
                  <div className="hero-features-row">
                    <div className="feature-pill">
                      <div className="feature-icon-circle feat-icon-1" aria-hidden="true">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                          <polyline points="14 2 14 8 20 8" />
                        </svg>
                      </div>
                      <span>Grounded in your docs</span>
                    </div>

                    <div className="feature-pill">
                      <div className="feature-icon-circle feat-icon-2" aria-hidden="true">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                          <circle cx="12" cy="12" r="10" />
                          <circle cx="12" cy="12" r="4" />
                        </svg>
                      </div>
                      <span>Exact page references</span>
                    </div>

                    <div className="feature-pill">
                      <div className="feature-icon-circle feat-icon-3" aria-hidden="true">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                          <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
                        </svg>
                      </div>
                      <span>Fast, reliable answers</span>
                    </div>

                    <div className="feature-pill">
                      <div className="feature-icon-circle feat-icon-4" aria-hidden="true">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                          <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                          <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                        </svg>
                      </div>
                      <span>Private workspace</span>
                    </div>
                  </div>
                </div>

                {/* HERO RIGHT - FOLIO PREVIEW STACK */}
                <div className="hero-right">
                  <div className="doc-card-stack">
                    <div className="back-doc-sheet">
                      <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
                        <span className={"file-type-badge " + bgBadge.className} style={{ width: 24, height: 22, fontSize: 7 }}>
                          {bgBadge.label}
                        </span>
                        <b style={{ fontSize: 11, color: "var(--navy-dark)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 165 }}>
                          {backgroundDoc ? backgroundDoc.filename : "Sample_Research_Report.pdf"}
                        </b>
                        <small style={{ fontSize: 10, color: "var(--text-muted)", marginLeft: "auto", whiteSpace: "nowrap" }}>
                          {backgroundDoc ? `${backgroundDoc.page_count}p` : "24p"}
                        </small>
                      </div>
                    </div>

                    <div className="floating-chat-card">
                      <div className="float-card-header">
                        <div className="float-card-avatar">
                          <img src="/logo.png" alt="FindexFlow" style={{ width: 16, height: 16, objectFit: "contain" }} />
                        </div>
                        <div className="float-card-title">
                          <b title={activePreviewDoc ? activePreviewDoc.filename : "FindexFlow_Quickstart_Guide.pdf"}>
                            {activePreviewDoc ? (activePreviewDoc.filename.length > 24 ? activePreviewDoc.filename.slice(0, 22) + "…" : activePreviewDoc.filename) : "FindexFlow_Quickstart_Guide.pdf"}
                          </b>
                          <small>
                            {activePreviewDoc ? `${activePreviewDoc.page_count} page${activePreviewDoc.page_count === 1 ? "" : "s"}` : "12 pages"}
                            {selectedDoc && " • Active Filter"}
                          </small>
                        </div>
                      </div>

                      <div
                        className="float-question-pill"
                        title="Click to ask this question"
                        onClick={() => {
                          setQuestion(sampleQA.question);
                          searchInputRef.current?.focus();
                        }}
                        style={{ cursor: "pointer" }}
                      >
                        {sampleQA.question}
                      </div>

                      <p className="float-answer-body">
                        {sampleQA.answer}
                      </p>

                      <div style={{ marginBottom: 8 }}>
                        <span className="float-page-tag">
                          <span className="citation-dot" aria-hidden="true" /> Page {sampleQA.page}
                        </span>
                      </div>

                      <div className="float-sources-footer">
                        <span>Sources</span>
                        {sampleQA.sources.map((s, idx) => (
                          <b key={idx}>{s}</b>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </section>

              {/* LOWER DASHBOARD (RECENTLY OPENED + QUICK ACTIONS) */}
              <section className="lower-dashboard-grid">
                {/* RECENTLY OPENED CARD */}
                <div className="dashboard-card">
                  <div className="card-topbar">
                    <div className="card-title-group">
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                        <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
                        <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
                      </svg>
                      <h2>Recently opened</h2>
                    </div>

                    <button
                      type="button"
                      className="card-topbar-link"
                      onClick={() => setAllDocsOpen(true)}
                    >
                      View all →
                    </button>
                  </div>

                  <div className="recent-docs-list">
                    {(selectedDocIds.length > 0
                      ? [
                          ...docs.filter((d) => selectedDocIds.includes(d.id)),
                          ...docs.filter((d) => !selectedDocIds.includes(d.id)),
                        ]
                      : docs
                    ).slice(0, 4).map((doc) => {
                      const badge = getFileBadge(doc.filename);
                      const isSelected = selectedDocIds.includes(doc.id);

                      return (
                        <div
                          key={doc.id}
                          className={"recent-doc-item " + (isSelected ? "recent-doc-active" : "")}
                          onClick={() => toggleDocSelection(doc.id)}
                          title="Click to toggle document in search scope"
                        >
                          <span className={"file-type-badge " + badge.className}>
                            {badge.label}
                          </span>

                          <div className="recent-doc-info">
                            <strong title={doc.filename}>{doc.filename}</strong>
                            <small>
                              {formatBytes(doc.byte_size)} • {doc.page_count} pages • Added{" "}
                              {getRelativeTime(doc.uploaded_at)}
                              {isSelected && " (Active Filter)"}
                            </small>
                          </div>

                          <button
                            type="button"
                            className="recent-doc-delete-btn"
                            title="Delete file"
                            aria-label={`Delete ${doc.filename}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              void removeDoc(doc);
                            }}
                          >
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <polyline points="3 6 5 6 21 6" />
                              <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                              <line x1="10" y1="11" x2="10" y2="17" />
                              <line x1="14" y1="11" x2="14" y2="17" />
                            </svg>
                          </button>
                        </div>
                      );
                    })}

                    {!docs.length && (
                      <div className="no-docs-hint">
                        No documents indexed yet. Click <b>Upload PDF</b> to add your first file.
                      </div>
                    )}
                  </div>
                </div>

                {/* QUICK ACTIONS CARD */}
                <div className="dashboard-card">
                  <div className="card-topbar">
                    <div className="card-title-group">
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                        <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
                      </svg>
                      <h2>Quick Actions</h2>
                    </div>
                  </div>

                  <div className="quick-actions-grid">
                    <div
                      className="action-tile action-tile-upload"
                      onClick={triggerUpload}
                    >
                      <div className="action-tile-icon">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                          <polyline points="17 8 12 3 7 8" />
                          <line x1="12" y1="3" x2="12" y2="15" />
                        </svg>
                      </div>
                      <span>Upload PDF</span>
                    </div>

                    <div
                      className="action-tile action-tile-chat"
                      onClick={() => void startNewChat()}
                    >
                      <div className="action-tile-icon">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                        </svg>
                      </div>
                      <span>New conversation</span>
                    </div>

                    <div
                      className="action-tile action-tile-lib"
                      onClick={() => setAllDocsOpen(true)}
                    >
                      <div className="action-tile-icon">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
                          <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
                        </svg>
                      </div>
                      <span>Browse library</span>
                    </div>

                    <div
                      className="action-tile action-tile-insights"
                      onClick={() => setInsightsOpen(true)}
                    >
                      <div className="action-tile-icon">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <line x1="18" y1="20" x2="18" y2="10" />
                          <line x1="12" y1="20" x2="12" y2="4" />
                          <line x1="6" y1="20" x2="6" y2="14" />
                        </svg>
                      </div>
                      <span>View insights</span>
                    </div>
                  </div>
                </div>
              </section>
            </>
          ) : (
            /* ==========================================================
               ACTIVE CONVERSATION VIEW
            ========================================================== */
            <div className="conversation-thread">
              <div className="thread-topbar">
                <div className="thread-title-area">
                  <button
                    type="button"
                    className="thread-back-btn"
                    onClick={() => setViewMode("dashboard")}
                    title="Return to Dashboard"
                    aria-label="Return to Dashboard"
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M19 12H5" />
                      <polyline points="12 19 5 12 12 5" />
                    </svg>
                    <span className="thread-back-label">Dashboard</span>
                  </button>
                  <div className="thread-title-wrap">
                    <h2>
                      {conversations.find((c) => c.id === activeConversationId)?.title || "Conversation"}
                    </h2>
                    <div className="thread-meta-row">
                      {selectedDocIds.length === 1 && selectedDoc ? (
                        <span className="thread-doc-badge" title={`Filtered to ${selectedDoc.filename}`}>
                          <span className="thread-doc-dot" />
                          <span className="thread-doc-name">{selectedDoc.filename}</span>
                        </span>
                      ) : selectedDocIds.length > 1 ? (
                        <span
                          className="thread-doc-badge"
                          title={`Filtered to: ${selectedDocs.map((d) => d.filename).join(", ")}`}
                        >
                          <span className="thread-doc-dot" />
                          <span className="thread-doc-name">{selectedDocIds.length} docs selected</span>
                        </span>
                      ) : (
                        <span className="thread-doc-badge" title="Searching across all uploaded documents">
                          <span className="thread-doc-dot" />
                          <span className="thread-doc-name">All Documents</span>
                        </span>
                      )}
                      <span className="thread-meta-sep" aria-hidden="true">·</span>
                      <span className="thread-count-badge">
                        {messages.length} message{messages.length !== 1 ? "s" : ""}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="thread-actions-group">
                  <div className="export-menu-container">
                    <button
                      type="button"
                      className="thread-action-btn thread-export-trigger"
                      title="Export conversation (PDF / Markdown)"
                      onClick={(e) => {
                        e.stopPropagation();
                        setExportMenuOpen((prev) => !prev);
                      }}
                      disabled={!messages.length}
                      aria-label="Export conversation"
                      aria-expanded={exportMenuOpen}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                        <polyline points="7 10 12 15 17 10" />
                        <line x1="12" y1="15" x2="12" y2="3" />
                      </svg>
                      <span className="thread-export-label">Export</span>
                      <svg className="thread-caret-icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="6 9 12 15 18 9" />
                      </svg>
                    </button>
                    {exportMenuOpen && (
                      <div className="export-dropdown-menu" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className="export-dropdown-item"
                          onClick={() => {
                            setExportMenuOpen(false);
                            exportChatAsPDF();
                          }}
                        >
                          <svg className="export-item-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                            <polyline points="14 2 14 8 20 8" />
                          </svg>
                          <div>
                            <strong>Export as PDF (.pdf)</strong>
                            <small>Executive formatted transcript</small>
                          </div>
                        </button>
                        <button
                          type="button"
                          className="export-dropdown-item"
                          onClick={() => {
                            setExportMenuOpen(false);
                            exportChatAsMarkdown();
                          }}
                        >
                          <svg className="export-item-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
                            <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
                          </svg>
                          <div>
                            <strong>Export as Markdown (.md)</strong>
                            <small>Plain text document format</small>
                          </div>
                        </button>
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    className="thread-action-btn thread-new-chat-btn"
                    onClick={() => void startNewChat()}
                    disabled={loading}
                    title="Start a new chat"
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                      <line x1="12" y1="5" x2="12" y2="19" />
                      <line x1="5" y1="12" x2="19" y2="12" />
                    </svg>
                    <span className="thread-new-label-full">New Chat</span>
                    <span className="thread-new-label-short">New</span>
                  </button>
                </div>
              </div>

              {messages.map((message, index) => (
                <div
                  key={index}
                  className={"chat-bubble " + (message.role === "user" ? "chat-bubble-user" : "chat-bubble-assistant")}
                >
                  <div
                    className="bubble-avatar"
                    style={message.role === "user" ? { cursor: "pointer" } : undefined}
                    title={message.role === "user" ? "Open Profile & Account" : undefined}
                    onClick={message.role === "user" ? openUserProfile : undefined}
                  >
                    {message.role === "user" ? (
                      user?.display_name?.charAt(0)?.toUpperCase() || "U"
                    ) : (
                      <img src="/logo.png" alt="FindexFlow" style={{ width: 22, height: 22, objectFit: "contain" }} />
                    )}
                  </div>

                  <div className="bubble-content-card">
                    {message.role === "assistant" && (
                      <div className="bubble-sender-name">
                        <div className="sender-meta-group">
                          <span className="sender-name-text">FindexFlow</span>
                          <span className="assistant-pill-tag">Assistant</span>
                          {!!message.sources?.length && !!message.content && !isAnswerNotFound(message.content) ? (
                            <span className="grounded-pill-tag" title="Verified against document citations">
                              Grounded
                            </span>
                          ) : (
                            (message.content?.toLowerCase().includes("could not find the answer in the uploaded documents") ||
                             message.content?.toLowerCase().includes("not found in the uploaded documents")) && (
                              <span className="ungrounded-pill-tag" title="No matching document excerpt found">
                                Not in documents
                              </span>
                            )
                          )}
                        </div>
                      </div>
                    )}

                    {message.role === "assistant" ? (
                      message.content ? (
                        <FormattedMessage
                          content={message.content}
                          sources={message.sources}
                          isStreaming={loading && index === messages.length - 1}
                        />
                      ) : loading && index === messages.length - 1 ? (
                        <div className="assistant-generating-state">
                          <div className="generating-pulse-line">
                            <span className="generating-pulse-dot" />
                            <span className="generating-pulse-text">Searching documents & formulating answer...</span>
                          </div>
                        </div>
                      ) : null
                    ) : (
                      <p className="user-bubble-text">
                        {message.content}
                      </p>
                    )}

                    {message.role === "assistant" && !!message.content && !(loading && index === messages.length - 1) && (() => {
                      const hasValidSources = !!message.sources?.length && !isAnswerNotFound(message.content);
                      const groupedPages = hasValidSources ? getGroupedSources(message.sources!) : [];
                      const totalPassages = hasValidSources ? message.sources!.length : 0;
                      const isExpanded = !!expandedSources[index];
                      const isMenuOpen = openMsgMenuIndex === index;
                      const isSpeaking = speakingIndex === index;

                      return (
                        <>
                          <div className="msg-chatgpt-actions">
                            <button
                              type="button"
                              className={`msg-icon-btn ${copiedIndex === index ? "active" : ""}`}
                              onClick={() => void copyToClipboard(message.content, index)}
                              title={copiedIndex === index ? "Copied" : "Copy response"}
                              aria-label="Copy response"
                            >
                              {copiedIndex === index ? (
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                  <polyline points="20 6 9 17 4 12" />
                                </svg>
                              ) : (
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                                  <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                                  <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                                </svg>
                              )}
                            </button>

                            <button
                              type="button"
                              className={`msg-icon-btn ${messageReactions[index] === "like" ? "active-like" : ""}`}
                              onClick={() => handleReaction(index, "like")}
                              title="Good response"
                              aria-label="Good response"
                            >
                              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M7 10v12" />
                                <path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z" />
                              </svg>
                            </button>

                            <button
                              type="button"
                              className={`msg-icon-btn ${messageReactions[index] === "dislike" ? "active-dislike" : ""}`}
                              onClick={() => handleReaction(index, "dislike")}
                              title="Bad response"
                              aria-label="Bad response"
                            >
                              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M17 14V2" />
                                <path d="M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88Z" />
                              </svg>
                            </button>

                            <button
                              type="button"
                              className={`msg-icon-btn ${isSpeaking ? "active" : ""}`}
                              onClick={() => toggleSpeakMessage(message.content, index)}
                              title={isSpeaking ? "Stop reading aloud" : "Read aloud"}
                              aria-label={isSpeaking ? "Stop reading aloud" : "Read aloud"}
                            >
                              {isSpeaking ? (
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                                  <line x1="22" y1="9" x2="16" y2="15" />
                                  <line x1="16" y1="9" x2="22" y2="15" />
                                </svg>
                              ) : (
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                                  <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                                  <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                                </svg>
                              )}
                            </button>

                            <button
                              type="button"
                              className="msg-icon-btn"
                              onClick={() => void shareMessage(message)}
                              title="Share response"
                              aria-label="Share response"
                            >
                              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
                                <polyline points="16 6 12 2 8 6" />
                                <line x1="12" y1="2" x2="12" y2="15" />
                              </svg>
                            </button>

                            <div className="msg-more-wrap" onClick={(e) => e.stopPropagation()}>
                              <button
                                type="button"
                                className={`msg-icon-btn ${isMenuOpen ? "menu-open" : ""}`}
                                onClick={() => setOpenMsgMenuIndex((prev) => (prev === index ? null : index))}
                                title="More options"
                                aria-label="More options"
                                aria-expanded={isMenuOpen}
                              >
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                                  <circle cx="5" cy="12" r="1.8" />
                                  <circle cx="12" cy="12" r="1.8" />
                                  <circle cx="19" cy="12" r="1.8" />
                                </svg>
                              </button>

                              {isMenuOpen && (
                                <div className="msg-more-popover" role="menu">
                                  <div className="msg-more-timestamp">
                                    {formatMessageTimestamp(message.created_at)}
                                  </div>

                                  {index === messages.length - 1 && !loading && (
                                    <button
                                      type="button"
                                      className="msg-more-menu-item"
                                      role="menuitem"
                                      onClick={() => {
                                        setOpenMsgMenuIndex(null);
                                        void regenerateLastResponse();
                                      }}
                                    >
                                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                        <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                                        <path d="M3 3v5h5" />
                                        <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
                                        <path d="M16 16h5v5" />
                                      </svg>
                                      <span>Retry</span>
                                    </button>
                                  )}

                                  <button
                                    type="button"
                                    className="msg-more-menu-item"
                                    role="menuitem"
                                    onClick={() => void branchInNewChat(index)}
                                  >
                                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                      <line x1="6" y1="3" x2="6" y2="15" />
                                      <circle cx="18" cy="6" r="3" />
                                      <circle cx="6" cy="18" r="3" />
                                      <path d="M18 9a9 9 0 0 1-9 9" />
                                    </svg>
                                    <span>Branch in new chat</span>
                                  </button>

                                  {hasValidSources && (
                                    <button
                                      type="button"
                                      className="msg-more-menu-item"
                                      role="menuitem"
                                      onClick={() => {
                                        setOpenMsgMenuIndex(null);
                                        toggleSources(index);
                                      }}
                                    >
                                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                        <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
                                        <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
                                      </svg>
                                      <span>{isExpanded ? "Hide sources" : `View sources (${totalPassages})`}</span>
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>

                            {hasValidSources && (
                              <button
                                type="button"
                                className={`msg-sources-trigger ${isExpanded ? "active" : ""}`}
                                onClick={() => toggleSources(index)}
                                title={isExpanded ? "Hide source citations" : "View source citations"}
                              >
                                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                  <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
                                  <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
                                </svg>
                                <span>Sources · {groupedPages.length}</span>
                              </button>
                            )}
                          </div>

                          {hasValidSources && isExpanded && (
                            <div className="sources-drawer">
                              <div className="sources-drawer-header">
                                <div className="sources-drawer-title">
                                  <svg className="drawer-title-icon" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
                                    <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
                                  </svg>
                                  <span>
                                    {totalPassages} passage{totalPassages > 1 ? "s" : ""} cited from {groupedPages.length} page{groupedPages.length > 1 ? "s" : ""}
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  className="sources-drawer-close"
                                  onClick={() => toggleSources(index)}
                                  title="Collapse citations"
                                >
                                  Collapse
                                </button>
                              </div>

                              <div className="sources-drawer-grid">
                                {message.sources!.map((src, sIdx) => {
                                  const passageKey = `${index}-${sIdx}`;
                                  const isPassageCopied = copiedPassageId === passageKey;
                                  const matchPercent = Math.round((src.score || 0) * 100);

                                  return (
                                    <div
                                      key={sIdx}
                                      className="source-drawer-card"
                                      id={`source-card-${index}-${sIdx}`}
                                    >
                                      <div className="drawer-card-top">
                                        <div className="drawer-card-file" title={src.filename}>
                                          <svg className="file-doc-icon" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                                            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                                            <polyline points="14 2 14 8 20 8" />
                                          </svg>
                                          <span className="file-name-text">{src.filename}</span>
                                        </div>

                                        <div className="drawer-card-meta">
                                          <span className="drawer-page-badge">Page {src.page_number}</span>
                                          {src.score > 0 && (
                                            <span className="drawer-score-badge" title={`Relevance score: ${src.score.toFixed(2)}`}>
                                              {matchPercent}% match
                                            </span>
                                          )}
                                          <button
                                            type="button"
                                            className="drawer-copy-btn"
                                            onClick={() => void copyPassage(src.text, passageKey)}
                                            title="Copy this excerpt"
                                          >
                                            {isPassageCopied ? "Copied" : "Copy"}
                                          </button>
                                        </div>
                                      </div>

                                      <div className="drawer-card-body">
                                        <p className="drawer-passage-text">{src.text}</p>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </>
                      );
                    })()}
                  </div>
                </div>
              ))}

              {loading && (!messages.length || messages[messages.length - 1].role !== "assistant") && (
                <div className="chat-bubble chat-bubble-assistant">
                  <div className="bubble-avatar">
                    <img src="/logo.png" alt="FindexFlow" style={{ width: 22, height: 22, objectFit: "contain" }} />
                  </div>
                  <div className="bubble-content-card">
                    <div className="assistant-generating-state">
                      <div className="generating-pulse-line">
                        <span className="generating-pulse-dot" />
                        <span className="generating-pulse-text">Searching documents & formulating answer...</span>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              <div ref={endRef} />
            </div>
          )}
        </div>

        {/* ==========================================================
            CHATGPT / GEMINI STYLE 2-TIER FLOATING BOTTOM COMPOSER
        ========================================================== */}
        <div
          className={
            "composer-dock" +
            (viewMode === "dashboard" || !hasMessages ? " composer-dock-dashboard" : "")
          }
        >
          <form className="composer-card" onSubmit={submit}>
            {/* TOP ROW: FULL-WIDTH AUTO-GROWING TEXTAREA */}
            <div className="composer-textarea-wrap">
              <textarea
                id="workspace-composer"
                name="question"
                ref={textareaRef}
                className="composer-textarea"
                rows={1}
                placeholder={
                  docs.length
                    ? selectedDocIds.length === 1
                      ? `Ask about "${selectedDocs[0]?.filename}"...`
                      : selectedDocIds.length > 1
                      ? `Ask about ${selectedDocIds.length} selected documents...`
                      : "Ask anything about your documents..."
                    : "Ask about FindexFlow, or upload a document to start..."
                }
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={onKeyDown}
                disabled={!online || loading}
              />
            </div>

            {/* BOTTOM ROW: ACTIONS BAR */}
            <div className="composer-bottom-bar">
              {/* LEFT GROUP: ATTACH BUTTON (+) & ACTIVE FILTER CHIP */}
              <div className="composer-bottom-left">
                <button
                  type="button"
                  className="composer-action-icon-btn"
                  title="Attach Document"
                  onClick={triggerUpload}
                  disabled={uploading}
                  aria-label="Attach Document"
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="12" y1="5" x2="12" y2="19" />
                    <line x1="5" y1="12" x2="19" y2="12" />
                  </svg>
                </button>

                {uploading && (
                  <span className="uploading-status-pill" aria-live="polite">
                    <span className="uploading-spinner" />
                    {uploadStatusText || "Indexing document..."}
                  </span>
                )}

                {selectedDocIds.length > 0 && (
                  <div
                    className="composer-filter-chip"
                    title={
                      selectedDocIds.length === 1
                        ? `Searching only inside "${selectedDocs[0]?.filename}". Click ✕ to search all documents.`
                        : `Searching inside ${selectedDocIds.length} selected documents (${selectedDocs.map((d) => d.filename).join(", ")}). Click ✕ to search all documents.`
                    }
                    onClick={clearDocSelection}
                  >
                    <span>
                      Filter: {selectedDocIds.length === 1 ? (selectedDocs[0]?.filename.length > 20 ? selectedDocs[0]?.filename.slice(0, 18) + "…" : selectedDocs[0]?.filename) : `${selectedDocIds.length} docs selected`}
                    </span>
                    <span className="filter-chip-close">✕ (All Docs)</span>
                  </div>
                )}
              </div>

              {/* RIGHT GROUP: SCOPE / MIC / SEND */}
              <div className="composer-bottom-right">
                {docs.length > 1 && (
                  <div style={{ position: "relative" }}>
                    <button
                      type="button"
                      className="composer-scope-dropdown"
                      onClick={(e) => {
                        e.stopPropagation();
                        setScopeMenuOpen((prev) => !prev);
                      }}
                      title="Select documents to search within"
                      style={{ display: "flex", alignItems: "center", gap: 5 }}
                    >
                      <span>
                        {selectedDocIds.length === 0
                          ? `All Docs (${docs.length})`
                          : selectedDocIds.length === 1
                          ? `1 Doc: ${selectedDocs[0]?.filename.length > 12 ? selectedDocs[0]?.filename.slice(0, 10) + "…" : selectedDocs[0]?.filename}`
                          : `${selectedDocIds.length} Docs Selected`}
                      </span>
                      <span style={{ fontSize: 9 }}>▾</span>
                    </button>

                    {scopeMenuOpen && (
                      <div className="scope-dropdown-menu" onClick={(e) => e.stopPropagation()}>
                        <div className="scope-dropdown-header">
                          <span>Search Scope</span>
                          <div style={{ display: "flex", gap: 6 }}>
                            <button
                              type="button"
                              className="scope-action-btn"
                              onClick={() => {
                                clearDocSelection();
                                setNotice("Searching across all documents.");
                              }}
                            >
                              All
                            </button>
                            <button
                              type="button"
                              className="scope-action-btn"
                              onClick={() => {
                                selectAllDocs();
                                setNotice("Selected all documents.");
                              }}
                            >
                              Select All
                            </button>
                          </div>
                        </div>
                        <div className="scope-dropdown-list">
                          {docs.map((d) => {
                            const isChecked = selectedDocIds.includes(d.id);
                            return (
                              <label key={d.id} className="scope-dropdown-item">
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={() => toggleDocSelection(d.id)}
                                />
                                <span className="scope-item-name" title={d.filename}>
                                  {d.filename}
                                </span>
                                <span className="scope-item-badge">{d.page_count}p</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* MICROPHONE BUTTON */}
                <button
                  type="button"
                  className={"composer-mic-btn " + (isListening ? "composer-mic-active" : "")}
                  onClick={toggleVoiceInput}
                  title={isListening ? "Listening... Click to stop" : "Voice input (Speak to dictate)"}
                  aria-label="Voice input"
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                    <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                    <line x1="12" y1="19" x2="12" y2="22" />
                  </svg>
                </button>

                {/* SEND / STOP CIRCLE BUTTON */}
                {loading ? (
                  <button
                    type="button"
                    className="composer-send-circle-btn composer-stop-circle-btn"
                    title="Stop generating"
                    onClick={handleStopGeneration}
                    aria-label="Stop generating"
                  >
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor">
                      <rect x="4" y="4" width="16" height="16" rx="2" />
                    </svg>
                  </button>
                ) : (
                  <button
                    type="submit"
                    className="composer-send-circle-btn"
                    disabled={!question.trim()}
                    aria-label="Send"
                    title="Send message (Enter)"
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                      <line x1="12" y1="19" x2="12" y2="5" />
                      <polyline points="5 12 12 5 19 12" />
                    </svg>
                  </button>
                )}
              </div>
            </div>
          </form>

          {/* DOCK CAPTION */}
          <div className="composer-dock-caption">
            <span>● Answers grounded in your documents</span>
            <span>•</span>
            <span>Citations with page numbers</span>
            <span>•</span>
            <span>Enter to send</span>
          </div>
        </div>

        {/* NOTICES */}
        {error && (
          <div className="app-notice app-notice-error">
            <span>!</span>
            <span>{error}</span>
            <button onClick={() => setError("")} style={{ border: 0, background: "none", cursor: "pointer", marginLeft: "auto" }}>✕</button>
          </div>
        )}

        {notice && !error && (
          <div className="app-notice app-notice-success">
            <span>✓</span>
            <span>{notice}</span>
            <button onClick={() => setNotice("")} style={{ border: 0, background: "none", cursor: "pointer", marginLeft: "auto" }}>✕</button>
          </div>
        )}

        {/* MODAL: ALL DOCUMENTS MANAGER */}
        {allDocsOpen && (
          <div className="modal-overlay" onClick={() => setAllDocsOpen(false)}>
            <div
              className="modal-box modal-box-large library-modal-box"
              role="dialog"
              aria-modal="true"
              aria-label="Document Library"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="modal-header library-modal-header">
                <div className="library-header-copy">
                  <div className="library-title-heading">
                    <svg className="library-title-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                      <polyline points="14 2 14 8 20 8" />
                      <line x1="16" y1="13" x2="8" y2="13" />
                      <line x1="16" y1="17" x2="8" y2="17" />
                      <line x1="10" y1="9" x2="8" y2="9" />
                    </svg>
                    <h3>Document Library</h3>
                  </div>
                  <p className="library-header-subtitle">
                    {docs.length} indexed document{docs.length !== 1 ? "s" : ""} available for semantic search and citation grounded answers.
                  </p>
                </div>
                <div className="library-header-actions">
                  <button
                    type="button"
                    className="btn-primary library-upload-btn"
                    onClick={() => {
                      triggerUpload();
                    }}
                    disabled={uploading}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242" />
                      <path d="M12 12v9" />
                      <path d="m16 16-4-4-4 4" />
                    </svg>
                    <span>Upload File</span>
                  </button>
                  <button
                    type="button"
                    className="library-close-btn"
                    onClick={() => setAllDocsOpen(false)}
                    aria-label="Close Document Library"
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                      <line x1="18" y1="6" x2="6" y2="18" />
                      <line x1="6" y1="6" x2="18" y2="18" />
                    </svg>
                  </button>
                </div>
              </div>

              {/* SEARCH, FORMAT FILTERS & SORT */}
              <div className="library-controls">
                <div className="library-search-wrap">
                  <svg className="library-search-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="11" cy="11" r="8" />
                    <line x1="21" y1="21" x2="16.65" y2="16.65" />
                  </svg>
                  <input
                    type="text"
                    className="settings-input library-search-input"
                    placeholder="Search by filename..."
                    value={docSearchQuery}
                    onChange={(e) => setDocSearchQuery(e.target.value)}
                  />
                  {docSearchQuery && (
                    <button
                      type="button"
                      className="library-search-clear"
                      onClick={() => setDocSearchQuery("")}
                      aria-label="Clear search"
                    >
                      ✕
                    </button>
                  )}
                </div>

                <div className="library-format-pills">
                  {(["all", "pdf", "doc", "txt", "md"] as const).map((fmt) => {
                    const isActive = docFormatFilter === fmt;
                    const labelMap: Record<typeof fmt, string> = {
                      all: "All",
                      pdf: "PDF",
                      doc: "DOC",
                      txt: "TXT",
                      md: "MD",
                    };
                    return (
                      <button
                        key={fmt}
                        type="button"
                        className={`doc-filter-pill library-fmt-pill fmt-${fmt} ${isActive ? "doc-filter-pill-active" : ""}`}
                        onClick={() => setDocFormatFilter(fmt)}
                      >
                        {fmt === "all" && (
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <polygon points="12 2 2 7 12 12 22 7 12 2" />
                            <polyline points="2 17 12 22 22 17" />
                            <polyline points="2 12 12 17 22 12" />
                          </svg>
                        )}
                        {fmt === "pdf" && (
                          <span className="fmt-mini-badge fmt-mini-pdf">PDF</span>
                        )}
                        {fmt === "doc" && (
                          <span className="fmt-mini-badge fmt-mini-doc">W</span>
                        )}
                        {fmt === "txt" && (
                          <svg className="fmt-icon-txt" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                            <line x1="4" y1="7" x2="20" y2="7" />
                            <line x1="4" y1="12" x2="16" y2="12" />
                            <line x1="4" y1="17" x2="12" y2="17" />
                          </svg>
                        )}
                        {fmt === "md" && (
                          <span className="fmt-mini-badge fmt-mini-md">M↓</span>
                        )}
                        <span>{labelMap[fmt]}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="library-sort-row">
                  <div className="library-sort-pill">
                    <svg className="library-sort-arrows" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="m7 15 5 5 5-5" />
                      <path d="m7 9 5-5 5 5" />
                    </svg>
                    <select
                      className="library-sort-select"
                      value={docSortBy}
                      onChange={(e) => setDocSortBy(e.target.value as "date" | "name" | "size")}
                      aria-label="Sort documents"
                    >
                      <option value="date">Newest First</option>
                      <option value="name">Name (A-Z)</option>
                      <option value="size">File Size</option>
                    </select>
                    <svg className="library-sort-caret" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="6 9 12 15 18 9" />
                    </svg>
                  </div>
                </div>
              </div>

              {/* MULTI-SELECT ACTION BAR */}
              <div className="library-selection-bar">
                <span className="library-selection-status">
                  {selectedDocIds.length === 0
                    ? "Searching all documents"
                    : `${selectedDocIds.length} of ${docs.length} selected`}
                </span>
                <div className="library-selection-btns">
                  <button
                    type="button"
                    className="library-mini-btn"
                    onClick={selectAllDocs}
                    disabled={docs.length === 0 || selectedDocIds.length === docs.length}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="3" y="3" width="18" height="18" rx="4" />
                      <polyline points="9 12 11 14 15 10" />
                    </svg>
                    <span>Select All</span>
                  </button>
                  <button
                    type="button"
                    className="library-mini-btn"
                    onClick={clearDocSelection}
                    disabled={selectedDocIds.length === 0}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="3 6 5 6 21 6" />
                      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                    </svg>
                    <span>
                      {selectedDocIds.length > 0 ? `Clear (${selectedDocIds.length})` : "Clear (All Docs)"}
                    </span>
                  </button>
                </div>
              </div>

              {/* DOCUMENTS LIST */}
              <div className="library-docs-list">
                {filteredDocs.map((d) => {
                  const badge = getFileBadge(d.filename);
                  const isSelected = selectedDocIds.includes(d.id);
                  return (
                    <div
                      key={d.id}
                      className={`library-doc-card ${isSelected ? "selected" : ""}`}
                      onClick={() => toggleDocSelection(d.id)}
                    >
                      <div className="library-doc-main">
                        <input
                          type="checkbox"
                          className="library-doc-checkbox"
                          checked={isSelected}
                          onChange={(e) => {
                            e.stopPropagation();
                            toggleDocSelection(d.id);
                          }}
                          aria-label={`Select ${d.filename}`}
                        />
                        <div className={"library-file-badge " + badge.className}>
                          <span className="library-file-fold" aria-hidden="true" />
                          <span className="library-file-label">{badge.label}</span>
                        </div>

                        <div className="library-doc-info">
                          <div className="library-doc-title-row">
                            <strong className="library-doc-filename" title={d.filename}>
                              {d.filename}
                            </strong>
                            {isSelected && (
                              <span className="library-doc-selected-tag">
                                Selected
                              </span>
                            )}
                          </div>
                          <div className="library-doc-meta">
                            {formatBytes(d.byte_size)} • {d.page_count} pages • {d.chunk_count} passages • Added {getRelativeTime(d.uploaded_at)}
                          </div>
                        </div>
                      </div>

                      <div className="library-doc-actions" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className={`library-select-btn ${isSelected ? "selected" : ""}`}
                          onClick={() => toggleDocSelection(d.id)}
                        >
                          {isSelected ? "Selected" : "Select"}
                        </button>

                        <button
                          type="button"
                          className="library-delete-btn"
                          title="Delete document"
                          aria-label={`Delete ${d.filename}`}
                          onClick={() => void removeDoc(d)}
                        >
                          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="3 6 5 6 21 6" />
                            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                            <line x1="10" y1="11" x2="10" y2="17" />
                            <line x1="14" y1="11" x2="14" y2="17" />
                          </svg>
                        </button>
                      </div>
                    </div>
                  );
                })}

                {!filteredDocs.length && (
                  <div className="no-docs-hint" style={{ padding: 32 }}>
                    {docs.length === 0 ? "No documents uploaded yet." : "No documents match your search criteria."}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* MODAL: SEE HOW IT WORKS */}
        {howItWorksOpen && (
          <div className="modal-overlay" onClick={() => setHowItWorksOpen(false)}>
            <div className="modal-box" role="dialog" aria-modal="true" aria-label="See How It Works" onClick={(e) => e.stopPropagation()}>
              <div className="modal-header">
                <h3>See How It Works</h3>
                <button type="button" className="modal-close-btn" onClick={() => setHowItWorksOpen(false)}>✕</button>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 14, fontSize: 13, lineHeight: 1.6, color: "var(--text-secondary)" }}>
                <div>
                  <b style={{ color: "var(--navy-dark)" }}>1. Upload Your Documents</b>
                  <p>Upload PDF, Word (.docx), or Markdown (.md, .txt) files. Text is automatically parsed, chunked, and indexed into the local vector search engine.</p>
                </div>
                <div>
                  <b style={{ color: "var(--navy-dark)" }}>2. Ask Any Question</b>
                  <p>Filter by a specific document or query your entire library in plain English with natural language questions.</p>
                </div>
                <div>
                  <b style={{ color: "var(--navy-dark)" }}>3. Grounded Answers with Citations</b>
                  <p>The AI verifies document passages and streams transparent responses with exact page numbers and clickable source references.</p>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* MODAL: LIBRARY & INSIGHTS */}
        {insightsOpen && (
          <div className="modal-overlay" onClick={() => setInsightsOpen(false)}>
            <div className="modal-box" role="dialog" aria-modal="true" aria-label="Library and Insights" onClick={(e) => e.stopPropagation()}>
              <div className="modal-header">
                <h3>Library & Insights</h3>
                <button type="button" className="modal-close-btn" onClick={() => setInsightsOpen(false)}>✕</button>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 12, fontSize: 13 }}>
                <div className="insights-metric-card">
                  <b style={{ color: "var(--navy-dark)" }}>Total Documents:</b> {docs.length}
                </div>
                <div className="insights-metric-card">
                  <b style={{ color: "var(--navy-dark)" }}>Total Indexed Pages:</b> {docs.reduce((acc, d) => acc + d.page_count, 0)}
                </div>
                <div className="insights-metric-card">
                  <b style={{ color: "var(--navy-dark)" }}>Total Search Passages (Chunks):</b> {docs.reduce((acc, d) => acc + d.chunk_count, 0)}
                </div>
                <div className="insights-metric-card">
                  <b style={{ color: "var(--navy-dark)" }}>Conversations:</b> {conversations.length}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* MODAL: SETTINGS */}
        {settingsOpen && (
          <div className="modal-overlay" onClick={() => setSettingsOpen(false)}>
            <div className="modal-box modal-box-large" role="dialog" aria-modal="true" aria-label="Settings" onClick={(e) => e.stopPropagation()}>
              <div className="modal-header">
                <div>
                  <h3 style={{ margin: 0 }}>Settings</h3>
                  <p style={{ color: "var(--text-muted)", fontSize: 12, margin: "3px 0 0" }}>
                    Manage account security, password, appearance, AI search tuning, and data privacy.
                  </p>
                </div>
                <button
                  type="button"
                  className="modal-close-btn"
                  onClick={() => setSettingsOpen(false)}
                >
                  ✕
                </button>
              </div>

              {/* TABS */}
              <div className="settings-tabs">
                <button
                  type="button"
                  className={"settings-tab-btn " + (settingsTab === "security" ? "settings-tab-btn-active" : "")}
                  onClick={() => setSettingsTab("security")}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                    <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                  </svg>
                  <span>Security</span>
                </button>
                <button
                  type="button"
                  className={"settings-tab-btn " + (settingsTab === "profile" ? "settings-tab-btn-active" : "")}
                  onClick={() => setSettingsTab("profile")}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                    <circle cx="12" cy="7" r="4" />
                  </svg>
                  <span>Profile & Account</span>
                </button>
                <button
                  type="button"
                  className={"settings-tab-btn " + (settingsTab === "appearance" ? "settings-tab-btn-active" : "")}
                  onClick={() => setSettingsTab("appearance")}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="5" />
                    <line x1="12" y1="1" x2="12" y2="3" />
                    <line x1="12" y1="21" x2="12" y2="23" />
                  </svg>
                  <span>Theme</span>
                </button>
                <button
                  type="button"
                  className={"settings-tab-btn " + (settingsTab === "rag" ? "settings-tab-btn-active" : "")}
                  onClick={() => setSettingsTab("rag")}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
                  </svg>
                  <span>AI Retrieval</span>
                </button>
                <button
                  type="button"
                  className={"settings-tab-btn " + (settingsTab === "data" ? "settings-tab-btn-active" : "")}
                  onClick={() => setSettingsTab("data")}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                  </svg>
                  <span>Data & Privacy</span>
                </button>
              </div>

              {/* TAB 1: SECURITY & PASSWORD */}
              {settingsTab === "security" && (
                <div>
                  <div className="settings-card">
                    <div className="settings-card-title">Change Password</div>
                    <div className="settings-card-desc">
                      Verify your current password to set a new secure password (minimum 8 characters).
                    </div>

                    {passwordSuccess && (
                      <div className="settings-msg-success">
                        <span>✓</span> {passwordSuccess}
                      </div>
                    )}
                    {passwordError && (
                      <div className="settings-msg-error">
                        <span>!</span> {passwordError}
                      </div>
                    )}

                    {isDemoUser ? (
                      <div className="settings-demo-notice">
                        <p>
                          Security settings and password management are disabled in{" "}
                          <strong>Demo Mode</strong>. Create a free personal account to
                          save your own documents and manage security.
                        </p>
                        <button
                          type="button"
                          className="settings-btn-save"
                          onClick={() => void logout("/login?mode=register")}
                        >
                          Create Personal Account
                        </button>
                      </div>
                    ) : (
                    <form onSubmit={handlePasswordChange}>
                      <div className="settings-field">
                        <label className="settings-label">Current Password</label>
                        <div className="settings-input-wrap">
                          <input
                            type={showPasswords ? "text" : "password"}
                            className="settings-input"
                            style={{ paddingRight: 40 }}
                            placeholder="Enter your current password"
                            value={currentPassword}
                            onChange={(e) => setCurrentPassword(e.target.value)}
                            required
                          />
                          <button
                            type="button"
                            className="settings-toggle-eye"
                            onClick={() => setShowPasswords(!showPasswords)}
                            aria-label={showPasswords ? "Hide password" : "Show password"}
                            title={showPasswords ? "Hide password" : "Show password"}
                            tabIndex={-1}
                          >
                            {showPasswords ? (
                              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                                <line x1="1" y1="1" x2="23" y2="23" />
                              </svg>
                            ) : (
                              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                                <circle cx="12" cy="12" r="3" />
                              </svg>
                            )}
                          </button>
                        </div>
                      </div>

                      <div className="settings-field">
                        <label className="settings-label">New Password (minimum 8 characters)</label>
                        <div className="settings-input-wrap">
                          <input
                            type={showPasswords ? "text" : "password"}
                            className="settings-input"
                            style={{ paddingRight: 40 }}
                            placeholder="Enter new strong password"
                            value={newPassword}
                            onChange={(e) => setNewPassword(e.target.value)}
                            required
                            minLength={8}
                          />
                          <button
                            type="button"
                            className="settings-toggle-eye"
                            onClick={() => setShowPasswords(!showPasswords)}
                            aria-label={showPasswords ? "Hide password" : "Show password"}
                            title={showPasswords ? "Hide password" : "Show password"}
                            tabIndex={-1}
                          >
                            {showPasswords ? (
                              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                                <line x1="1" y1="1" x2="23" y2="23" />
                              </svg>
                            ) : (
                              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                                <circle cx="12" cy="12" r="3" />
                              </svg>
                            )}
                          </button>
                        </div>
                        {newPassword && (
                          <div style={{ fontSize: 11, color: newPassword.length >= 8 ? "#10b981" : "#f59e0b", marginTop: 4 }}>
                            {newPassword.length >= 8 ? "✓ Good password length" : `Need ${8 - newPassword.length} more characters`}
                          </div>
                        )}
                      </div>

                      <div className="settings-field">
                        <label className="settings-label">Confirm New Password</label>
                        <div className="settings-input-wrap">
                          <input
                            type={showPasswords ? "text" : "password"}
                            className="settings-input"
                            style={{ paddingRight: 40 }}
                            placeholder="Re-enter new password"
                            value={confirmPassword}
                            onChange={(e) => setConfirmPassword(e.target.value)}
                            required
                          />
                          <button
                            type="button"
                            className="settings-toggle-eye"
                            onClick={() => setShowPasswords(!showPasswords)}
                            aria-label={showPasswords ? "Hide password" : "Show password"}
                            title={showPasswords ? "Hide password" : "Show password"}
                            tabIndex={-1}
                          >
                            {showPasswords ? (
                              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                                <line x1="1" y1="1" x2="23" y2="23" />
                              </svg>
                            ) : (
                              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                                <circle cx="12" cy="12" r="3" />
                              </svg>
                            )}
                          </button>
                        </div>
                        {confirmPassword && newPassword !== confirmPassword && (
                          <div style={{ fontSize: 11, color: "#ef4444", marginTop: 4 }}>
                            ! Passwords do not match.
                          </div>
                        )}
                      </div>

                      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 16 }}>
                        <button
                          type="submit"
                          className="settings-btn-save"
                          disabled={passwordLoading || !currentPassword || newPassword.length < 8 || newPassword !== confirmPassword}
                        >
                          {passwordLoading ? "Updating..." : "Update Password"}
                        </button>
                      </div>
                    </form>
                    )}
                  </div>

                  <div className="settings-card" style={{ borderLeft: "4px solid #f59e0b" }}>
                    <div className="settings-card-title">Active Sessions & Sign Out</div>
                    <div className="settings-card-desc">
                      If you logged in from another device or browser, you can revoke all active sessions immediately.
                    </div>
                    <button
                      type="button"
                      className="settings-btn-danger"
                      onClick={handleLogoutAll}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                        <polyline points="16 17 21 12 16 7" />
                        <line x1="21" y1="12" x2="9" y2="12" />
                      </svg>
                      <span>Sign Out of All Sessions</span>
                    </button>
                  </div>
                </div>
              )}

              {/* TAB 2: PROFILE & ACCOUNT */}
              {settingsTab === "profile" && (
                <div>
                  <div className="settings-card">
                    <div className="settings-card-title">Personal Information</div>
                    <div className="settings-card-desc">
                      Update your preferred display name. This will appear throughout your conversations and document workspace.
                    </div>

                    {profileSuccess && (
                      <div className="settings-msg-success">
                        <span>✓</span> {profileSuccess}
                      </div>
                    )}
                    {profileError && (
                      <div className="settings-msg-error">
                        <span>!</span> {profileError}
                      </div>
                    )}

                    <form onSubmit={handleProfileSave}>
                      <div className="settings-field">
                        <label className="settings-label">Display Name</label>
                        <input
                          type="text"
                          className="settings-input"
                          value={profileName}
                          onChange={(e) => setProfileName(e.target.value)}
                          placeholder="Your display name"
                          maxLength={60}
                          required
                        />
                      </div>

                      <div className="settings-field">
                        <label className="settings-label">Email Address (Registered)</label>
                        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                          <input
                            type="email"
                            className="settings-input"
                            value={user?.email || ""}
                            disabled
                            title="Registered email address is permanently bound to this account."
                          />
                          <span className="settings-verified-badge">
                            Verified
                          </span>
                        </div>
                      </div>

                      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 16 }}>
                        <button
                          type="submit"
                          className="settings-btn-save"
                          disabled={profileLoading || !profileName.trim() || profileName === user?.display_name}
                        >
                          {profileLoading ? "Saving..." : "Save Changes"}
                        </button>
                      </div>
                    </form>
                  </div>

                  <div className="settings-card">
                    <div className="settings-card-title">Workspace Details</div>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12, fontSize: 12.5, color: "var(--text-secondary)" }}>
                      <div><b>Workspace Plan:</b> Local Pro (Unlimited)</div>
                      <div><b>Account ID:</b> <code style={{ fontSize: 11 }}>{user?.id?.slice(0, 8)}...</code></div>
                      <div><b>Member Since:</b> {user?.created_at ? new Date(user.created_at).toLocaleDateString() : "Active"}</div>
                      <div><b>Security Mode:</b> Single-Tenant SQLite Isolation</div>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB: APPEARANCE & THEME */}
              {settingsTab === "appearance" && (
                <div>
                  <div className="settings-card">
                    <div className="settings-card-title">Theme Preference</div>
                    <div className="settings-card-desc">
                      Select your preferred interface appearance. Switch between warm paper Light Mode and midnight Dark Mode anytime.
                    </div>

                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 14 }}>
                      <button
                        type="button"
                        onClick={() => toggleTheme("light")}
                        className={"theme-option-card " + (theme === "light" ? "theme-option-card-active" : "")}
                      >
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%" }}>
                          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--gold-accent)" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                            <circle cx="12" cy="12" r="5" />
                            <line x1="12" y1="1" x2="12" y2="3" />
                            <line x1="12" y1="21" x2="12" y2="23" />
                            <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
                            <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
                            <line x1="1" y1="12" x2="3" y2="12" />
                            <line x1="21" y1="12" x2="23" y2="12" />
                            <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
                            <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
                          </svg>
                          {theme === "light" && (
                            <span style={{ fontSize: 11, fontWeight: 600, color: "#0c2340", background: "#e2e8f0", padding: "2px 8px", borderRadius: 6 }}>Active</span>
                          )}
                        </div>
                        <div>
                          <strong style={{ fontSize: 14, display: "block", color: "var(--navy-dark)" }}>Light Mode</strong>
                          <p style={{ fontSize: 12, color: "var(--text-muted)", margin: "4px 0 0", lineHeight: 1.4 }}>
                            Warm cream paper palette with navy typography and crisp contrast.
                          </p>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => toggleTheme("dark")}
                        className={"theme-option-card " + (theme === "dark" ? "theme-option-card-active" : "")}
                      >
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%" }}>
                          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--navy-dark)" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                          </svg>
                          {theme === "dark" && (
                            <span style={{ fontSize: 11, fontWeight: 600, color: "#93c5fd", background: "#1e3a5f", padding: "2px 8px", borderRadius: 6 }}>Active</span>
                          )}
                        </div>
                        <div>
                          <strong style={{ fontSize: 14, display: "block", color: "var(--navy-dark)" }}>Dark Mode</strong>
                          <p style={{ fontSize: 12, color: "var(--text-muted)", margin: "4px 0 0", lineHeight: 1.4 }}>
                            Deep obsidian slate palette designed for low-glare night sessions and focus.
                          </p>
                        </div>
                      </button>
                    </div>
                  </div>

                  <div className="settings-card">
                    <div className="settings-card-title">Quick Toggle Tip</div>
                    <p style={{ fontSize: 12.5, color: "var(--text-secondary)", margin: 0, lineHeight: 1.6 }}>
                      You can also quickly toggle Dark Mode anytime using the Sun/Moon button located at the top-right navbar next to the notification bell.
                    </p>
                  </div>
                </div>
              )}

              {/* TAB 3: AI RETRIEVAL (RAG) */}
              {settingsTab === "rag" && (
                <div>
                  <div className="settings-card">
                    <div className="settings-card-title">Search & Retrieval Tuning</div>
                    <div className="settings-card-desc">
                      Customize document search sensitivity and the number of passages retrieved per query. Changes apply immediately.
                    </div>

                    <div className="settings-field">
                      <label className="settings-label">
                        Search Passages Retrieved (Top-K): <b>{topK} passages</b>
                      </label>
                      <select
                        className="settings-select"
                        value={topK}
                        onChange={(e) => handleTopKChange(parseInt(e.target.value, 10))}
                      >
                        <option value={2}>2 passages (Fastest, concise answers)</option>
                        <option value={3}>3 passages (Default - Fast & focused)</option>
                        <option value={4}>4 passages (Balanced - Comprehensive)</option>
                        <option value={6}>6 passages (Deep multi-page search)</option>
                        <option value={8}>8 passages (Maximum context window)</option>
                      </select>
                      <small style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4 }}>
                        Higher passage counts provide broader cross-page context for comprehensive answers.
                      </small>
                    </div>

                    <div className="settings-field" style={{ marginTop: 14 }}>
                      <label className="settings-label">
                        Minimum Relevance Score: <b>{minScore}</b>
                      </label>
                      <select
                        className="settings-select"
                        value={minScore}
                        onChange={(e) => handleMinScoreChange(parseFloat(e.target.value))}
                      >
                        <option value={0.15}>0.15 (Default - Broad semantic + keyword match)</option>
                        <option value={0.25}>0.25 (Lenient - retrieves broader context)</option>
                        <option value={0.35}>0.35 (Balanced - Recommended strictness)</option>
                        <option value={0.50}>0.50 (Strict - only high similarity matches)</option>
                      </select>
                    </div>
                  </div>

                  <div className="settings-card">
                    <div className="settings-card-title">AI Infrastructure</div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 12.5, color: "var(--text-secondary)" }}>
                      <div style={{ display: "flex", justifyContent: "space-between" }}>
                        <span>LLM Inference:</span>
                        <b style={{ color: "var(--navy-dark)" }}>
                          {cloudProvider ? `${cloudProvider.toUpperCase()} Cloud` : "Ollama"} ({ollama ? "Online" : "Checking..."})
                        </b>
                      </div>
                      <div style={{ display: "flex", justifyContent: "space-between" }}>
                        <span>LLM Model:</span>
                        <b>{activeModel}</b>
                      </div>
                      <div style={{ display: "flex", justifyContent: "space-between" }}>
                        <span>Embedding Model:</span>
                        <b>{embeddingModel}</b>
                      </div>
                      <div style={{ display: "flex", justifyContent: "space-between" }}>
                        <span>Data Transit:</span>
                        <span style={{ color: "#059669", fontWeight: 700 }}>
                          {cloudProvider ? "● Encrypted HTTPS + Private Workspace" : "● 100% Localhost Only"}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 4: DATA & PRIVACY */}
              {settingsTab === "data" && (
                <div>
                  <div className="settings-card">
                    <div className="settings-card-title">Clear Workspace Data</div>
                    <div className="settings-card-desc">
                      Permanently reset your conversation history or uploaded documents.
                    </div>

                    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                      <div className="settings-action-row">
                        <div>
                          <b style={{ fontSize: 13, color: "var(--navy-dark)" }}>Clear Chat History</b>
                          <p style={{ margin: "2px 0 0", fontSize: 11.5, color: "var(--text-muted)" }}>
                            Delete all conversations ({conversations.length}). Uploaded documents will be kept safe.
                          </p>
                        </div>
                        <button
                          type="button"
                          className="settings-btn-danger"
                          onClick={handleClearAllConversations}
                          disabled={!conversations.length}
                        >
                          Clear Chats
                        </button>
                      </div>

                      <div className="settings-action-row">
                        <div>
                          <b style={{ fontSize: 13, color: "var(--navy-dark)" }}>Clear Document Library</b>
                          <p style={{ margin: "2px 0 0", fontSize: 11.5, color: "var(--text-muted)" }}>
                            Permanently remove all indexed files ({docs.length}) and their vector embeddings from the database.
                          </p>
                        </div>
                        <button
                          type="button"
                          className="settings-btn-danger"
                          onClick={handleClearAllDocuments}
                          disabled={!docs.length}
                        >
                          Clear Library
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="settings-card settings-card-guarantee">
                    <div className="settings-card-title settings-card-guarantee-title">Privacy & Confidentiality Guarantee</div>
                    <p className="settings-card-guarantee-desc">
                      {cloudProvider
                        ? "Your documents, text chunks, and conversations are strictly isolated to your authenticated account. Only the retrieved query context is sent to your configured inference provider, and data is never shared across users."
                        : "Your documents, embeddings, and chat queries are processed inside your local environment and strictly isolated to your authenticated account."}
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
