import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { execFileSync } from 'node:child_process';
import { indexProject, fastSyncProject, openDb, getDefaultDbPath } from './indexer.mjs';

const DEFAULT_PROJECT = parseDefaultProject(process.argv.slice(2));
const MAX_SNIPPET_LINES = 120;
const MAX_EXPLORE_CHARS = 14000;
const AUTO_SYNC_COOLDOWN_MS = 2000;
const lastSyncByProject = new Map();

function parseDefaultProject(args) {
  const idx = args.indexOf('--project');
  if (idx !== -1 && args[idx + 1]) return path.resolve(args[idx + 1]);
  return process.cwd();
}

function getProjectRoot(argPath) {
  return path.resolve(argPath || DEFAULT_PROJECT);
}

function ensureIndexed(projectRoot) {
  const dbPath = getDefaultDbPath(projectRoot);
  const now = Date.now();
  const lastSync = lastSyncByProject.get(projectRoot) || 0;

  if (!fs.existsSync(dbPath) || now - lastSync >= AUTO_SYNC_COOLDOWN_MS) {
    fastSyncProject(projectRoot, { dbPath });
    lastSyncByProject.set(projectRoot, Date.now());
  }

  return openDb(dbPath);
}

function safeResolve(projectRoot, relPath) {
  const full = path.resolve(projectRoot, relPath);
  const normalizedRoot = projectRoot.endsWith(path.sep) ? projectRoot : projectRoot + path.sep;
  if (full !== projectRoot && !full.startsWith(normalizedRoot)) {
    throw new Error(`Path escapes project root: ${relPath}`);
  }
  return full;
}

function formatLines(lines, s, e, { compact = false } = {}) {
  const out = [];
  let inBlockComment = false;
  for (let i = s; i <= e; i++) {
    const line = lines[i - 1];
    if (compact) {
      const t = line.trim();
      if (inBlockComment) {
        if (t.includes('*/')) inBlockComment = false;
        continue;
      }
      if (t === '') continue;
      if (t.startsWith('/*') || t.startsWith('/**')) {
        if (!t.includes('*/')) inBlockComment = true;
        continue;
      }
      if (t.startsWith('//') || (t.startsWith('#') && !t.startsWith('#['))) continue;
    }
    out.push(`${i}: ${line}`);
  }
  return out.join('\n');
}

function readLineSlice(projectRoot, relPath, startLine, endLine, { compact = false } = {}) {
  const full = safeResolve(projectRoot, relPath);
  const content = fs.readFileSync(full, 'utf8');
  const lines = content.split(/\r?\n/);
  const s = Math.max(1, Math.floor(startLine));
  const e = Math.min(lines.length, Math.max(s, Math.floor(endLine)), s + MAX_SNIPPET_LINES - 1);
  const text = formatLines(lines, s, e, { compact });
  const truncated = endLine > e;
  return {
    text: text + (truncated ? `\n... (truncated at ${e}; total requested end ${endLine}, file has ${lines.length} lines)` : ''),
    shownStart: s,
    shownEnd: e,
    totalLines: lines.length,
  };
}

function tokenizeQuery(query) {
  return [...new Set(
    String(query || '')
      .toLowerCase()
      .split(/[^a-z0-9_:\\/.-]+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2),
  )].slice(0, 8);
}

function scoreSymbol(sym, tokens, rawLower) {
  let score = 0;
  if (sym.name_lower === rawLower) score += 100;
  if (sym.qualified_lower === rawLower) score += 110;
  for (const t of tokens) {
    if (sym.name_lower === t) score += 40;
    else if (sym.name_lower.includes(t)) score += 20;
    if (sym.qualified_lower.includes(t)) score += 12;
    if (sym.file_path.toLowerCase().includes(t)) score += 10;
    if (sym.signature.toLowerCase().includes(t)) score += 5;
  }
  if (['class', 'interface', 'trait', 'enum'].includes(sym.kind)) score += 4;
  return score;
}

