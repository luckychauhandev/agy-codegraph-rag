---
name: local-codegraph
description: >-
  Use the global local-codegraph MCP server (CodeGraph + offline SQLite FTS5 BM25 RAG)
  to explore any codebase with minimal token usage (PHP/Laravel, Java/Spring, JS/TS,
  Python, Go, Rust, C#, Kotlin, Ruby, C/C++, Swift, Dart, Scala, SQL, Blade, Markdown).
  Always prefer codegraph tools before grep or full-file reads.
---

# Local CodeGraph + Offline Hybrid RAG Skill

Global, zero-dependency SQLite code-graph + FTS5 BM25 RAG MCP server in `~/.gemini/config/plugins/local-codegraph/`. Each repo gets an isolated DB in `.data/`. Queries auto-sync via `git_fast` and respect `.gitignore` + skip lockfiles/minified/secrets.

## Workflow (always pass `project_path`)

1. **Locate code & flows:** `codegraph_explore(query, project_path, max_files=3)` — exact symbol/route graph + deduplicated snippets + auto-fallback to FTS5 RAG when matches are sparse.
2. **Conceptual / doc / template / body search:** `codegraph_rag(query, project_path, limit=6)` — offline BM25 chunk search across method bodies, comments, `.blade.php`, `.yaml`, and `.md` docs.
3. **Quick lookup:** `codegraph_search(query, project_path, kind?, limit?)`.
4. **File skeleton:** `codegraph_outline(file_path, project_path)`.
5. **Blast radius:** `codegraph_impact(symbol, project_path, depth?)`.
6. **Recent edits / review:** `codegraph_changed(project_path)`.
7. **Exact slice:** `codegraph_snippet(file_path, start_line, end_line, project_path)` (max 120 lines).
8. **Force full refresh:** `codegraph_reindex(project_path, force: true)`.
