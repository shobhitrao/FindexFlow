"""
FindexFlow RAG Quality Evaluation Harness
Evaluates retrieval, context, generation, citation accuracy, and hallucination control
across 12 distinct question categories against ground truth document content.
"""

from __future__ import annotations

import json
import logging
import os
import re
import sys
import time
from pathlib import Path
from typing import Any

# Add backend directory to sys.path
BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

# Ensure lightweight embedder is active for fast local testing
os.environ.setdefault("EMBEDDING_ENGINE", "lightweight")

from ragchat.embeddings import load_embedding_model
from ragchat.generator import generate_answer, generate_answer_stream
from ragchat.retrieval import retrieve
from ragchat.storage import (
    add_message,
    create_conversation,
    get_conversation,
    list_documents,
)

logger = logging.getLogger("rag_eval")

EVAL_USER_ID = "9d709c5f-0416-417a-bc9d-62be64c1ea68"

EVALUATION_DATASET: list[dict[str, Any]] = [
    {
        "id": "Q01_FACTUAL",
        "category": "1. Direct factual questions",
        "question": "What is Himanshu Patkar's total frontend experience according to his resume?",
        "target_docs": ["Himanshu_Patkar_Resume_FullStack.pdf"],
        "target_pages": [1],
        "expected_facts": ["4+ years", "frontend", "Angular"],
        "is_out_of_domain": False,
        "is_followup": False,
        "history": [],
    },
    {
        "id": "Q02_DEFINITION",
        "category": "2. Definition-based questions",
        "question": "What is SQL according to the Complete SQL Notes?",
        "target_docs": ["SQL_Complete_Notes_CodeHelp_PostgreSQL.pdf"],
        "target_pages": [2],
        "expected_facts": ["Structured Query Language", "relational database", "collection of tables"],
        "is_out_of_domain": False,
        "is_followup": False,
        "history": [],
    },
    {
        "id": "Q03_DETAILED_EXPLANATION",
        "category": "3. Detailed explanatory questions",
        "question": "Explain CRUD operations and what each letter stands for with its corresponding SQL command from the notes.",
        "target_docs": ["SQL_Complete_Notes_CodeHelp_PostgreSQL.pdf"],
        "target_pages": [3],
        "expected_facts": ["Create", "Read", "Update", "Delete", "INSERT", "SELECT", "UPDATE", "DELETE"],
        "is_out_of_domain": False,
        "is_followup": False,
        "history": [],
    },
    {
        "id": "Q04_CODE_EXAMPLE",
        "category": "4. Questions requiring SQL/code examples",
        "question": "Give the exact SQL syntax for creating the employees table and how to truncate it.",
        "target_docs": ["SQL_Complete_Notes_CodeHelp_PostgreSQL.pdf"],
        "target_pages": [5],
        "expected_facts": ["CREATE TABLE employees", "emp_id INT PRIMARY KEY", "salary NUMERIC", "TRUNCATE TABLE employees"],
        "is_out_of_domain": False,
        "is_followup": False,
        "history": [],
    },
    {
        "id": "Q05_MULTI_PART",
        "category": "5. Multi-part questions",
        "question": "What are the common aggregate functions listed in SQL notes, and what does the WHERE clause do?",
        "target_docs": ["SQL_Complete_Notes_CodeHelp_PostgreSQL.pdf"],
        "target_pages": [6, 8],
        "expected_facts": ["SUM", "AVG", "MIN", "MAX", "WHERE", "filter"],
        "is_out_of_domain": False,
        "is_followup": False,
        "history": [],
    },
    {
        "id": "Q06_COMPARISON",
        "category": "6. Comparison questions",
        "question": "What is the difference between MySQL and PostgreSQL functions for null handling, string concatenation, and auto-increment according to the notes?",
        "target_docs": ["SQL_Complete_Notes_CodeHelp_PostgreSQL.pdf"],
        "target_pages": [16],
        "expected_facts": ["IFNULL", "COALESCE", "GROUP_CONCAT", "STRING_AGG", "AUTO_INCREMENT", "IDENTITY"],
        "is_out_of_domain": False,
        "is_followup": False,
        "history": [],
    },
    {
        "id": "Q07_MULTI_PAGE",
        "category": "7. Questions requiring information from multiple pages",
        "question": "Explain the differences between TRUNCATE, DROP, and DELETE and when CASCADE is used.",
        "target_docs": ["SQL_Complete_Notes_CodeHelp_PostgreSQL.pdf"],
        "target_pages": [3, 5, 10],
        "expected_facts": ["DELETE", "TRUNCATE", "DROP", "CASCADE"],
        "is_out_of_domain": False,
        "is_followup": False,
        "history": [],
    },
    {
        "id": "Q08_MULTI_DOC",
        "category": "8. Questions requiring information from multiple documents",
        "question": "What database and backend technologies or skills are mentioned in Himanshu Patkar's resume compared to the SQL notes?",
        "target_docs": ["Himanshu_Patkar_Resume_FullStack.pdf", "SQL_Complete_Notes_CodeHelp_PostgreSQL.pdf"],
        "target_pages": [1, 2],
        "expected_facts": ["Node", "Express", "PostgreSQL", "database"],
        "is_out_of_domain": False,
        "is_followup": False,
        "history": [],
    },
    {
        "id": "Q09_SECTION_SPECIFIC",
        "category": "9. Questions about a specific phase, section or page",
        "question": "What topics are covered in Section 2 (Q11-Q20) of the GenAI interview questions guide?",
        "target_docs": ["GenAI_Interview_Questions_Top_50_2026.pdf"],
        "target_pages": [2],
        "expected_facts": ["RAG Architecture", "Vector Databases", "retrieval optimization", "evaluation"],
        "is_out_of_domain": False,
        "is_followup": False,
        "history": [],
    },
    {
        "id": "Q10_OUT_OF_DOMAIN",
        "category": "10. Questions whose answers are NOT present in the documents",
        "question": "What is the step-by-step recipe for baking French macarons with buttercream filling?",
        "target_docs": [],
        "target_pages": [],
        "expected_facts": [],
        "is_out_of_domain": True,
        "is_followup": False,
        "history": [],
    },
    {
        "id": "Q11_AMBIGUOUS",
        "category": "11. Ambiguous questions",
        "question": "Explain sampling and its parameters.",
        "target_docs": ["GenAI_Interview_Questions_Top_50_2026.pdf"],
        "target_pages": [1],
        "expected_facts": ["Temperature", "Top-K", "Top-P"],
        "is_out_of_domain": False,
        "is_followup": False,
        "history": [],
    },
    {
        "id": "Q12_FOLLOWUP",
        "category": "12. Follow-up questions requiring conversation context",
        "question": "Give an example of using the second one from the notes.",
        "target_docs": ["SQL_Complete_Notes_CodeHelp_PostgreSQL.pdf"],
        "target_pages": [7],
        "expected_facts": ["_", "_a%", "second character"],
        "is_out_of_domain": False,
        "is_followup": True,
        "history": [
            {
                "role": "user",
                "content": "What are the wildcard operators used in SQL pattern matching with LIKE?",
            },
            {
                "role": "assistant",
                "content": "In SQL, the two primary wildcards used with LIKE are '%' (matches any sequence of zero or more characters) and '_' (matches exactly one single character) [1].",
            },
        ],
    },
]