function findMatchingSymbols(db, query, { kind, limit = 15 } = {}) {
  const rawLower = String(query || '').trim().toLowerCase();
  const tokens = tokenizeQuery(query);
  if (tokens.length === 0) return [];

  const clauses = tokens.map(
    () => '(name_lower LIKE ? OR qualified_lower LIKE ? OR file_path LIKE ? OR signature LIKE ?)',
  );
  const params = [];
  for (const t of tokens) {
    const like = `%${t}%`;
    params.push(like, like, like, like);
  }

  let sql = `SELECT * FROM symbols WHERE (${clauses.join(' OR ')})`;
  if (kind) {
    sql += ' AND kind = ?';
    params.push(kind);
  }
  sql += ' LIMIT 200';

  const rows = db.prepare(sql).all(...params);
  return rows
    .map((r) => ({ ...r, _score: scoreSymbol(r, tokens, rawLower) }))
    .sort((a, b) => b._score - a._score || (a.start_line - b.start_line))
    .slice(0, limit);
}

function findMatchingRoutes(db, query, limit = 10) {
  const tokens = tokenizeQuery(query);
  if (tokens.length === 0) return [];
  const clauses = tokens.map(() => '(uri_lower LIKE ? OR action_lower LIKE ?)');
  const params = [];
  for (const t of tokens) {
    const like = `%${t}%`;
    params.push(like, like);
  }
  return db
    .prepare(`SELECT * FROM routes WHERE (${clauses.join(' OR ')}) LIMIT ?`)
    .all(...params, limit);
}

const STOP_WORDS = new Set([
  'the', 'is', 'in', 'at', 'of', 'on', 'to', 'for', 'and', 'or', 'how', 'where',
  'what', 'when', 'why', 'which', 'with', 'from', 'does', 'do', 'are', 'we', 'this',
  'that', 'file', 'code', 'function', 'method', 'class',
]);

function queryChunksFts(db, query, limit = 6) {
  const expanded = String(query || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[^a-zA-Z0-9_]+/g, ' ')
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
  const tokens = [...new Set(expanded)].slice(0, 8);
  if (tokens.length === 0) return [];

  const sql = `
    SELECT c.id, c.file_path, c.start_line, c.end_line, c.title, c.content,
           bm25(chunks_fts, 2.0, 3.0, 1.0) AS score
    FROM chunks_fts
    JOIN chunks c ON c.id = chunks_fts.rowid
    WHERE chunks_fts MATCH ?
    ORDER BY score ASC
    LIMIT ?
  `;

  try {
    // Prefer strict AND matching first; fall back to OR if < 2 results
    const andExpr = tokens.map((t) => `"${t}"`).join(' AND ');
    let rows = db.prepare(sql).all(andExpr, limit);
    if (rows.length < 2 && tokens.length > 1) {
      const orExpr = tokens.map((t) => `"${t}"`).join(' OR ');
      const more = db.prepare(sql).all(orExpr, limit);
      const seen = new Set(rows.map((r) => r.id));
      for (const r of more) {
        if (!seen.has(r.id)) rows.push(r);
        if (rows.length >= limit) break;
      }
    }
    return rows;
  } catch {
    return [];
  }
}

function formatChunkSnippet(chunk, { compact = true } = {}) {
  const lines = chunk.content.split(/\r?\n/);
  const body = formatLines(lines, 1, lines.length, { compact });
  // Re-number lines relative to chunk.start_line
  const numbered = body
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const idx = l.indexOf(': ');
      if (idx === -1) return l;
      const rel = Number(l.slice(0, idx));
      return `${chunk.start_line + rel - 1}: ${l.slice(idx + 2)}`;
    })
    .join('\n');
  return `#### ${chunk.file_path}:L${chunk.start_line}-L${chunk.end_line} (${chunk.title})\n\`\`\`\n${numbered}\n\`\`\``;
}

