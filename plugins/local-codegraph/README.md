# Local CodeGraph MCP Server

A zero-dependency, SpannerCG-style local code-graph indexer and MCP server built with Node.js 24 (`node:sqlite`). No Docker, no Cloud Spanner, no `npm install`.

## Files
- `indexer.mjs` — Incremental parser & SQLite indexer covering:
  - **PHP** (Laravel routes, classes, traits, interfaces, enums, methods)
  - **Java & Kotlin** (Spring `@RequestMapping` / `@GetMapping` / `@PostMapping`, records, constructors, methods)
  - **JS / TS / Vue / Svelte** (Express/Fastify/Hono routes, NestJS `@Controller` / `@Get`, classes, functions, arrow functions)
  - **Python** (FastAPI/Flask decorators, Django `path()`, classes, defs)
  - **Go** (structs, interfaces, methods, Gin/Chi/Fiber/Echo/`net/http` routes)
  - **Rust, C# (ASP.NET), C/C++, Swift, Dart, Scala** (types, functions, route attributes)
  - **Ruby** (Rails routes, modules, classes, defs)
  - **SQL** (`CREATE TABLE/VIEW/FUNCTION/PROCEDURE/TRIGGER/INDEX`)
  - **Generic fallback** (`.sh`, `.ps1`, `.lua`, `.ex`, `.exs`)
- `server.mjs` — Stdio MCP server exposing 5 low-token tools.
- `.data/codegraph.db` — Local SQLite index (git-ignored).

## MCP Tools
| Tool | Purpose |
| :--- | :--- |
| `codegraph_explore` | Primary one-shot lookup: routes + symbols + incoming references + bounded snippets |
| `codegraph_search` | Compact symbol/route index search (file, line range, signature only) |
| `codegraph_impact` | Reverse-dependency / blast-radius traversal (depth 1–4) |
| `codegraph_snippet` | Bounded line-numbered slice reader (max 120 lines) |
| `codegraph_reindex` | Incremental (or `force: true` full) re-index |

## Manual CLI
```powershell
# Incremental index
node tools/codegraph/indexer.mjs

# Force full re-index
node tools/codegraph/indexer.mjs --force
```

## Antigravity MCP Config (`~/.gemini/config/mcp_config.json`)
```json
{
  "mcpServers": {
    "local-codegraph": {
      "command": "node",
      "args": [
        "c:/Users/Lucky Chauhan/Desktop/crm-advanced/tools/codegraph/server.mjs",
        "--project",
        "c:/Users/Lucky Chauhan/Desktop/crm-advanced"
      ]
    }
  }
}
```
