# `agy-codegraph-rag` (Antigravity Pro Kit)

A **zero-dependency local CodeGraph + offline SQLite FTS5 BM25 RAG** MCP server, production engineering skills, and destructive-command safety hook for **Google Antigravity** (and any MCP-compatible coding agent).

Built with pure **Node.js (`node:sqlite` + FTS5)** — **no Docker, no Cloud Spanner, no API keys, no `npm install`**.

---

## Why Use This?

AI coding agents burn 40%–60% of their tokens running repeated `grep` searches and reading entire files. This kit gives your agent:
1. **Structural CodeGraph** — symbols, routes, callers/callees, blast-radius (`codegraph_impact`), DB/ORM relations, and cross-file import resolution.
2. **Offline Hybrid RAG** — SQLite FTS5 BM25 chunk search (`codegraph_rag`) with `camelCase`/`snake_case` splitting and Porter stemming for conceptual & doc queries (`<10 ms`, `0` API calls).
3. **Git-Fast Incremental Sync** — tracks `git status` / `HEAD` so queries only re-index modified files (`<15 ms` on clean repos).
4. **On-Demand Production Skills (`0` base token overhead)** — `production-engineering`, `database-engineering`, `api-and-security`, `testing-and-qa`.
5. **Destructive-Command Safety Hook** — `PreToolUse` guard that always prompts before `DROP`, `TRUNCATE`, `migrate:fresh`, `git reset --hard`, `git push --force`, or `rm -rf`.

---

## Real Benchmark (Measured on a 150-File Laravel CRM)

| Scenario | Without Tools (`grep` + full reads) | With `local-codegraph` | Savings |
| :--- | :---: | :---: | :---: |
| **Exact Symbol & Blast Radius (`Service`)** | 5 calls / ~71,412 tok | 2 calls (`explore` + `impact`) / ~2,829 tok | **96.0% fewer tokens** |
| **Conceptual / Body Query (`acting_role` switch)** | 5 calls / ~6,761 tok *(Simple CodeGraph misses)* | 1 call (`codegraph_rag`) / ~1,101 tok | **83.7% fewer tokens** |
| **File Skeleton (`AdvertiserController.php`)** | ~5,800 tok | 1 call (`codegraph_outline`) / ~341 tok | **94.1% fewer tokens** |

---

## Supported Languages & Frameworks

| Stack | Extensions | Extracted Graph & Routes |
| :--- | :--- | :--- |
| **React / Next.js** | `.jsx .tsx .js .ts` | Components, hooks, TS types, `<Component>` usage (`uses_component`), App Router (`app/**/page.*`, `app/**/route.*`) & Pages Router |
| **Angular** | `.ts .html .scss` | `@Component`/`@Injectable`/`@NgModule`, `selector`, `templateUrl`/`styleUrls`, Angular Router paths, `<app-*>` tags |
| **Vue / Svelte** | `.vue .svelte` | Scripts, components, imports, JSX/tag edges |
| **CSS / SCSS / LESS** | `.css .scss .sass .less` | `@import`/`@use`, `.class`/`#id` selectors, `--css-vars`, `@keyframes`, `@mixin` |
| **HTML / Laravel Blade** | `.html .htm .blade.php` | `@extends`, `@include`, `<x-*>`, `@livewire`, `@section`, `route()`, `<script>`/`<link>` assets |
| **PHP / Laravel / Symfony** | `.php` | Namespaces, `use`, classes/traits/enums, methods, `Route::*`, `$table`, `Schema::*`, Eloquent relations |
| **Java / Spring / Kotlin** | `.java .kt .kts` | Packages, imports, classes/records/constructors, `@RequestMapping`/`@GetMapping`/etc., JPA `@Table` & relations |
| **Python** | `.py` | Imports, classes, defs, FastAPI/Flask decorators, Django `path()` |
| **Go / Rust / C# / Ruby / C++ / Swift / Dart / Scala** | `.go .rs .cs .rb .c .cpp .swift .dart .scala` | Types, functions/methods, imports, Gin/Chi/Actix/ASP.NET/Rails routes |
| **SQL & Docs/Config** | `.sql .md .mdx .yaml .yml` | `CREATE TABLE/VIEW/FUNCTION`, `ALTER TABLE ... REFERENCES` FKs, Markdown/YAML RAG chunks |

---

## Prerequisites

- **Zero manual setup:** `install.ps1` / `install.sh` automatically installs **Node.js 24** (via `winget` on Windows, `apt`/`dnf`/`yum`/`apk` on Linux, `brew` on macOS) if Node.js `>= 22.16` is missing.
- **Git** (optional — enables `git_fast` incremental sync; installer also works without `git`).

---

## Quick Install (1-Line Command)

### Windows (PowerShell)
```powershell
irm https://raw.githubusercontent.com/luckychauhandev/agy-codegraph-rag/main/setup.ps1 | iex
```

### macOS / Linux
```bash
curl -fsSL https://raw.githubusercontent.com/luckychauhandev/agy-codegraph-rag/main/setup.sh | bash
```

### Manual Clone (Alternative)
```bash
git clone https://github.com/luckychauhandev/agy-codegraph-rag.git
cd agy-codegraph-rag
# Windows: .\install.ps1
# macOS/Linux: chmod +x install.sh && ./install.sh
```

Then **restart Antigravity** (or reload MCP servers). Your existing unrelated plugins and configs are preserved.

---

## MCP Tools Included

| Tool | Purpose |
| :--- | :--- |
| `codegraph_explore` | Primary one-shot lookup: routes + symbols + incoming callers + outgoing calls + resolved imports + deduplicated compact snippets + FTS5 RAG fallback |
| `codegraph_rag` | Offline BM25 (FTS5) chunk search across code bodies, comments, Blade/HTML templates, YAML configs, and Markdown docs |
| `codegraph_search` | Ultra-compact symbol & route index lookup (file, line range, signature only) |
| `codegraph_outline` | File skeleton (language, line count, routes, symbol signatures & line ranges — no bodies) |
| `codegraph_impact` | Multi-hop reverse dependency / blast-radius traversal (callers, routes, subclasses, DB/component usages) |
| `codegraph_changed` | Inspect only `git status` modified/untracked files, their symbols, and external callers |
| `codegraph_snippet` | Bounded line-numbered slice reader (max 120 lines per call) |
| `codegraph_reindex` | Incremental (or `force: true` full) re-index |

---

## Manual CLI Usage

```bash
# Full index for any project
node ~/.gemini/config/plugins/local-codegraph/indexer.mjs /path/to/repo --force

# Git-fast incremental sync
node ~/.gemini/config/plugins/local-codegraph/indexer.mjs /path/to/repo --fast
```

---

## Repository Structure

```text
.
├── AGENTS.md                        # Concise global token & production-engineering rules
├── hooks.json                       # PreToolUse destructive-command safety hook
├── hooks/
│   └── safety-guard.mjs             # Prompts before DROP / TRUNCATE / migrate:fresh / reset --hard
├── skills/                          # On-demand skills (0 base token overhead)
│   ├── production-engineering/
│   ├── database-engineering/
│   ├── api-and-security/
│   └── testing-and-qa/
├── plugins/local-codegraph/         # Portable Antigravity MCP plugin
│   ├── plugin.json
│   ├── indexer.mjs
│   ├── server.mjs
│   ├── rules/AGENTS.md
│   └── skills/local-codegraph/SKILL.md
├── install.ps1                      # Windows installer
└── install.sh                       # macOS / Linux installer
```

---

## License

MIT