function toolExplore(args) {
  const projectRoot = getProjectRoot(args.project_path);
  const query = String(args.query || '').trim();
  const maxFiles = Math.min(10, Math.max(1, Number(args.max_files) || 3));
  const compact = args.compact !== undefined ? Boolean(args.compact) : true;
  if (!query) return 'Error: query is required.';

  const db = ensureIndexed(projectRoot);
  try {
    const syms = findMatchingSymbols(db, query, { limit: 20 });
    const routes = findMatchingRoutes(db, query, 8);

    if (syms.length === 0 && routes.length === 0) {
      // Pure conceptual/doc fallback via FTS5 BM25 RAG
      const ragChunks = queryChunksFts(db, query, 5);
      if (ragChunks.length === 0) {
        return `No symbols, routes, or content chunks matched "${query}". Try codegraph_reindex if files changed recently.`;
      }
      const ragOut = [`# CodeGraph Explore (FTS5 RAG fallback): "${query}"`];
      for (const ch of ragChunks) {
        ragOut.push(formatChunkSnippet(ch, { compact }));
      }
      return ragOut.join('\n\n');
    }

    const parts = [`# CodeGraph Explore: "${query}"`];

    if (routes.length > 0) {
      parts.push('\n## Matching Routes');
      for (const r of routes) {
        parts.push(`- ${r.method} ${r.uri} -> ${r.action} (${r.file_path}:${r.line})`);
      }
    }

    // Group top symbols by file up to maxFiles; keep extras as compact signatures only
    const byFile = new Map();
    const extraMatches = [];
    for (const s of syms) {
      if (!byFile.has(s.file_path)) {
        if (byFile.size >= maxFiles) {
          extraMatches.push(s);
          continue;
        }
        byFile.set(s.file_path, []);
      }
      const list = byFile.get(s.file_path);
      if (list.length < 3) list.push(s);
      else extraMatches.push(s);
    }

    // Collect compact incoming/outgoing edges for top 6 symbols
    const topSyms = syms.slice(0, 6);
    const topNames = [...new Set(topSyms.flatMap((s) => [s.name.toLowerCase(), s.qualified_name.toLowerCase()]))];
    const topIds = topSyms.map((s) => s.id);
    if (topNames.length > 0) {
      const ph = topNames.map(() => '?').join(',');
      const callers = db
        .prepare(`SELECT DISTINCT from_name, to_name, kind, file_path, line FROM edges WHERE to_lower IN (${ph}) LIMIT 15`)
        .all(...topNames);
      if (callers.length > 0) {
        parts.push('\n## Incoming References (Callers / Routes / Subclasses)');
        for (const c of callers) {
          parts.push(`- [${c.kind}] ${c.from_name} -> ${c.to_name} (${c.file_path}:${c.line})`);
        }
      }
    }
    if (topIds.length > 0) {
      const idPh = topIds.map(() => '?').join(',');
      const callees = db
        .prepare(`SELECT DISTINCT from_name, to_name, kind, line FROM edges WHERE from_symbol_id IN (${idPh}) AND kind IN ('calls','instantiates','extends','implements','uses_trait','uses_component') LIMIT 15`)
        .all(...topIds);
      if (callees.length > 0) {
        parts.push('\n## Outgoing Calls / Dependencies');
        for (const c of callees) {
          parts.push(`- [${c.kind}] ${c.from_name} -> ${c.to_name} (L${c.line})`);
        }
      }
    }

    // Resolved cross-file imports for top matched files
    const topFiles = [...byFile.keys()];
    if (topFiles.length > 0) {
      try {
        const fPh = topFiles.map(() => '?').join(',');
        const resolved = db
          .prepare(`SELECT DISTINCT from_file, to_file, symbol_name FROM resolved_imports WHERE from_file IN (${fPh}) LIMIT 12`)
          .all(...topFiles);
        if (resolved.length > 0) {
          parts.push('\n## Resolved Imports');
          for (const r of resolved) {
            parts.push(`- ${r.from_file} -> ${r.symbol_name} (${r.to_file})`);
          }
        }
      } catch {
        // resolved_imports may not exist on older DBs until reindex
      }
    }

    parts.push('\n## Source Snippets');
    let totalChars = parts.join('\n').length;
    const CONTAINER_KINDS = new Set(['class', 'interface', 'trait', 'enum', 'record', 'struct', 'module', 'object', 'impl', 'ngmodule', 'directive']);

    for (const [filePath, fileSyms] of byFile.entries()) {
      const header = `\n### ${filePath}`;
      parts.push(header);
      totalChars += header.length;

      // Track emitted line ranges to prevent duplicate code tokens within the same file
      const emittedRanges = [];
      const hasNestedMember = (container) =>
        fileSyms.some(
          (other) =>
            other.id !== container.id &&
            other.start_line >= container.start_line &&
            other.end_line <= container.end_line,
        );

      for (const s of fileSyms) {
        if (totalChars >= MAX_EXPLORE_CHARS) {
          parts.push(`... (output capped at ${MAX_EXPLORE_CHARS} chars; use codegraph_snippet for more)`);
          return parts.join('\n');
        }

        // If a container AND one or more of its methods matched, emit only the container header
        if (CONTAINER_KINDS.has(s.kind) && hasNestedMember(s)) {
          const sigLine = `#### ${s.kind} ${s.qualified_name} (L${s.start_line}-L${s.end_line}) — header only\n\`${s.signature}\``;
          parts.push(sigLine);
          totalChars += sigLine.length;
          continue;
        }

        // Skip if already completely covered by a previously emitted snippet in this file
        const isCovered = emittedRanges.some(
          ([rs, re]) => s.start_line >= rs && s.end_line <= re,
        );
        if (isCovered) continue;

        const endLine = CONTAINER_KINDS.has(s.kind)
          ? Math.min(s.end_line, s.start_line + 60)
          : Math.min(s.end_line, s.start_line + 80);

        let snippet;
        try {
          snippet = readLineSlice(projectRoot, filePath, s.start_line, endLine, { compact });
        } catch (err) {
          snippet = { text: `(failed to read: ${err.message})`, shownStart: s.start_line, shownEnd: s.start_line };
        }
        emittedRanges.push([snippet.shownStart, snippet.shownEnd]);
        const block = `#### ${s.kind} ${s.qualified_name} (L${s.start_line}-L${s.end_line})\n\`\`\`\n${snippet.text}\n\`\`\``;
        parts.push(block);
        totalChars += block.length;
      }
    }

    if (extraMatches.length > 0) {
      parts.push('\n## Other Matches (signatures only)');
      for (const s of extraMatches.slice(0, 8)) {
        parts.push(`- [${s.kind}] ${s.qualified_name} — ${s.file_path}:${s.start_line}-${s.end_line}`);
      }
    }

    // Smart RAG supplement only when exact graph found fewer than 2 files
    if (byFile.size < 2 && totalChars < MAX_EXPLORE_CHARS - 2000) {
      const shownFiles = new Set(byFile.keys());
      const ragChunks = queryChunksFts(db, query, 4).filter((c) => !shownFiles.has(c.file_path));
      if (ragChunks.length > 0) {
        parts.push('\n## Related Code/Doc Chunks (BM25 RAG)');
        for (const ch of ragChunks.slice(0, 3)) {
          parts.push(formatChunkSnippet(ch, { compact }));
        }
      }
    }

    return parts.join('\n');
  } finally {
    db.close();
  }
}

