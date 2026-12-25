/**
 * FindexFlow - Guest Preview Sample Data Provider
 * Fetches read-only synthetic workspace data from GET /api/preview
 * with an instant local fallback so guests never see an empty dashboard.
 */

export type PreviewSource = {
  filename: string;
  page_number: number;
  text: string;
  score: number;
};

export type PreviewMessage = {
  role: "user" | "assistant";
  content: string;
  sources?: PreviewSource[];
  created_at?: string;
};

export type PreviewConversationDetail = {
  id: string;
  title: string;
  messages: PreviewMessage[];
};

export type PreviewDoc = {
  id: string;
  filename: string;
  page_count: number;
  chunk_count: number;
  uploaded_at: string;
  byte_size: number;
};

export type PreviewConversation = {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  message_count: number;
};

export type PreviewPayload = {
  preview: boolean;
  documents: PreviewDoc[];
  conversations: PreviewConversation[];
  conversation_details: Record<string, PreviewConversationDetail>;
};

export const FALLBACK_PREVIEW_DATA: PreviewPayload = {
  preview: true,
  documents: [
    {
      id: "preview-doc-1",
      filename: "Q3_2026_SaaS_Financial_Report.md",
      page_count: 3,
      chunk_count: 3,
      uploaded_at: "2026-10-15T10:30:00Z",
      byte_size: 1680,
    },
    {
      id: "preview-doc-2",
      filename: "FindexFlow_RAG_Architecture_Spec.md",
      page_count: 3,
      chunk_count: 3,
      uploaded_at: "2026-10-15T10:30:00Z",
      byte_size: 1420,
    },
    {
      id: "preview-doc-3",
      filename: "Enterprise_Security_Compliance_Playbook.md",
      page_count: 2,
      chunk_count: 2,
      uploaded_at: "2026-10-15T10:30:00Z",
      byte_size: 1090,
    },
  ],
  conversations: [
    {
      id: "preview-conv-1",
      title: "Q3 ARR & Net Dollar Retention Analysis",
      created_at: "2026-10-15T10:31:00Z",
      updated_at: "2026-10-15T10:31:04Z",
      message_count: 2,
    },
    {
      id: "preview-conv-2",
      title: "Hybrid Search & Chunking Architecture",
      created_at: "2026-10-15T10:35:00Z",
      updated_at: "2026-10-15T10:35:05Z",
      message_count: 2,
    },
  ],
  conversation_details: {
    "preview-conv-1": {
      id: "preview-conv-1",
      title: "Q3 ARR & Net Dollar Retention Analysis",
      messages: [
        {
          role: "user",
          content:
            "What were the Q3 2026 ARR, Net Dollar Retention, and Gross Margin?",
          created_at: "2026-10-15T10:31:00Z",
        },
        {
          role: "assistant",
          content:
            "### Q3 2026 Key SaaS Metrics\n" +
            "According to the **Q3 2026 SaaS Financial & Operational Report**, the core performance metrics were:\n\n" +
            "- **Ending ARR**: **$48.6M**, up **34% YoY** (+8.2% QoQ) [1]\n" +
            "- **Net Dollar Retention (NDR)**: **118%** across enterprise cohorts [1]\n" +
            "- **Gross Margin**: **81.4%**, improving by 210 basis points from 79.3% in Q2 2026 due to hybrid embedding optimizations and inference caching [1]\n" +
            "- **Free Cash Flow**: Positive at **$1.45M** (11.9% FCF margin) with **$39.4M** in cash and zero long-term debt [2]",
          sources: [
            {
              filename: "Q3_2026_SaaS_Financial_Report.md",
              page_number: 1,
              text: "Annual Recurring Revenue (ARR) reached $48.6M in Q3 2026, representing a 34% year-over-year increase. Net Dollar Retention (NDR) held strong at 118%, while Gross Margin improved by 210 basis points to 81.4%.",
              score: 0.94,
            },
            {
              filename: "Q3_2026_SaaS_Financial_Report.md",
              page_number: 3,
              text: "Free Cash Flow (FCF) turned positive at $1.45M (11.9% FCF margin). Cash and short-term marketable securities closed Q3 at $39.4M with zero long-term debt.",
              score: 0.82,
            },
          ],
          created_at: "2026-10-15T10:31:04Z",
        },
      ],
    },
    "preview-conv-2": {
      id: "preview-conv-2",
      title: "Hybrid Search & Chunking Architecture",
      messages: [
        {
          role: "user",
          content:
            "How does FindexFlow handle document chunking and hybrid retrieval?",
          created_at: "2026-10-15T10:35:00Z",
        },
        {
          role: "assistant",
          content:
            "### FindexFlow Retrieval & Chunking Design\n" +
            "- **Hybrid Retrieval**: Combines dense semantic vector similarity with sparse BM25 lexical scoring, fused via **Reciprocal Rank Fusion (RRF)** and a confidence floor to remove out-of-domain distractors [1].\n" +
            "- **Chunking Strategy**: Documents are parsed page-by-page to preserve provenance and segmented into **400-token windows** with a **60-token overlap** [2].\n" +
            "- **Multi-Tenant Isolation**: Every document, chunk, and conversation is strictly scoped by `user_id` at the database layer [3].",
          sources: [
            {
              filename: "FindexFlow_RAG_Architecture_Spec.md",
              page_number: 1,
              text: "FindexFlow combines dense semantic vector similarity with sparse BM25 lexical scoring, fused using Reciprocal Rank Fusion (RRF) before applying a confidence floor.",
              score: 0.92,
            },
            {
              filename: "FindexFlow_RAG_Architecture_Spec.md",
              page_number: 2,
              text: "Uploaded files are parsed page-by-page and segmented into overlapping windows of 400 tokens with a 60-token overlap.",
              score: 0.89,
            },
            {
              filename: "FindexFlow_RAG_Architecture_Spec.md",
              page_number: 3,
              text: "Every document, chunk, conversation, and background indexing job is strictly scoped by user_id at the database query layer.",
              score: 0.81,
            },
          ],
          created_at: "2026-10-15T10:35:05Z",
        },
      ],
    },
  },
};

export async function fetchPreviewWorkspaceData(
  apiBase: string
): Promise<PreviewPayload> {
  try {
    const res = await fetch(apiBase + "/api/preview", { cache: "no-store" });
    if (!res.ok) return FALLBACK_PREVIEW_DATA;
    const data = (await res.json()) as PreviewPayload;
    if (
      data &&
      Array.isArray(data.documents) &&
      Array.isArray(data.conversations) &&
      data.conversation_details
    ) {
      return data;
    }
    return FALLBACK_PREVIEW_DATA;
  } catch {
    return FALLBACK_PREVIEW_DATA;
  }
}
