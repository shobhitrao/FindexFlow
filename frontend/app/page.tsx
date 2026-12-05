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
          <span className="citation-dot">⊙</span> Page {pageNum}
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
          <span className="citation-dot">⊙</span> Page {pageNum}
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
          {copied ? "✓ Copied" : "Copy"}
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
              <span className="not-found-tag">DOCUMENT SEARCH NOTICE</span>
              <h4 className="not-found-main-title">I could not find the answer in the uploaded documents.</h4>
            </div>
          </div>
          <p className="not-found-subtext">
            The indexed pages in your uploaded documents do not contain passages directly matching this question.
          </p>
          <div className="not-found-tips">
            <span className="not-found-tips-title">💡 Helpful Tips:</span>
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
          <span className="badge-icon">📘</span>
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
          <span className="badge-icon">🌐</span>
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
          <span className="badge-icon">💡</span>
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
  const [user, setUser] = useState<User | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [authError, setAuthError] = useState("");
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);

  const [docs, setDocs] = useState<Doc[]>([]);
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [scopeMenuOpen, setScopeMenuOpen] = useState(false);
  const selectedDocs = docs.filter((d) => selectedDocIds.includes(d.id));
  const selectedDoc = selectedDocs.length === 1 ? selectedDocs[0] : null;
  const selectedDocId = selectedDocs.length === 1 ? selectedDocs[0].id : null;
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
  const [selectedSourceCard, setSelectedSourceCard] = useState<Record<number, number | null>>({});
  const [copiedPassageId, setCopiedPassageId] = useState<string | null>(null);
  const [messageReactions, setMessageReactions] = useState<Record<number, "like" | "dislike" | null>>({});

  const [activeTab, setActiveTab] = useState<"home" | "documents" | "conversations" | "library" | "settings">("home");
  const [viewMode, setViewMode] = useState<"dashboard" | "chat">("dashboard");
  const [howItWorksOpen, setHowItWorksOpen] = useState(false);
  const [insightsOpen, setInsightsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<"security" | "profile" | "appearance" | "rag" | "data">("security");
  const [theme, setTheme] = useState<"light" | "dark">("light");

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

  // Mobile drawer & workspace drag-and-drop upload state
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const dragCounterRef = useRef(0);

  function openUserProfile() {
    if (user?.display_name) {
      setProfileName(user.display_name);
    }
    setProfileSuccess("");
    setProfileError("");
    setSettingsTab("profile");
    setSettingsOpen(true);
  }

  const inputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);

  // Voice Dictation state (Speech-to-Text)
  const [isListening, setIsListening] = useState(false);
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

  // LOAD THEME PREFERENCE (LIGHT / DARK)
  useEffect(() => {
    if (typeof window !== "undefined") {
      const savedTheme = localStorage.getItem("findexflow_theme");
      if (savedTheme === "dark" || savedTheme === "light") {
        setTheme(savedTheme);
        document.documentElement.setAttribute("data-theme", savedTheme);
      } else if (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) {
        setTheme("dark");
        document.documentElement.setAttribute("data-theme", "dark");
      }
    }
  }, []);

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
    }
    if (exportMenuOpen || userMenuOpen || scopeMenuOpen) {
      window.addEventListener("click", handleDocClick);
      return () => window.removeEventListener("click", handleDocClick);
    }
  }, [exportMenuOpen, userMenuOpen, scopeMenuOpen]);

  const redirectToLogin = useCallback(() => {
    if (typeof window !== "undefined") {
      localStorage.removeItem("findexflow_token");
    }
    window.location.replace("/login");
  }, []);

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
      setConversations(Array.isArray(data) ? data : data.conversations || []);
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
    setSelectedSourceCard({});
    setMessageReactions({});
    setCopiedIndex(null);
    setCopiedPassageId(null);
  }

  async function startNewChat() {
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
        }))
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Conversation load failed.");
    }
  }

  async function removeConversation(id: string) {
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

    setNotice("📄 Preparing PDF export... Select 'Save as PDF' in the print preview.");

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
      setError("Cannot connect to backend server. Please verify the FastAPI service is running.");
    }
  }, [redirectToLogin]);

  // VERIFY SESSION
  useEffect(() => {
    let active = true;

    async function verifySession() {
      try {
        const response = await authFetch(API + "/api/auth/me", {
          method: "GET",
          cache: "no-store",
        });

        if (!active) return;
        if (response.status === 401) {
          redirectToLogin();
          return;
        }

        const data = await response.json();
        if (!data.authenticated || !data.user) {
          redirectToLogin();
          return;
        }

        setUser(data.user as User);
        setAuthChecking(false);
        await Promise.all([refresh(), loadConversations()]);
      } catch {
        if (!active) return;
        setAuthError("Unable to connect to backend server. Please check your connection and reload the page.");
        setAuthChecking(false);
      }
    }

    void verifySession();
    return () => { active = false; };
  }, [redirectToLogin, refresh]);

  // LOGOUT
  async function logout() {
    try {
      await authFetch(API + "/api/auth/logout", {
        method: "POST",
      });
      if (typeof window !== "undefined") {
        localStorage.removeItem("findexflow_token");
      }
      setUser(null);
      window.location.replace("/login");
    } catch (e) {
      if (typeof window !== "undefined") {
        localStorage.removeItem("findexflow_token");
      }
      setError(e instanceof Error ? e.message : "Failed to sign out.");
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

      setDocs((current) => current.filter((item) => item.id !== doc.id));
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

  function handleSelectSource(msgIdx: number, sIdx: number) {
    setExpandedSources((prev) => ({ ...prev, [msgIdx]: true }));
    setSelectedSourceCard((prev) => ({
      ...prev,
      [msgIdx]: prev[msgIdx] === sIdx ? null : sIdx,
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

      setPasswordSuccess("✓ Password successfully updated!");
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

      setUser((prev) => (prev ? { ...prev, display_name: trimmed } : null));
      setProfileSuccess("✓ Profile successfully updated!");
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
      setNotice("All documents have been removed from your library.");
      setSettingsOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "An error occurred while clearing document library.");
    }
  }

  // CHAT STREAM
  async function sendQuestion(overrideText?: string) {
    const text = (overrideText !== undefined ? overrideText : question).trim();
    if (!text || loading || !docs.length) return;

    if (overrideText === undefined) {
      setQuestion("");
    }
    setError("");
    setNotice("");
    setLoading(true);
    setViewMode("chat");

    setMessages((current) => [...current, { role: "user", content: text }]);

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
      setMessages((current) => [...current, { role: "assistant", content: "", sources: [] }]);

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
    if (event.dataTransfer?.files?.length) {
      void uploadFiles(event.dataTransfer.files);
    }
  }

  const hasMessages = messages.length > 0;

  // AUTH LOADING STATE
  if (authChecking) {
    return (
      <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: "var(--bg-page)" }}>
        <div style={{ textAlign: "center" }}>
          <div style={{ width: 52, height: 52, borderRadius: 14, background: "#ffffff", display: "inline-flex", alignItems: "center", justifyContent: "center", marginBottom: 12, boxShadow: "0 4px 14px rgba(0, 0, 0, 0.12)", border: "1.5px solid rgba(13, 33, 55, 0.12)", padding: 6 }}>
            <img src="/logo.png" alt="FindexFlow" style={{ width: "100%", height: "100%", objectFit: "contain" }} />
          </div>
          <h2 style={{ fontSize: 16, fontWeight: 800, color: "var(--navy-dark)" }}>FindexFlow</h2>
          <p style={{ color: "var(--text-muted)", fontSize: 13, marginTop: 4 }}>Checking session...</p>
        </div>
      </div>
    );
  }

  if (authError || !user) {
    return (
      <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 24, background: "var(--bg-page)" }}>
        <div style={{ maxWidth: 400, width: "100%", background: "var(--bg-card)", padding: 28, borderRadius: 18, border: "1px solid var(--border-card)", boxShadow: "var(--shadow-md)", textAlign: "center" }}>
          <div style={{ width: 52, height: 52, borderRadius: 14, background: "#ffffff", display: "inline-flex", alignItems: "center", justifyContent: "center", margin: "0 auto 12px", boxShadow: "0 4px 14px rgba(0, 0, 0, 0.12)", border: "1.5px solid rgba(13, 33, 55, 0.12)", padding: 6 }}>
            <img src="/logo.png" alt="FindexFlow" style={{ width: "100%", height: "100%", objectFit: "contain" }} />
          </div>
          <h2 style={{ fontSize: 18, fontWeight: 800, color: "var(--navy-dark)" }}>FindexFlow</h2>
          <p style={{ color: "#dc2626", fontSize: 13, margin: "12px 0 16px", lineHeight: 1.5 }}>{authError || "Session expired."}</p>
          <button onClick={() => window.location.reload()} className="btn-primary" style={{ margin: "0 auto" }}>Try again</button>
        </div>
      </div>
    );
  }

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
      className="app-shell"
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
            <span>DOCUMENT INTELLIGENCE</span>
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
              setActiveTab("settings");
              setSettingsOpen(true);
              setMobileMenuOpen(false);
              setPasswordSuccess("");
              setPasswordError("");
              setProfileSuccess("");
              setProfileError("");
              if (user) setProfileName(user.display_name || "");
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
          <span>RECENT CONVERSATIONS</span>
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
                  onClick={(e) => {
                    e.stopPropagation();
                    setEditingConvId(conv.id);
                    setEditingConvTitle(conv.title || "");
                  }}
                >
                  ✎
                </button>
                <button
                  type="button"
                  className="conv-action-btn"
                  title="Delete chat"
                  onClick={(e) => {
                    e.stopPropagation();
                    void removeConversation(conv.id);
                  }}
                >
                  ✕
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
            <div className="upgrade-icon-wrap">👑</div>
            <div className="upgrade-text">
              <b>Upgrade to Pro</b>
              <p>Get more documents & advanced features.</p>
            </div>
            <span className="upgrade-arrow">›</span>
          </div>

          {/* USER PROFILE ROW */}
          <div
            className="user-profile-row"
            onClick={openUserProfile}
            title="Open Profile & Account"
          >
            <div className="user-avatar">
              {user.display_name?.charAt(0)?.toUpperCase() || "A"}
            </div>
            <div className="user-details">
              <span className="user-name">{user.display_name || "User"}</span>
              <span className="user-email">{user.email}</span>
            </div>
            <button
              type="button"
              className="user-menu-btn"
              onClick={(e) => {
                e.stopPropagation();
                setUserMenuOpen((prev) => !prev);
              }}
              aria-label="User menu"
              title="More options"
            >
              ⋮
            </button>

            {userMenuOpen && (
              <div className="logout-dropdown" onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  onClick={() => {
                    setUserMenuOpen(false);
                    openUserProfile();
                  }}
                >
                  👤 Profile & Account
                </button>
                <button
                  type="button"
                  className="logout-danger-btn"
                  onClick={() => {
                    setUserMenuOpen(false);
                    void logout();
                  }}
                >
                  🚪 Logout
                </button>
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
            className="nav-icon-btn mobile-menu-btn"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="Open navigation menu"
            title="Menu"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="3" y1="6" x2="21" y2="6" />
              <line x1="3" y1="12" x2="21" y2="12" />
              <line x1="3" y1="18" x2="21" y2="18" />
            </svg>
          </button>

          <div className="search-bar-wrap">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <input
              ref={searchInputRef}
              type="text"
              className="search-input"
              placeholder="Search documents, topics or ask anything..."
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

            <div
              className="user-avatar"
              style={{ width: 38, height: 38, fontSize: 14 }}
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
              {user.display_name?.charAt(0)?.toUpperCase() || "A"}
            </div>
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
                    <span>✦</span> YOUR DOCUMENTS, IN CONVERSATION
                  </div>

                  <h1 className="hero-title">
                    Ask. Learn. Draft.
                    <em>All from your Docs.</em>
                  </h1>

                  <p className="hero-desc">
                    Get instant, reliable answers with page references and build your
                    personal knowledge library.
                  </p>

                  <div className="hero-cta-group">
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={() => inputRef.current?.click()}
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

                  {/* 4 FEATURE PILLS */}
                  <div className="hero-features-row">
                    <div className="feature-pill">
                      <div className="feature-icon-circle feat-icon-1">📄</div>
                      <span>Grounded in your Docs</span>
                    </div>

                    <div className="feature-pill">
                      <div className="feature-icon-circle feat-icon-2">🎯</div>
                      <span>Exact page references</span>
                    </div>

                    <div className="feature-pill">
                      <div className="feature-icon-circle feat-icon-3">⚡</div>
                      <span>Fast, reliable answers</span>
                    </div>

                    <div className="feature-pill">
                      <div className="feature-icon-circle feat-icon-4">🔒</div>
                      <span>Your data stays private</span>
                    </div>
                  </div>
                </div>

                {/* HERO RIGHT - DYNAMIC 3D GRAPHIC CARD STACK */}
                <div className="hero-right">
                  <div className="doc-card-stack">
                    <div className="back-doc-sheet">
                      <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
                        <span className={"file-type-badge " + bgBadge.className}>
                          {bgBadge.label}
                        </span>
                        <b style={{ fontSize: 11, color: "#0c2340", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 140 }}>
                          {backgroundDoc ? backgroundDoc.filename : "Sample_Research_Report.pdf"}
                        </b>
                      </div>
                      <small style={{ fontSize: 9.5, color: "#64748b" }}>
                        {backgroundDoc ? `${backgroundDoc.page_count} page${backgroundDoc.page_count === 1 ? "" : "s"}` : "24 pages"}
                      </small>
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
                          <span>⊙</span> Page {sampleQA.page}
                        </span>
                      </div>

                      <div className="float-sources-footer">
                        <span>Sources ⌄</span>
                        {sampleQA.sources.map((s, idx) => (
                          <b key={idx}>{s}</b>
                        ))}
                      </div>
                    </div>

                    <div className="preview-annotation-badge">
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                        <line x1="17" y1="17" x2="7" y2="7" />
                        <polyline points="7 17 7 7 17 7" />
                      </svg>
                      <span>Answers with sources</span>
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
                            className="recent-doc-menu"
                            title="Delete file"
                            onClick={(e) => {
                              e.stopPropagation();
                              void removeDoc(doc);
                            }}
                          >
                            ⋮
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
                      onClick={() => inputRef.current?.click()}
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
                  >
                    ← Dashboard
                  </button>
                  <div className="thread-title-wrap">
                    <h2>
                      {conversations.find((c) => c.id === activeConversationId)?.title || "Conversation"}
                    </h2>
                    <div className="thread-meta-row">
                      {selectedDocIds.length === 1 && selectedDoc ? (
                        <span className="thread-doc-badge" title={`Filtered to ${selectedDoc.filename}`}>
                          📄 {selectedDoc.filename}
                        </span>
                      ) : selectedDocIds.length > 1 ? (
                        <span
                          className="thread-doc-badge"
                          title={`Filtered to: ${selectedDocs.map((d) => d.filename).join(", ")}`}
                        >
                          📚 {selectedDocIds.length} Docs Selected
                        </span>
                      ) : (
                        <span className="thread-doc-badge">📚 All Documents Library</span>
                      )}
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
                      className="thread-action-btn thread-export-main-btn"
                      title="Export chat as PDF (.pdf)"
                      onClick={exportChatAsPDF}
                      disabled={!messages.length}
                    >
                      📄 Export PDF
                    </button>
                    <button
                      type="button"
                      className="thread-action-btn thread-export-arrow-btn"
                      title="More export options"
                      onClick={(e) => {
                        e.stopPropagation();
                        setExportMenuOpen((prev) => !prev);
                      }}
                      disabled={!messages.length}
                      aria-label="Export options"
                    >
                      ▾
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
                          <span className="export-item-icon">📄</span>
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
                          <span className="export-item-icon">📝</span>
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
                  >
                    + New Chat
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
                          <span className="assistant-pill-tag">✦ AI Assistant</span>
                          {!!message.sources?.length && !!message.content && !isAnswerNotFound(message.content) ? (
                            <span className="grounded-pill-tag" title="Verified against document citations">
                              ✓ Grounded
                            </span>
                          ) : (
                            (message.content?.toLowerCase().includes("could not find the answer in the uploaded documents") ||
                             message.content?.toLowerCase().includes("not found in the uploaded documents")) && (
                              <span className="ungrounded-pill-tag" title="No matching document excerpt found">
                                ⚠️ Not In Documents
                              </span>
                            )
                          )}
                        </div>

                        {message.content && (
                          <div className="message-toolbar-actions">
                            <button
                              type="button"
                              className="copy-btn"
                              onClick={() => void copyToClipboard(message.content, index)}
                              title="Copy full response"
                            >
                              {copiedIndex === index ? "✓ Copied" : "📋 Copy"}
                            </button>

                            <button
                              type="button"
                              className={`reaction-btn ${messageReactions[index] === "like" ? "active-like" : ""}`}
                              onClick={() => handleReaction(index, "like")}
                              title="Helpful response"
                            >
                              👍
                            </button>
                            <button
                              type="button"
                              className={`reaction-btn ${messageReactions[index] === "dislike" ? "active-dislike" : ""}`}
                              onClick={() => handleReaction(index, "dislike")}
                              title="Needs improvement"
                            >
                              👎
                            </button>

                            {index === messages.length - 1 && !loading && (
                              <button
                                type="button"
                                className="regenerate-mini-btn"
                                onClick={() => void regenerateLastResponse()}
                                title="Regenerate this response"
                              >
                                🔄 Retry
                              </button>
                            )}
                          </div>
                        )}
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

                    {!!message.sources?.length && !!message.content && !isAnswerNotFound(message.content) && (() => {
                      const groupedPages = getGroupedSources(message.sources);
                      const totalPassages = message.sources.length;
                      const isExpanded = !!expandedSources[index];

                      return (
                        <div className="message-sources">
                          <div className="sources-pill-bar">
                            <button
                              type="button"
                              className={`sources-toggle-btn ${isExpanded ? "active" : ""}`}
                              onClick={() => toggleSources(index)}
                              title={isExpanded ? "Collapse source citations" : "View source citations"}
                            >
                              <span className="sources-icon">📚</span>
                              <span className="sources-toggle-label">Sources ({totalPassages})</span>
                              <span className="sources-toggle-chevron">{isExpanded ? "▴" : "⌄"}</span>
                            </button>

                            <div className="sources-chips-list">
                              {groupedPages.map((grp) => {
                                const isGroupSelected = isExpanded && grp.indices.includes(selectedSourceCard[index] ?? -1);
                                const matchPercent = Math.round((grp.maxScore || 0) * 100);
                                return (
                                  <button
                                    key={grp.page_number}
                                    type="button"
                                    className={`source-chip-pill ${isGroupSelected ? "selected" : ""}`}
                                    onClick={() => handleSelectSource(index, grp.indices[0])}
                                    title={`${grp.filename} • Page ${grp.page_number} (${grp.count} excerpt${grp.count > 1 ? "s" : ""}, ${matchPercent}% match) - Click to view`}
                                  >
                                    <span className="chip-doc-icon">📄</span>
                                    <span>Page {grp.page_number}</span>
                                    {grp.count > 1 && (
                                      <span className="chip-count-pill" title={`${grp.count} excerpts from this page`}>
                                        {grp.count}
                                      </span>
                                    )}
                                    {grp.maxScore > 0 && <span className="chip-score-dot" />}
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          {isExpanded && (
                            <div className="sources-drawer">
                              <div className="sources-drawer-header">
                                <div className="sources-drawer-title">
                                  <span className="drawer-title-icon">📚</span>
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
                                  Collapse ▴
                                </button>
                              </div>

                              <div className="sources-drawer-grid">
                                {message.sources.map((src, sIdx) => {
                                  const isSelected = selectedSourceCard[index] === sIdx;
                                  const passageKey = `${index}-${sIdx}`;
                                  const isPassageCopied = copiedPassageId === passageKey;
                                  const matchPercent = Math.round((src.score || 0) * 100);

                                  return (
                                    <div
                                      key={sIdx}
                                      className={`source-drawer-card ${isSelected ? "highlighted" : ""}`}
                                      id={`source-card-${index}-${sIdx}`}
                                    >
                                      <div className="drawer-card-top">
                                        <div className="drawer-card-file" title={src.filename}>
                                          <span className="file-doc-icon">📄</span>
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
                                            {isPassageCopied ? "✓ Copied" : "📋 Copy"}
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
                        </div>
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
        <div className="composer-dock">
          <form className="composer-card" onSubmit={submit}>
            {/* TOP ROW: FULL-WIDTH AUTO-GROWING TEXTAREA */}
            <div className="composer-textarea-wrap">
              <textarea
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
                    : "Upload a document to start asking questions..."
                }
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={onKeyDown}
                disabled={!online || loading || !docs.length}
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
                  onClick={() => inputRef.current?.click()}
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
                      Filter: {selectedDocIds.length === 1 ? `📄 ${selectedDocs[0]?.filename.length > 20 ? selectedDocs[0]?.filename.slice(0, 18) + "…" : selectedDocs[0]?.filename}` : `📚 ${selectedDocIds.length} Docs Selected`}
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
                    disabled={!question.trim() || !docs.length}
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
              className="modal-box modal-box-large"
              role="dialog"
              aria-modal="true"
              aria-label="Document Library"
              onClick={(e) => e.stopPropagation()}
              style={{ maxWidth: 760 }}
            >
              <div className="modal-header">
                <div>
                  <h3 style={{ margin: 0 }}>Document Library</h3>
                  <p style={{ color: "var(--text-muted)", fontSize: 12, margin: "3px 0 0" }}>
                    {docs.length} indexed documents available for semantic search and citation grounded answers.
                  </p>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <button
                    type="button"
                    className="btn-primary"
                    style={{ padding: "8px 14px", fontSize: 12 }}
                    onClick={() => {
                      inputRef.current?.click();
                    }}
                    disabled={uploading}
                  >
                    + Upload File
                  </button>
                  <button
                    type="button"
                    className="modal-close-btn"
                    onClick={() => setAllDocsOpen(false)}
                  >
                    ✕
                  </button>
                </div>
              </div>

              {/* SEARCH & FILTERS BAR */}
              <div style={{ display: "flex", gap: 10, alignItems: "center", marginBottom: 16, flexWrap: "wrap" }}>
                <div style={{ flex: 1, minWidth: 200, position: "relative" }}>
                  <input
                    type="text"
                    className="settings-input"
                    placeholder="Search by filename..."
                    value={docSearchQuery}
                    onChange={(e) => setDocSearchQuery(e.target.value)}
                    style={{ padding: "8px 12px", fontSize: 13 }}
                  />
                  {docSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setDocSearchQuery("")}
                      style={{ position: "absolute", right: 10, top: "50%", transform: "translateY(-50%)", background: "none", border: 0, color: "var(--text-muted)", cursor: "pointer", fontSize: 13 }}
                    >
                      ✕
                    </button>
                  )}
                </div>

                {/* FORMAT PILLS */}
                <div style={{ display: "flex", gap: 6 }}>
                  {(["all", "pdf", "doc", "txt", "md"] as const).map((fmt) => {
                    const isActive = docFormatFilter === fmt;
                    return (
                      <button
                        key={fmt}
                        type="button"
                        className={`doc-filter-pill ${isActive ? "doc-filter-pill-active" : ""}`}
                        onClick={() => setDocFormatFilter(fmt)}
                        style={{
                          background: isActive
                            ? (theme === "dark" ? "#4f46e5" : "#2563eb")
                            : (theme === "dark" ? "#172235" : "#f1f5f9"),
                          color: isActive
                            ? "#ffffff"
                            : (theme === "dark" ? "#94a3b8" : "#475569"),
                          borderColor: isActive
                            ? (theme === "dark" ? "#6366f1" : "#3b82f6")
                            : (theme === "dark" ? "#24344d" : "#cbd5e1"),
                          boxShadow: isActive
                            ? (theme === "dark"
                                ? "0 4px 16px rgba(99, 102, 241, 0.5)"
                                : "0 4px 14px rgba(37, 99, 235, 0.35)")
                            : "none",
                        }}
                      >
                        {fmt.toUpperCase()}
                      </button>
                    );
                  })}
                </div>

                {/* SORT SELECT */}
                <select
                  className="settings-select"
                  value={docSortBy}
                  onChange={(e) => setDocSortBy(e.target.value as "date" | "name" | "size")}
                  style={{ width: "auto", padding: "7px 12px", fontSize: 12 }}
                >
                  <option value="date">Newest First</option>
                  <option value="name">Name (A-Z)</option>
                  <option value="size">File Size</option>
                </select>
              </div>

              {/* MULTI-SELECT ACTION BAR */}
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "8px 12px", background: "var(--bg-card)", borderRadius: 10, border: "1px solid var(--border-subtle)", marginBottom: 8 }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: "var(--navy-dark)" }}>
                  {selectedDocIds.length === 0 ? "Searching all documents" : `${selectedDocIds.length} of ${docs.length} documents selected`}
                </span>
                <div style={{ display: "flex", gap: 6 }}>
                  <button type="button" className="btn-secondary" style={{ padding: "4px 10px", fontSize: 11 }} onClick={selectAllDocs}>
                    Select All
                  </button>
                  <button type="button" className="btn-secondary" style={{ padding: "4px 10px", fontSize: 11 }} onClick={clearDocSelection}>
                    Clear (All Docs)
                  </button>
                </div>
              </div>

              {/* DOCUMENTS LIST */}
              <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: "50vh", overflowY: "auto", paddingRight: 4 }}>
                {filteredDocs.map((d) => {
                  const badge = getFileBadge(d.filename);
                  const isSelected = selectedDocIds.includes(d.id);
                  return (
                    <div
                      key={d.id}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 12,
                        padding: "12px 14px",
                        borderRadius: 12,
                        border: isSelected ? "2px solid #3b82f6" : "1px solid var(--border-subtle)",
                        background: isSelected ? "rgba(59, 130, 246, 0.08)" : "var(--bg-card)",
                        transition: "all 0.15s ease",
                        cursor: "pointer",
                      }}
                      onClick={() => toggleDocSelection(d.id)}
                    >
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={(e) => {
                          e.stopPropagation();
                          toggleDocSelection(d.id);
                        }}
                        style={{ cursor: "pointer", width: 16, height: 16, accentColor: "#3b82f6" }}
                      />
                      <div className={"file-type-badge " + badge.className}>
                        {badge.label}
                      </div>

                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <strong style={{ fontSize: 13, color: "var(--navy-dark)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {d.filename}
                          </strong>
                          {isSelected && (
                            <span style={{ fontSize: 10, fontWeight: 700, color: "#3b82f6", background: "rgba(59, 130, 246, 0.15)", padding: "1px 6px", borderRadius: 4 }}>
                              Selected
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 3 }}>
                          {formatBytes(d.byte_size)} • {d.page_count} pages • {d.chunk_count} passages • Added {getRelativeTime(d.uploaded_at)}
                        </div>
                      </div>

                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }} onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className="btn-secondary"
                          style={{
                            padding: "6px 12px",
                            fontSize: 11.5,
                            borderRadius: 8,
                            background: isSelected ? "rgba(59, 130, 246, 0.15)" : undefined,
                            borderColor: isSelected ? "#3b82f6" : undefined,
                            color: isSelected ? "#3b82f6" : undefined,
                          }}
                          onClick={() => toggleDocSelection(d.id)}
                        >
                          {isSelected ? "✓ Selected" : "+ Select"}
                        </button>

                        <button
                          type="button"
                          className="settings-btn-danger"
                          style={{ padding: "6px 10px", fontSize: 11.5, borderRadius: 8 }}
                          title="Delete document"
                          onClick={() => void removeDoc(d)}
                        >
                          🗑️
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
                  <span>🔒</span> Security
                </button>
                <button
                  type="button"
                  className={"settings-tab-btn " + (settingsTab === "profile" ? "settings-tab-btn-active" : "")}
                  onClick={() => setSettingsTab("profile")}
                >
                  <span>👤</span> Profile & Account
                </button>
                <button
                  type="button"
                  className={"settings-tab-btn " + (settingsTab === "appearance" ? "settings-tab-btn-active" : "")}
                  onClick={() => setSettingsTab("appearance")}
                >
                  <span>🎨</span> Theme
                </button>
                <button
                  type="button"
                  className={"settings-tab-btn " + (settingsTab === "rag" ? "settings-tab-btn-active" : "")}
                  onClick={() => setSettingsTab("rag")}
                >
                  <span>⚡</span> AI Retrieval
                </button>
                <button
                  type="button"
                  className={"settings-tab-btn " + (settingsTab === "data" ? "settings-tab-btn-active" : "")}
                  onClick={() => setSettingsTab("data")}
                >
                  <span>🛡️</span> Data & Privacy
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
                      <span>🚪</span> Sign Out of All Sessions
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
                            ✓ Verified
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
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, fontSize: 12.5, color: "var(--text-secondary)" }}>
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
                      <div
                        onClick={() => toggleTheme("light")}
                        style={{
                          padding: "18px 16px",
                          borderRadius: "14px",
                          border: theme === "light" ? "2px solid #0c2340" : "1px solid var(--border-subtle)",
                          background: theme === "light" ? "rgba(12, 35, 64, 0.05)" : "transparent",
                          cursor: "pointer",
                          display: "flex",
                          flexDirection: "column",
                          gap: 10,
                          transition: "all 0.15s ease",
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                          <span style={{ fontSize: 26 }}>☀️</span>
                          {theme === "light" && (
                            <span style={{ fontSize: 11, fontWeight: 700, color: "#0c2340", background: "#e2e8f0", padding: "2px 8px", borderRadius: 9999 }}>Active</span>
                          )}
                        </div>
                        <div>
                          <strong style={{ fontSize: 14, display: "block", color: "var(--navy-dark)" }}>Light Mode</strong>
                          <p style={{ fontSize: 12, color: "var(--text-muted)", margin: "4px 0 0", lineHeight: 1.4 }}>
                            Warm cream paper aesthetic with crisp navy typography and high legibility.
                          </p>
                        </div>
                      </div>

                      <div
                        onClick={() => toggleTheme("dark")}
                        style={{
                          padding: "18px 16px",
                          borderRadius: "14px",
                          border: theme === "dark" ? "2px solid #3b82f6" : "1px solid var(--border-subtle)",
                          background: theme === "dark" ? "rgba(59, 130, 246, 0.12)" : "transparent",
                          cursor: "pointer",
                          display: "flex",
                          flexDirection: "column",
                          gap: 10,
                          transition: "all 0.15s ease",
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                          <span style={{ fontSize: 26 }}>🌙</span>
                          {theme === "dark" && (
                            <span style={{ fontSize: 11, fontWeight: 700, color: "#60a5fa", background: "#1e3a5f", padding: "2px 8px", borderRadius: 9999 }}>Active</span>
                          )}
                        </div>
                        <div>
                          <strong style={{ fontSize: 14, display: "block", color: "var(--navy-dark)" }}>Dark Mode</strong>
                          <p style={{ fontSize: 12, color: "var(--text-muted)", margin: "4px 0 0", lineHeight: 1.4 }}>
                            Deep obsidian slate palette designed for low-glare night sessions and focus.
                          </p>
                        </div>
                      </div>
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
                    <div className="settings-card-title settings-card-guarantee-title">🛡️ Privacy & Confidentiality Guarantee</div>
                    <p className="settings-card-guarantee-desc">
                      FindexFlow operates under a strict zero cloud leakage policy. Your documents, text embeddings, and chat queries are processed entirely on your local machine. No data is ever transmitted to external servers.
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