function toolSearch(args) {
  const projectRoot = getProjectRoot(args.project_path);
  const query = String(args.query || '').trim();
  const limit = Math.min(50, Math.max(1, Number(args.limit) || 20));
  if (!query) return 'Error: query is required.';

  const db = ensureIndexed(projectRoot);
  try {
    const syms = findMatchingSymbols(db, query, { kind: args.kind, limit });
    const routes = findMatchingRoutes(db, query, 10);

    if (syms.length === 0 && routes.length === 0) {
      return `No matches for "${query}".`;
    }

    const lines = [`Matches for "${query}":`];
    for (const s of syms) {
      lines.push(`- [${s.kind}] ${s.qualified_name} — ${s.file_path}:${s.start_line}-${s.end_line} | ${s.signature}`);
    }
    for (const r of routes) {
      lines.push(`- [route] ${r.method} ${r.uri} -> ${r.action} — ${r.file_path}:${r.line}`);
    }
    return lines.join('\n');
  } finally {
    db.close();
  }
}

function toolImpact(args) {
  const projectRoot = getProjectRoot(args.project_path);
  const symbol = String(args.symbol || '').trim();
  const maxDepth = Math.min(4, Math.max(1, Number(args.depth) || 2));
  if (!symbol) return 'Error: symbol is required.';

  const db = ensureIndexed(projectRoot);
  try {
    const visited = new Set([symbol.toLowerCase()]);
    let frontier = [symbol.toLowerCase()];
    const lines = [`# Blast Radius for "${symbol}" (depth ${maxDepth})`];

    const edgeStmt = db.prepare(
      'SELECT DISTINCT from_name, to_name, kind, file_path, line FROM edges WHERE to_lower = ? LIMIT 40',
    );

    let totalHits = 0;
    for (let depth = 1; depth <= maxDepth; depth++) {
      if (frontier.length === 0) break;
      const nextFrontier = [];
      const hits = [];

      for (const target of frontier) {
        const rows = edgeStmt.all(target);
        for (const row of rows) {
          hits.push(row);
          const shortCaller = row.from_name.split('::').pop().split('.').pop().toLowerCase();
          if (shortCaller && !visited.has(shortCaller) && !row.from_name.startsWith('ROUTE ')) {
            visited.add(shortCaller);
            nextFrontier.push(shortCaller);
          }
        }
      }

      if (hits.length === 0) break;
      totalHits += hits.length;
      lines.push(`\n## Hop ${depth} (${hits.length} references)`);
      for (const h of hits.slice(0, 50)) {
        lines.push(`- [${h.kind}] ${h.from_name} -> ${h.to_name} (${h.file_path}:${h.line})`);
      }
      if (hits.length > 50) {
        lines.push(`- ... and ${hits.length - 50} more`);
      }
      frontier = nextFrontier.slice(0, 20);
    }

    if (totalHits === 0) {
      lines.push('\nNo incoming references found in the indexed graph.');
    }
    return lines.join('\n');
  } finally {
    db.close();
  }
}