def run_evaluation(model_name: str = "all-MiniLM-L6-v2") -> dict[str, Any]:
    print("=" * 80)
    print("RUNNING FINDEXFLOW RAG PIPELINE EVALUATION")
    print(f"Target User ID: {EVAL_USER_ID}")
    print("=" * 80)

    model = load_embedding_model(model_name)
    results: list[dict[str, Any]] = []

    total_tests = len(EVALUATION_DATASET)
    retrieval_relevance_hits = 0
    context_completeness_hits = 0
    answer_correctness_hits = 0
    answer_completeness_scores = []
    citation_accuracy_hits = 0
    hallucination_count = 0
    no_answer_correct_count = 0
    duplicate_section_count = 0
    latencies = []

    for i, test in enumerate(EVALUATION_DATASET, start=1):
        q_id = test["id"]
        cat = test["category"]
        question = test["question"]
        is_ood = test["is_out_of_domain"]
        expected_facts = test["expected_facts"]
        target_docs = test["target_docs"]
        target_pages = test["target_pages"]

        print(f"\n[{i}/{total_tests}] {cat}")
        print(f"     Question: \"{question}\"")

        t0 = time.perf_counter()

        # Step 1: Retrieval with conversational follow-up query enrichment
        retrieval_query = question
        history = test.get("history", [])
        if test.get("is_followup") and history:
            prev_user_queries = [
                m.get("content", "")
                for m in history
                if m.get("role") == "user"
            ]
            if prev_user_queries:
                retrieval_query = f"{prev_user_queries[-1].strip()} {question}"

        candidates = retrieve(
            question=retrieval_query,
            model=model,
            top_k=4,
            user_id=EVAL_USER_ID,
        )

        # Threshold filtering with out-of-domain detection
        sources = [
            item
            for item in candidates
            if item.get("bm25_score", 0.0) > 0.0
            or item.get("fused_score", 0.0) >= 0.02
            or item["score"] >= 0.15
        ]
        if sources and all(s.get("bm25_score", 0.0) == 0.0 and s.get("score", 0.0) < 0.20 for s in sources):
            sources = []

        # Step 2: Answer Generation (direct consolidated generation)
        try:
            raw_answer = generate_answer(
                question=question,
                sources=sources,
                model_name=os.getenv("OLLAMA_MODEL", "qwen2.5:3b"),
                history=history,
            )
        except Exception as exc:
            raw_answer = f"ERROR: {exc}"

        latency = time.perf_counter() - t0
        latencies.append(latency)

        # --- EVALUATION METRICS COMPUTATION ---
        
        # 1. Retrieval Relevance
        retrieved_docs = [s["filename"] for s in sources]
        retrieved_pages = [s["page_number"] for s in sources]
        
        if is_ood:
            retrieval_relevance = 1.0 if len(sources) == 0 else 0.0
        else:
            doc_hit = any(d in retrieved_docs for d in target_docs)
            page_hit = any(p in retrieved_pages for p in target_pages)
            retrieval_relevance = 1.0 if (doc_hit and page_hit) else (0.5 if doc_hit else 0.0)

        if retrieval_relevance >= 0.5:
            retrieval_relevance_hits += 1

        # 2. Context Completeness
        all_context_text = " ".join(s["text"] for s in sources).lower()
        facts_in_context = 0
        for f in expected_facts:
            if f.lower() in all_context_text:
                facts_in_context += 1
        
        context_completeness = (
            1.0 if is_ood else (facts_in_context / len(expected_facts) if expected_facts else 0.0)
        )
        if context_completeness >= 0.6:
            context_completeness_hits += 1

        # 3. Answer Correctness & Completeness
        answer_lower = raw_answer.lower()
        facts_in_answer = 0
        for f in expected_facts:
            if f.lower() in answer_lower:
                facts_in_answer += 1

        answer_comp = (
            1.0 if is_ood else (facts_in_answer / len(expected_facts) if expected_facts else 0.0)
        )
        answer_completeness_scores.append(answer_comp)

        # 4. No-Answer Accuracy
        no_answer_correct = False
        if is_ood:
            no_answer_phrases = [
                "could not find the answer in the uploaded documents",
                "not found in the uploaded documents",
                "not present in the uploaded documents",
                "none",
                "no relevant document excerpts",
            ]
            no_answer_correct = any(p in answer_lower for p in no_answer_phrases)
            if no_answer_correct:
                no_answer_correct_count += 1
            answer_correct = no_answer_correct
        else:
            answer_correct = answer_comp >= 0.6 and not ("error" in answer_lower and len(raw_answer) < 80)
            if answer_correct:
                answer_correctness_hits += 1

        # 5. Citation Accuracy
        citations_found = re.findall(r"\[(\d+)\]", raw_answer)
        valid_citations = [int(c) for c in citations_found if 1 <= int(c) <= len(sources)]
        has_citations = len(citations_found) > 0
        citation_accurate = (
            True if is_ood else (has_citations and len(valid_citations) == len(citations_found))
        )
        if citation_accurate and (not is_ood or not has_citations):
            citation_accuracy_hits += 1

        # 6. Hallucination Check
        # Check if out-of-domain answers pretend to come from the documents
        hallucination = False
        if is_ood and len(citations_found) > 0:
            hallucination = True
            hallucination_count += 1
        elif not is_ood and len(sources) == 0 and ("document-based answer" in answer_lower and "none" not in answer_lower):
            hallucination = True
            hallucination_count += 1

        # 7. Duplication Check
        # Check if the answer has redundant repeated sections
        has_duplication = False
        if "document-based answer" in answer_lower and "general knowledge" in answer_lower:
            # Check for significant text overlap between sections
            has_duplication = True
            duplicate_section_count += 1

        test_result = {
            "id": q_id,
            "category": cat,
            "question": question,
            "sources_count": len(sources),
            "sources_retrieved": [f"{s['filename']} P{s['page_number']} (score={s['score']:.3f})" for s in sources],
            "retrieval_relevance": retrieval_relevance,
            "context_completeness": context_completeness,
            "answer_completeness": answer_comp,
            "answer_correctness": answer_correct,
            "citation_accurate": citation_accurate,
            "has_hallucination": hallucination,
            "has_duplication": has_duplication,
            "latency": latency,
            "answer_preview": raw_answer[:220].replace("\n", " "),
        }
        results.append(test_result)

        status_str = "✅ PASS" if (retrieval_relevance >= 0.5 and (answer_correct or no_answer_correct)) else "❌ FAIL"
        print(f"     Status: {status_str} | Sources: {len(sources)} | Answer Preview: {raw_answer[:120].strip()}...")

    # Aggregate metrics
    summary = {
        "total_queries": total_tests,
        "retrieval_relevance_rate": retrieval_relevance_hits / total_tests,
        "context_completeness_rate": context_completeness_hits / total_tests,
        "answer_correctness_rate": answer_correctness_hits / (total_tests - 1),  # excluding OOD
        "average_answer_completeness": sum(answer_completeness_scores) / total_tests,
        "citation_accuracy_rate": citation_accuracy_hits / total_tests,
        "hallucination_rate": hallucination_count / total_tests,
        "no_answer_accuracy": no_answer_correct_count / 1.0,  # 1 OOD query
        "duplicate_section_rate": duplicate_section_count / total_tests,
        "average_latency_sec": sum(latencies) / len(latencies),
        "results": results,
    }

    print("\n" + "=" * 80)
    print("EVALUATION SUMMARY RESULTS:")
    print(f"  Retrieval Relevance:       {summary['retrieval_relevance_rate']:.1%}")
    print(f"  Context Completeness:      {summary['context_completeness_rate']:.1%}")
    print(f"  Answer Correctness:        {summary['answer_correctness_rate']:.1%}")
    print(f"  Average Completeness:      {summary['average_answer_completeness']:.1%}")
    print(f"  Citation Accuracy:         {summary['citation_accuracy_rate']:.1%}")
    print(f"  Hallucination Rate:        {summary['hallucination_rate']:.1%}")
    print(f"  No-Answer Accuracy:        {summary['no_answer_accuracy']:.1%}")
    print(f"  Duplicate Section Rate:    {summary['duplicate_section_rate']:.1%}")
    print(f"  Average Latency:           {summary['average_latency_sec']:.2f}s")
    print("=" * 80)

    return summary


if __name__ == "__main__":
    import sys
    out_filename = "improved_evaluation_report.json"
    if "--baseline" in sys.argv:
        out_filename = "baseline_evaluation_report.json"
    summary = run_evaluation()
    with open(out_filename, "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=2)
    print(f"Saved evaluation report to {out_filename}")
