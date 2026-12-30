# Local CodeGraph (Global Token-Saving Navigation + Hybrid RAG)

When `local-codegraph` MCP tools are available, use them **before** broad searches or full-file reads. Always pass `project_path` set to the active workspace root directory. Queries auto-sync via git-fast incremental indexing and respect `.gitignore`.

- **Locate code / understand a flow:** `codegraph_explore` (default `max_files=3`, deduplicated snippets + routes + callers/callees + FTS5 RAG fallback).
- **Conceptual / body / doc / Blade search (when symbol name unknown):** `codegraph_rag` (offline SQLite FTS5 BM25 chunk search, <10 ms).
- **Quick symbol / route lookup:** `codegraph_search` (signatures & line ranges only).
- **Inspect a large file:** `codegraph_outline` first (skeleton only), then `codegraph_snippet` for needed lines (max 120).
- **Blast radius before editing:** `codegraph_impact` (reverse dependency graph).
- **Review / debug recent edits:** `codegraph_changed` (only git-modified files + symbols + external refs).
- **Force full refresh:** `codegraph_reindex` with `force: true`.