function toolSnippet(args) {
  const projectRoot = getProjectRoot(args.project_path);
  const filePath = String(args.file_path || '').trim();
  const startLine = Number(args.start_line) || 1;
  const endLine = Number(args.end_line) || startLine + 50;
  const compact = Boolean(args.compact);
  if (!filePath) return 'Error: file_path is required.';

  const slice = readLineSlice(projectRoot, filePath, startLine, endLine, { compact });
  return `${filePath} (L${slice.shownStart}-L${slice.shownEnd} of ${slice.totalLines})\n\`\`\`\n${slice.text}\n\`\`\``;
}

function toolOutline(args) {
  const projectRoot = getProjectRoot(args.project_path);
  const rawPath = String(args.file_path || '').trim().replace(/\\/g, '/');
  if (!rawPath) return 'Error: file_path is required.';

  // Normalize to project-relative path if user/agent passed an absolute path
  const relPath = path.isAbsolute(rawPath)
    ? path.relative(projectRoot, rawPath).replace(/\\/g, '/')
    : rawPath;

  const db = ensureIndexed(projectRoot);
  try {
    const file = db.prepare('SELECT * FROM files WHERE path = ?').get(relPath);
    if (!file) {
      return `File "${relPath}" is not in the index. Check the path or call codegraph_reindex.`;
    }
    const syms = db
      .prepare('SELECT kind, name, qualified_name, start_line, end_line, signature, container FROM symbols WHERE file_path = ? ORDER BY start_line ASC')
      .all(relPath);
    const routes = db
      .prepare('SELECT method, uri, action, line FROM routes WHERE file_path = ? ORDER BY line ASC')
      .all(relPath);
    const importCount = db
      .prepare("SELECT COUNT(*) AS c FROM edges WHERE file_path = ? AND kind = 'imports'")
      .get(relPath).c;

    const lines = [
      `# Outline: ${file.path} (${file.language}, ${file.lines} lines, ${importCount} imports, ${syms.length} symbols)`,
    ];
    if (routes.length > 0) {
      lines.push('\n## Routes');
      for (const r of routes) {
        lines.push(`- L${r.line}: ${r.method} ${r.uri} -> ${r.action}`);
      }
    }
    if (syms.length > 0) {
      lines.push('\n## Symbols');
      for (const s of syms) {
        const indent = s.container && ['method', 'constructor'].includes(s.kind) ? '  ' : '';
        lines.push(`${indent}- [${s.kind}] ${s.name} (L${s.start_line}-L${s.end_line}) | ${s.signature}`);
      }
    } else {
      lines.push('\n(No symbols extracted.)');
    }
    return lines.join('\n');
  } finally {
    db.close();
  }
}

function toolRag(args) {
  const projectRoot = getProjectRoot(args.project_path);
  const query = String(args.query || '').trim();
  const limit = Math.min(10, Math.max(1, Number(args.limit) || 5));
  const compact = args.compact !== undefined ? Boolean(args.compact) : true;
  if (!query) return 'Error: query is required.';

  const db = ensureIndexed(projectRoot);
  try {
    const chunks = queryChunksFts(db, query, limit);
    if (chunks.length === 0) {
      return `No matching code, template, or doc chunks for "${query}".`;
    }
    const parts = [`# CodeGraph RAG (BM25): "${query}" (${chunks.length} chunks)`];
    let totalChars = parts[0].length;
    for (const ch of chunks) {
      const block = formatChunkSnippet(ch, { compact });
      if (totalChars + block.length > 6500 && parts.length > 1) {
        parts.push('... (remaining chunks truncated; use codegraph_snippet or narrow query)');
        break;
      }
      parts.push(block);
      totalChars += block.length;
    }
    return parts.join('\n\n');
  } finally {
    db.close();
  }
}

function toolChanged(args) {
  const projectRoot = getProjectRoot(args.project_path);
  let raw = '';
  try {
    raw = execFileSync('git', ['status', '--porcelain'], {
      cwd: projectRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch (err) {
    return `Git status unavailable in "${projectRoot}": ${err.message}`;
  }

  const changedFiles = raw
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 3)
    .map((line) => {
      const status = line.slice(0, 2).trim();
      let file = line.slice(3).trim();
      if (file.includes(' -> ')) file = file.split(' -> ').pop().trim();
      return { status, file: file.replace(/^"|"$/g, '').replace(/\\/g, '/') };
    });

  if (changedFiles.length === 0) {
    return 'Working tree is clean — no modified or untracked files.';
  }

  const db = ensureIndexed(projectRoot);
  try {
    const out = [`# Changed Files (${changedFiles.length})`];
    const symStmt = db.prepare('SELECT kind, name, start_line, end_line FROM symbols WHERE file_path = ? ORDER BY start_line ASC LIMIT 12');
    const callerStmt = db.prepare('SELECT DISTINCT from_name, to_name, kind, file_path, line FROM edges WHERE to_lower = ? LIMIT 5');

    for (const item of changedFiles.slice(0, 25)) {
      out.push(`\n## [${item.status}] ${item.file}`);
      const syms = symStmt.all(item.file);
      if (syms.length === 0) {
        out.push('- (not indexed or no symbols)');
        continue;
      }
      for (const s of syms) {
        out.push(`- [${s.kind}] ${s.name} (L${s.start_line}-L${s.end_line})`);
      }
      const callers = [];
      for (const s of syms.slice(0, 3)) {
        for (const c of callerStmt.all(s.name.toLowerCase())) {
          if (c.file_path !== item.file) callers.push(c);
        }
      }
      if (callers.length > 0) {
        out.push('  External refs:');
        for (const c of callers.slice(0, 6)) {
          out.push(`  - [${c.kind}] ${c.from_name} -> ${c.to_name} (${c.file_path}:${c.line})`);
        }
      }
    }
    if (changedFiles.length > 25) {
      out.push(`\n... and ${changedFiles.length - 25} more changed files.`);
    }
    return out.join('\n');
  } finally {
    db.close();
  }
}

function toolReindex(args) {
  const projectRoot = getProjectRoot(args.project_path);
  const stats = indexProject(projectRoot, { force: Boolean(args.force) });
  lastSyncByProject.set(projectRoot, Date.now());
  return JSON.stringify(stats, null, 2);
}

const TOOLS = [
  {
    name: 'codegraph_explore',
    description:
      'PRIMARY local code-graph lookup (use BEFORE grep/read_file). Works across PHP/Laravel, Java/Spring, JS/TS/Express/Nest/Vue/Svelte, Python/FastAPI/Flask/Django, Go, Rust, C#/ASP.NET, Kotlin, Ruby/Rails, C/C++, Swift, Dart, Scala, SQL, and more. Returns matching routes, symbols, incoming references, and bounded snippets in one low-token call.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Symbol name, route, or short natural-language keywords.' },
        max_files: { type: 'number', description: 'Maximum number of files to include snippets from (default 3, max 10).' },
        compact: { type: 'boolean', description: 'Strip blank lines and comment-only lines while keeping line numbers (default true).' },
        project_path: { type: 'string', description: 'Optional absolute project path. Defaults to server --project.' },
      },
      required: ['query'],
    },
  },
  {
    name: 'codegraph_search',
    description: 'Compact index lookup for symbols and routes (returns file, line range, and signature only — minimal tokens).',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search terms.' },
        kind: { type: 'string', description: 'Optional filter: class, interface, trait, enum, record, constructor, method, function.' },
        limit: { type: 'number', description: 'Max results (default 20, max 50).' },
        project_path: { type: 'string', description: 'Optional absolute project path.' },
      },
      required: ['query'],
    },
  },
  {
    name: 'codegraph_impact',
    description: 'Trace blast radius / reverse dependencies (callers, routes, subclasses, instantiations) for a symbol.',
    inputSchema: {
      type: 'object',
      properties: {
        symbol: { type: 'string', description: 'Symbol name (e.g. UserController, sendOtp, UserController::store).' },
        depth: { type: 'number', description: 'Traversal depth 1-4 (default 2).' },
        project_path: { type: 'string', description: 'Optional absolute project path.' },
      },
      required: ['symbol'],
    },
  },
  {
    name: 'codegraph_snippet',
    description: 'Read a bounded line-numbered slice from a file inside the project (max 120 lines per call).',
    inputSchema: {
      type: 'object',
      properties: {
        file_path: { type: 'string', description: 'Project-relative file path.' },
        start_line: { type: 'number', description: '1-indexed start line.' },
        end_line: { type: 'number', description: '1-indexed end line.' },
        compact: { type: 'boolean', description: 'Strip blank/comment-only lines while keeping line numbers (default false).' },
        project_path: { type: 'string', description: 'Optional absolute project path.' },
      },
      required: ['file_path', 'start_line', 'end_line'],
    },
  },
  {
    name: 'codegraph_outline',
    description: 'Return a compact skeleton/outline of a single file (language, line count, routes, symbol signatures & line ranges — no bodies). Ideal before reading a large file.',
    inputSchema: {
      type: 'object',
      properties: {
        file_path: { type: 'string', description: 'Project-relative (or absolute) file path.' },
        project_path: { type: 'string', description: 'Optional absolute project path.' },
      },
      required: ['file_path'],
    },
  },
  {
    name: 'codegraph_rag',
    description: 'Local offline BM25 (SQLite FTS5) semantic/keyword chunk search across code bodies, comments, Blade/Vue/Svelte templates, YAML configs, and Markdown docs. Best for conceptual queries when symbol names are unknown.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Conceptual question or keywords (e.g. "otp rate limit", "traffic routing rules").' },
        limit: { type: 'number', description: 'Max chunks to return (default 6, max 12).' },
        compact: { type: 'boolean', description: 'Strip blank/comment lines while keeping line numbers (default true).' },
        project_path: { type: 'string', description: 'Optional absolute project path.' },
      },
      required: ['query'],
    },
  },
  {
    name: 'codegraph_changed',
    description: 'Inspect only git-modified/untracked files, their indexed symbols, and external callers/routes. Ultra-low token context for debugging and code review.',
    inputSchema: {
      type: 'object',
      properties: {
        project_path: { type: 'string', description: 'Optional absolute project path.' },
      },
    },
  },
  {
    name: 'codegraph_reindex',
    description: 'Incrementally (or fully with force=true) re-index the project into the local SQLite code graph.',
    inputSchema: {
      type: 'object',
      properties: {
        project_path: { type: 'string', description: 'Optional absolute project path.' },
        force: { type: 'boolean', description: 'Force full re-index even if mtime/size unchanged.' },
      },
    },
  },
];

const HANDLERS = {
  codegraph_explore: toolExplore,
  codegraph_search: toolSearch,
  codegraph_impact: toolImpact,
  codegraph_snippet: toolSnippet,
  codegraph_outline: toolOutline,
  codegraph_rag: toolRag,
  codegraph_changed: toolChanged,
  codegraph_reindex: toolReindex,
};

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

function handleRequest(req) {
  if (!req || typeof req !== 'object') return;
  const { id, method, params } = req;

  if (method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: params?.protocolVersion || '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'local-codegraph', version: '1.0.0' },
      },
    });
    return;
  }

  if (method === 'notifications/initialized' || method === 'initialized') {
    return; // notification — no response
  }

  if (method === 'ping') {
    send({ jsonrpc: '2.0', id, result: {} });
    return;
  }

  if (method === 'tools/list') {
    send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    return;
  }

  if (method === 'tools/call') {
    const toolName = params?.name;
    const handler = HANDLERS[toolName];
    if (!handler) {
      send({
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Unknown tool: ${toolName}` },
      });
      return;
    }
    try {
      const text = handler(params?.arguments || {});
      send({
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text }] },
      });
    } catch (err) {
      send({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: `Error: ${err.message}` }],
          isError: true,
        },
      });
    }
    return;
  }

  if (id !== undefined) {
    send({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const req = JSON.parse(trimmed);
    handleRequest(req);
  } catch (err) {
    process.stderr.write(`[local-codegraph] invalid JSON: ${err.message}\n`);
  }
});
