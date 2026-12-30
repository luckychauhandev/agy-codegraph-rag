import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

function loadGitignoreMatchers(rootDir) {
  const giPath = path.join(rootDir, '.gitignore');
  if (!fs.existsSync(giPath)) return [];
  let content;
  try {
    content = fs.readFileSync(giPath, 'utf8');
  } catch {
    return [];
  }
  const regexes = [];
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('!')) continue;
    const isDirOnly = line.endsWith('/');
    let pat = line.replace(/^\/+/, '').replace(/\/+$/, '');
    if (!pat) continue;
    // Convert simple gitignore glob to regex
    pat = pat
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*\*/g, '___GLOBSTAR___')
      .replace(/\*/g, '[^/]*')
      .replace(/\?/g, '[^/]')
      .replace(/___GLOBSTAR___/g, '.*');
    const prefix = line.startsWith('/') ? '^' : '(^|/)';
    const suffix = isDirOnly ? '(/|$)' : '(/|$)';
    try {
      regexes.push(new RegExp(`${prefix}${pat}${suffix}`, 'i'));
    } catch {
      // ignore invalid pattern
    }
  }
  return regexes;
}

const IGNORE_FILENAMES = new Set([
  'composer.lock',
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lockb',
  'poetry.lock',
  'cargo.lock',
]);

function isMinifiedOrGenerated(relPath) {
  const lower = relPath.toLowerCase();
  const base = path.posix.basename(lower);
  if (IGNORE_FILENAMES.has(base)) return true;
  if (base === '.env' || (base.startsWith('.env.') && base !== '.env.example')) return true;
  if (lower.endsWith('.min.js') || lower.endsWith('.min.css') || lower.endsWith('.bundle.js')) return true;
  if (lower.endsWith('.map') || lower.endsWith('.d.ts') || lower.endsWith('.generated.ts')) return true;
  return false;
}

const DEFAULT_IGNORE_DIRS = new Set([
  '.git',
  '.svn',
  '.hg',
  'node_modules',
  'vendor',
  'storage',
  'bootstrap/cache',
  '.data',
  'dist',
  'build',
  '.next',
  '.cache',
  '__pycache__',
  '.venv',
  'venv',
  'target',
  '.gradle',
  '.idea',
  '.vscode',
  'obj',
  'pods',
  'coverage',
  'out',
  '.dart_tool',
  '.mypy_cache',
  '.pytest_cache',
]);

const EXT_TO_LANG = new Map([
  // PHP / Laravel / Symfony / WordPress
  ['.php', 'php'],
  // JavaScript / TypeScript / React / Vue / Svelte / Next / Nest / Express
  ['.js', 'js'],
  ['.mjs', 'js'],
  ['.cjs', 'js'],
  ['.jsx', 'js'],
  ['.ts', 'ts'],
  ['.mts', 'ts'],
  ['.cts', 'ts'],
  ['.tsx', 'ts'],
  ['.vue', 'js'],
  ['.svelte', 'js'],
  // Python / Django / Flask / FastAPI
  ['.py', 'py'],
  // Java / Spring / Quarkus / Android
  ['.java', 'java'],
  // Kotlin / Ktor / Spring / Android
  ['.kt', 'kotlin'],
  ['.kts', 'kotlin'],
  // Go / Gin / Chi / Fiber / Echo / net/http
  ['.go', 'go'],
  // Rust / Actix / Axum / Rocket
  ['.rs', 'rust'],
  // C# / .NET / ASP.NET
  ['.cs', 'csharp'],
  // C / C++
  ['.c', 'c'],
  ['.h', 'c'],
  ['.cpp', 'cpp'],
  ['.cc', 'cpp'],
  ['.cxx', 'cpp'],
  ['.hpp', 'cpp'],
  // Ruby / Rails / Sinatra
  ['.rb', 'ruby'],
  // Swift / iOS / Vapor
  ['.swift', 'swift'],
  // Dart / Flutter
  ['.dart', 'dart'],
  // Scala
  ['.scala', 'scala'],
  // SQL
  ['.sql', 'sql'],
  // CSS / SCSS / SASS / LESS
  ['.css', 'css'],
  ['.scss', 'css'],
  ['.sass', 'css'],
  ['.less', 'css'],
  // HTML / Templates
  ['.html', 'html'],
  ['.htm', 'html'],
  // Shell / PowerShell / Docs / Configs (chunk-indexed for RAG)
  ['.sh', 'generic'],
  ['.ps1', 'generic'],
  ['.lua', 'generic'],
  ['.ex', 'generic'],
  ['.exs', 'generic'],
  ['.md', 'doc'],
  ['.mdx', 'doc'],
  ['.yaml', 'config'],
  ['.yml', 'config'],
]);

function classifyFile(relPath, giMatchers) {
  if (isMinifiedOrGenerated(relPath)) return null;
  if (relPath.startsWith('tools/codegraph/.data/')) return null;
  const parts = relPath.split('/');
  if (parts.some((seg) => DEFAULT_IGNORE_DIRS.has(seg))) return null;
  if (giMatchers && giMatchers.some((re) => re.test(relPath))) return null;
  if (relPath.toLowerCase().endsWith('.blade.php')) return 'blade';
  const ext = path.extname(relPath).toLowerCase();
  return EXT_TO_LANG.get(ext) || null;
}

const MAX_FILE_BYTES = 512 * 1024; // 512 KB

const PLUGIN_DATA_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '.data');

export function getDefaultDbPath(projectPath) {
  const abs = path.resolve(projectPath).toLowerCase();
  const slug = path.basename(abs).replace(/[^a-z0-9_-]/g, '-').slice(0, 32) || 'repo';
  const hash = crypto.createHash('sha1').update(abs).digest('hex').slice(0, 12);
  fs.mkdirSync(PLUGIN_DATA_DIR, { recursive: true });
  return path.join(PLUGIN_DATA_DIR, `${slug}-${hash}.db`);
}

export function openDb(dbPath) {
  const dir = path.dirname(dbPath);
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS files (
      path TEXT PRIMARY KEY,
      mtime_ms INTEGER NOT NULL,
      size INTEGER NOT NULL,
      language TEXT NOT NULL,
      lines INTEGER NOT NULL,
      hash TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS symbols (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      name_lower TEXT NOT NULL,
      qualified_name TEXT NOT NULL,
      qualified_lower TEXT NOT NULL,
      kind TEXT NOT NULL,
      file_path TEXT NOT NULL,
      start_line INTEGER NOT NULL,
      end_line INTEGER NOT NULL,
      signature TEXT NOT NULL,
      container TEXT,
      FOREIGN KEY (file_path) REFERENCES files(path) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS edges (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      from_symbol_id INTEGER,
      from_name TEXT NOT NULL,
      to_name TEXT NOT NULL,
      to_lower TEXT NOT NULL,
      kind TEXT NOT NULL,
      file_path TEXT NOT NULL,
      line INTEGER NOT NULL,
      FOREIGN KEY (file_path) REFERENCES files(path) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS routes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      method TEXT NOT NULL,
      uri TEXT NOT NULL,
      uri_lower TEXT NOT NULL,
      action TEXT NOT NULL,
      action_lower TEXT NOT NULL,
      file_path TEXT NOT NULL,
      line INTEGER NOT NULL,
      FOREIGN KEY (file_path) REFERENCES files(path) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_symbols_name_lower ON symbols(name_lower);
    CREATE INDEX IF NOT EXISTS idx_symbols_qualified_lower ON symbols(qualified_lower);
    CREATE INDEX IF NOT EXISTS idx_symbols_file ON symbols(file_path);
    CREATE INDEX IF NOT EXISTS idx_symbols_kind ON symbols(kind);
    CREATE INDEX IF NOT EXISTS idx_edges_to_lower ON edges(to_lower);
    CREATE INDEX IF NOT EXISTS idx_edges_from_symbol ON edges(from_symbol_id);
    CREATE INDEX IF NOT EXISTS idx_edges_file ON edges(file_path);
    CREATE INDEX IF NOT EXISTS idx_routes_uri_lower ON routes(uri_lower);
    CREATE INDEX IF NOT EXISTS idx_routes_action_lower ON routes(action_lower);

    CREATE TABLE IF NOT EXISTS resolved_imports (
      from_file TEXT NOT NULL,
      to_file TEXT NOT NULL,
      symbol_name TEXT NOT NULL,
      PRIMARY KEY (from_file, to_file, symbol_name),
      FOREIGN KEY (from_file) REFERENCES files(path) ON DELETE CASCADE,
      FOREIGN KEY (to_file) REFERENCES files(path) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_resolved_imports_from ON resolved_imports(from_file);
    CREATE INDEX IF NOT EXISTS idx_resolved_imports_to ON resolved_imports(to_file);

    CREATE TABLE IF NOT EXISTS chunks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      file_path TEXT NOT NULL,
      start_line INTEGER NOT NULL,
      end_line INTEGER NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      FOREIGN KEY (file_path) REFERENCES files(path) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_chunks_file ON chunks(file_path);

    CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
      file_path,
      title,
      search_text,
      tokenize='porter unicode61'
    );
  `);
  return db;
}

function shouldIgnoreDir(relPath, name) {
  if (DEFAULT_IGNORE_DIRS.has(name)) return true;
  if (DEFAULT_IGNORE_DIRS.has(relPath.replace(/\\/g, '/'))) return true;
  return false;
}

function walkFiles(rootDir, currentDir = rootDir, out = [], giMatchers = null) {
  const matchers = giMatchers || loadGitignoreMatchers(rootDir);
  let entries;
  try {
    entries = fs.readdirSync(currentDir, { withFileTypes: true });
  } catch {
    return out;
  }

  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    const relPath = path.relative(rootDir, fullPath).replace(/\\/g, '/');

    if (entry.isDirectory()) {
      if (shouldIgnoreDir(relPath, entry.name)) continue;
      if (matchers.some((re) => re.test(relPath + '/'))) continue;
      walkFiles(rootDir, fullPath, out, matchers);
    } else if (entry.isFile()) {
      const lang = classifyFile(relPath, matchers);
      if (!lang) continue;
      out.push({ fullPath, relPath, lang });
    }
  }
  return out;
}

/**
 * Find the closing brace line for a block starting at/after startLine (1-indexed).
 * Handles single/double-quoted strings, line comments, and block comments.
 */
function findBlockEndLine(lines, startLineIdx) {
  let depth = 0;
  let opened = false;
  let inSingle = false;
  let inDouble = false;
  let inBlockComment = false;
  let inTemplate = false;

  for (let i = startLineIdx; i < lines.length; i++) {
    const line = lines[i];
    for (let j = 0; j < line.length; j++) {
      const ch = line[j];
      const next = line[j + 1];

      if (inBlockComment) {
        if (ch === '*' && next === '/') {
          inBlockComment = false;
          j++;
        }
        continue;
      }
      if (inSingle) {
        if (ch === '\\') { j++; continue; }
        if (ch === "'") inSingle = false;
        continue;
      }
      if (inDouble) {
        if (ch === '\\') { j++; continue; }
        if (ch === '"') inDouble = false;
        continue;
      }
      if (inTemplate) {
        if (ch === '\\') { j++; continue; }
        if (ch === '`') inTemplate = false;
        continue;
      }

      if (ch === '/' && next === '/') break;
      if (ch === '#' && line[j - 1] !== '[') break; // PHP line comment (ignore #[Attr])
      if (ch === '/' && next === '*') {
        inBlockComment = true;
        j++;
        continue;
      }
      if (ch === "'") { inSingle = true; continue; }
      if (ch === '"') { inDouble = true; continue; }
      if (ch === '`') { inTemplate = true; continue; }

      if (ch === '{') {
        depth++;
        opened = true;
      } else if (ch === '}') {
        depth--;
        if (opened && depth <= 0) {
          return i + 1; // 1-indexed
        }
      } else if (ch === ';' && !opened) {
        // Abstract/interface method declaration without body
        return i + 1;
      }
    }
  }
  return Math.min(lines.length, startLineIdx + 40);
}

function findPythonBlockEndLine(lines, startLineIdx) {
  const baseIndent = lines[startLineIdx].match(/^\s*/)[0].length;
  let lastNonEmpty = startLineIdx;
  for (let i = startLineIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === '' || line.trim().startsWith('#')) continue;
    const indent = line.match(/^\s*/)[0].length;
    if (indent <= baseIndent) break;
    lastNonEmpty = i;
  }
  return lastNonEmpty + 1;
}

const SKIP_CALL_NAMES = new Set([
  'if', 'for', 'foreach', 'while', 'switch', 'match', 'catch', 'return', 'echo',
  'print', 'isset', 'empty', 'unset', 'array', 'list', 'die', 'exit', 'eval',
  'require', 'require_once', 'include', 'include_once', 'function', 'fn', 'class',
  'new', 'typeof', 'instanceof', 'await', 'super', 'this', 'self', 'static',
  'parent', 'def', 'elif', 'except', 'with', 'assert', 'pass', 'lambda', 'yield',
  'count', 'strlen', 'trim', 'explode', 'implode', 'substr', 'strpos', 'str_replace',
  'array_map', 'array_filter', 'array_merge', 'in_array', 'is_array', 'is_null',
  'is_string', 'json_encode', 'json_decode', 'sprintf', 'strtolower', 'strtoupper',
  'intval', 'floatval', 'boolval', 'max', 'min', 'abs', 'round', 'len', 'str', 'int',
  'float', 'bool', 'dict', 'set', 'tuple', 'range', 'console', 'log', 'warn', 'error',
]);

function extractLineCalls(line) {
  const calls = [];
  let m;

  // Static calls: ClassName::method(
  const staticRe = /\b([A-Z][A-Za-z0-9_]*)::([A-Za-z_][A-Za-z0-9_]*)\s*\(/g;
  while ((m = staticRe.exec(line)) !== null) {
    calls.push({ to: `${m[1]}::${m[2]}`, kind: 'calls' });
    calls.push({ to: m[1], kind: 'calls' });
  }

  // Instance/method calls: ->method( or .method(
  const methodRe = /(?:->|\.)([A-Za-z_][A-Za-z0-9_]*)\s*\(/g;
  while ((m = methodRe.exec(line)) !== null) {
    const name = m[1];
    if (!SKIP_CALL_NAMES.has(name.toLowerCase()) && name.length > 2) {
      calls.push({ to: name, kind: 'calls' });
    }
  }

  // Instantiations: new ClassName(
  const newRe = /\bnew\s+\\?([A-Z][A-Za-z0-9_\\]*)\s*\(/g;
  while ((m = newRe.exec(line)) !== null) {
    const parts = m[1].split('\\');
    calls.push({ to: parts[parts.length - 1], kind: 'instantiates' });
  }

  return calls;
}

function parsePhp(content, relPath) {
  const lines = content.split(/\r?\n/);
  const symbols = [];
  const edges = [];
  const routes = [];

  let namespace = '';
  let currentContainer = null; // { name, qualified, endLine, symbolId }
  let currentMethod = null; // { name, endLine }

  const classRe = /^\s*(?:(?:abstract|final|readonly)\s+)?(class|interface|trait|enum)\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s+extends\s+([^{;\s]+))?(?:\s+implements\s+([^{;]+))?/;
  const fnRe = /^\s*(?:(?:public|protected|private|static|abstract|final)\s+)*function\s+&?([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)?/;
  const nsRe = /^\s*namespace\s+([A-Za-z0-9_\\]+)\s*;/;
  const useRe = /^\s*use\s+(?:function\s+|const\s+)?\\?([A-Za-z0-9_\\]+)(?:\s+as\s+([A-Za-z0-9_]+))?\s*;/;
  const routeRe = /Route::(get|post|put|patch|delete|any|options|match|resource|apiResource)\s*\(\s*(['"`])([^'"`]+)\2(?:\s*,\s*(.+?))?(?:\)\s*;|\)\s*->)/;
  const tablePropRe = /^\s*(?:protected|public)\s+\$table\s*=\s*['"]([A-Za-z0-9_]+)['"]\s*;/;
  const schemaTableRe = /Schema::(?:create|table|dropIfExists|drop|rename)\s*\(\s*['"]([A-Za-z0-9_]+)['"]/;
  const eloquentRelRe = /\$(?:this)->(hasMany|hasOne|belongsTo|belongsToMany|morphMany|morphOne|morphToMany)\s*\(\s*([A-Za-z0-9_\\]+)::class/;

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const raw = lines[i];
    const trimmed = raw.trim();

    if (trimmed === '' || trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) {
      continue;
    }

    // Pop expired container / method scopes
    if (currentMethod && lineNum > currentMethod.endLine) currentMethod = null;
    if (currentContainer && lineNum > currentContainer.endLine) currentContainer = null;

    const nsMatch = raw.match(nsRe);
    if (nsMatch) {
      namespace = nsMatch[1];
      continue;
    }

    const useMatch = raw.match(useRe);
    if (useMatch) {
      const fullTarget = useMatch[1];
      const parts = fullTarget.split('\\');
      const shortName = useMatch[2] || parts[parts.length - 1];
      edges.push({
        from_name: currentContainer ? currentContainer.name : relPath,
        to_name: currentContainer ? shortName : fullTarget,
        kind: currentContainer ? 'uses_trait' : 'imports',
        line: lineNum,
      });
      continue;
    }

    // Class / interface / trait / enum
    const classMatch = raw.match(classRe);
    if (classMatch) {
      const kind = classMatch[1];
      const name = classMatch[2];
      const extendsTarget = classMatch[3];
      const implementsList = classMatch[4];
      const endLine = findBlockEndLine(lines, i);
      const qualified = namespace ? `${namespace}\\${name}` : name;

      symbols.push({
        name,
        qualified_name: qualified,
        kind,
        start_line: lineNum,
        end_line: endLine,
        signature: trimmed.replace(/\s*\{$/, ''),
        container: namespace || null,
      });

      currentContainer = { name, qualified, endLine };
      currentMethod = null;

      if (extendsTarget) {
        const clean = extendsTarget.split('\\').pop().replace(/,$/, '');
        edges.push({ from_name: name, to_name: clean, kind: 'extends', line: lineNum });
      }
      if (implementsList) {
        for (const item of implementsList.split(',')) {
          const clean = item.trim().split('\\').pop();
          if (clean) edges.push({ from_name: name, to_name: clean, kind: 'implements', line: lineNum });
        }
      }
      continue;
    }

    // Method / function
    const fnMatch = raw.match(fnRe);
    if (fnMatch) {
      const name = fnMatch[1];
      const endLine = findBlockEndLine(lines, i);
      const containerName = currentContainer ? currentContainer.name : null;
      const qualified = containerName
        ? `${currentContainer.qualified}::${name}`
        : (namespace ? `${namespace}\\${name}` : name);
      const sig = trimmed.replace(/\s*\{$/, '').slice(0, 180);

      symbols.push({
        name,
        qualified_name: qualified,
        kind: containerName ? 'method' : 'function',
        start_line: lineNum,
        end_line: endLine,
        signature: sig,
        container: containerName,
      });

      currentMethod = { name: containerName ? `${containerName}::${name}` : name, endLine };
      continue;
    }

    // Laravel routes
    const routeMatch = raw.match(routeRe);
    if (routeMatch) {
      const method = routeMatch[1].toUpperCase();
      const uri = routeMatch[3];
      const actionRaw = (routeMatch[4] || '').trim().slice(0, 160);
      routes.push({ method, uri, action: actionRaw, line: lineNum });

      // Link route to referenced controller/method
      const ctrlMatch = actionRaw.match(/([A-Za-z0-9_\\]+)::class(?:\s*,\s*['"]([A-Za-z0-9_]+)['"])?/);
      if (ctrlMatch) {
        const ctrlName = ctrlMatch[1].split('\\').pop();
        edges.push({
          from_name: `ROUTE ${method} ${uri}`,
          to_name: ctrlMatch[2] ? `${ctrlName}::${ctrlMatch[2]}` : ctrlName,
          kind: 'route',
          line: lineNum,
        });
        edges.push({
          from_name: `ROUTE ${method} ${uri}`,
          to_name: ctrlName,
          kind: 'route',
          line: lineNum,
        });
      }
    }

    // DB table & Eloquent relationship edges
    const tp = raw.match(tablePropRe);
    if (tp && currentContainer) {
      edges.push({ from_name: currentContainer.name, to_name: tp[1], kind: 'db_table', line: lineNum });
    }
    const st = raw.match(schemaTableRe);
    if (st) {
      const fromScope = currentMethod ? currentMethod.name : (currentContainer ? currentContainer.name : relPath);
      edges.push({ from_name: fromScope, to_name: st[1], kind: 'db_table', line: lineNum });
    }
    const er = raw.match(eloquentRelRe);
    if (er && currentContainer) {
      const targetModel = er[2].split('\\').pop();
      const relScope = currentMethod ? currentMethod.name : currentContainer.name;
      edges.push({ from_name: relScope, to_name: targetModel, kind: `db_${er[1]}`, line: lineNum });
    }

    // Extract calls inside scope
    const fromScope = currentMethod
      ? currentMethod.name
      : (currentContainer ? currentContainer.name : relPath);
    for (const c of extractLineCalls(raw)) {
      edges.push({ from_name: fromScope, to_name: c.to, kind: c.kind, line: lineNum });
    }
  }

  return { symbols, edges, routes };
}

function inferNextJsRoutes(relPath, content) {
  const routes = [];
  const norm = relPath.replace(/\\/g, '/');
  // Next.js App Router: app/**/page.(tsx|jsx|ts|js) or src/app/**/page.*
  const appPage = norm.match(/^(?:src\/)?app\/(?:(.*)\/)?page\.(?:tsx|jsx|ts|js)$/i);
  if (appPage) {
    const segs = (appPage[1] || '')
      .split('/')
      .filter((s) => s && !/^\([^)]+\)$/.test(s)) // strip (route-groups)
      .join('/');
    routes.push({ method: 'PAGE', uri: '/' + segs, action: norm, line: 1 });
  }
  // Next.js App Router API route handlers: app/**/route.(ts|js)
  const appApi = norm.match(/^(?:src\/)?app\/(?:(.*)\/)?route\.(?:tsx|jsx|ts|js)$/i);
  if (appApi) {
    const segs = (appApi[1] || '').split('/').filter((s) => s && !/^\([^)]+\)$/.test(s)).join('/');
    const uri = '/' + segs;
    const handlerRe = /export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g;
    let m;
    while ((m = handlerRe.exec(content)) !== null) {
      const line = content.slice(0, m.index).split(/\r?\n/).length;
      routes.push({ method: m[1], uri, action: `${norm}#${m[1]}`, line });
    }
  }
  // Next.js Pages Router: pages/**/*.tsx (excluding _app, _document, _error)
  const pagesRoute = norm.match(/^(?:src\/)?pages\/(.+)\.(?:tsx|jsx|ts|js)$/i);
  if (pagesRoute) {
    const rawSeg = pagesRoute[1];
    const base = path.posix.basename(rawSeg);
    if (!base.startsWith('_')) {
      let uri = '/' + rawSeg.replace(/(?:^|\/)index$/i, '');
      if (uri === '') uri = '/';
      const method = rawSeg.startsWith('api/') ? 'API' : 'PAGE';
      routes.push({ method, uri, action: norm, line: 1 });
    }
  }
  return routes;
}

function parseJsTs(content, relPath) {
  const lines = content.split(/\r?\n/);
  const symbols = [];
  const edges = [];
  const routes = inferNextJsRoutes(relPath, content);

  let currentContainer = null;
  let currentFn = null;
  let pendingRoute = null;
  let controllerPrefix = '';
  let pendingAngularMeta = null; // { kind, selector }

  const classRe = /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][A-Za-z0-9_$]*)(?:\s+extends\s+([A-Za-z0-9_$.]+))?(?:\s+implements\s+([^{]+))?/;
  const fnRe = /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\*?\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/;
  const arrowRe = /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(?:async\s+)?(?:(?:React\.)?(?:memo|forwardRef)\s*\(\s*)?(?:function\s*\(|\([^)]*\)\s*=>|[A-Za-z_$][A-Za-z0-9_$]*\s*=>)/;
  const tsTypeRe = /^\s*(?:export\s+)?(interface|type|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)/;
  const importRe = /^\s*import\s+.*?\s+from\s+['"]([^'"]+)['"]/;
  const sideImportRe = /^\s*import\s+['"]([^'"]+)['"]/;
  const requireRe = /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/;
  const expressRouteRe = /\b(?:app|router|route|server|fastify)\.(get|post|put|patch|delete|all|use)\s*\(\s*['"`]([^'"`]+)['"`]/i;
  const nestCtrlRe = /@Controller\s*\(\s*['"`]([^'"`]*)['"`]\s*\)/;
  const nestRouteRe = /@(Get|Post|Put|Patch|Delete|All)\s*\(\s*(?:['"`]([^'"`]*)['"`])?\s*\)/;
  const ngDecoratorRe = /@(Component|Directive|Pipe|Injectable|NgModule)\s*\(/;
  const ngSelectorRe = /selector\s*:\s*['"`]([^'"`]+)['"`]/;
  const ngAssetUrlRe = /(?:templateUrl|styleUrl)\s*:\s*['"`]([^'"`]+)['"`]|styleUrls\s*:\s*\[([^\]]+)\]/;
  const ngRouteRe = /path\s*:\s*['"`]([^'"`]*)['"`][^}\n]*?(?:component\s*:\s*([A-Za-z0-9_]+)|loadComponent\s*:[^'"`]*['"`]([^'"`]+)['"`])/;
  const jsxTagRe = /<([A-Z][A-Za-z0-9_.]*)\b/g;

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const raw = lines[i];
    const trimmed = raw.trim();
    if (trimmed === '' || trimmed.startsWith('//') || trimmed.startsWith('*')) continue;

    if (currentFn && lineNum > currentFn.endLine) currentFn = null;
    if (currentContainer && lineNum > currentContainer.endLine) {
      currentContainer = null;
      controllerPrefix = '';
    }

    const nc = raw.match(nestCtrlRe);
    if (nc) { controllerPrefix = nc[1] || ''; continue; }
    const nr = raw.match(nestRouteRe);
    if (nr) { pendingRoute = { method: nr[1].toUpperCase(), path: nr[2] || '', line: lineNum }; continue; }

    // Angular decorators, selectors, templateUrl/styleUrls, and Angular Router paths
    const ngDec = raw.match(ngDecoratorRe);
    if (ngDec) {
      pendingAngularMeta = { kind: ngDec[1].toLowerCase(), selector: null };
    }
    const ngSel = raw.match(ngSelectorRe);
    if (ngSel && pendingAngularMeta) {
      pendingAngularMeta.selector = ngSel[1].trim();
    }
    const ngAsset = raw.match(ngAssetUrlRe);
    if (ngAsset) {
      const urls = ngAsset[1]
        ? [ngAsset[1]]
        : ngAsset[2].split(',').map((u) => u.trim().replace(/^['"`]|['"`]$/g, '')).filter(Boolean);
      for (const u of urls) {
        edges.push({ from_name: relPath, to_name: u, kind: 'imports', line: lineNum });
      }
    }
    const ngRt = raw.match(ngRouteRe);
    if (ngRt) {
      const target = ngRt[2] || ngRt[3] || '';
      const uri = '/' + ngRt[1].replace(/^\/+/, '');
      routes.push({ method: 'PAGE', uri, action: target, line: lineNum });
      if (ngRt[2]) edges.push({ from_name: `PAGE ${uri}`, to_name: ngRt[2], kind: 'route', line: lineNum });
    }

    const er = raw.match(expressRouteRe);
    if (er) {
      const m = er[1].toUpperCase();
      routes.push({ method: m === 'ALL' ? 'ANY' : m, uri: er[2], action: trimmed.slice(0, 120), line: lineNum });
    }

    const imp = raw.match(importRe) || raw.match(sideImportRe);
    if (imp) {
      edges.push({ from_name: relPath, to_name: imp[1], kind: 'imports', line: lineNum });
      continue;
    }
    const req = raw.match(requireRe);
    if (req) {
      edges.push({ from_name: relPath, to_name: req[1], kind: 'imports', line: lineNum });
    }

    const cm = raw.match(classRe);
    if (cm) {
      const name = cm[1];
      const endLine = findBlockEndLine(lines, i);
      symbols.push({
        name,
        qualified_name: name,
        kind: pendingAngularMeta ? pendingAngularMeta.kind : 'class',
        start_line: lineNum,
        end_line: endLine,
        signature: trimmed.replace(/\s*\{$/, '').slice(0, 180),
        container: null,
      });
      if (pendingAngularMeta?.selector) {
        symbols.push({
          name: pendingAngularMeta.selector,
          qualified_name: `${name} <${pendingAngularMeta.selector}>`,
          kind: 'selector',
          start_line: lineNum,
          end_line: lineNum,
          signature: `selector: '${pendingAngularMeta.selector}' (${name})`,
          container: name,
        });
      }
      pendingAngularMeta = null;
      currentContainer = { name, endLine };
      if (cm[2]) edges.push({ from_name: name, to_name: cm[2], kind: 'extends', line: lineNum });
      if (cm[3]) {
        for (const iface of cm[3].split(',')) {
          const clean = iface.trim().replace(/<.*$/, '');
          if (clean) edges.push({ from_name: name, to_name: clean, kind: 'implements', line: lineNum });
        }
      }
      continue;
    }

    const tm = raw.match(tsTypeRe);
    if (tm) {
      const endLine = findBlockEndLine(lines, i);
      symbols.push({
        name: tm[2],
        qualified_name: tm[2],
        kind: tm[1],
        start_line: lineNum,
        end_line: endLine,
        signature: trimmed.replace(/\s*\{$/, '').slice(0, 180),
        container: null,
      });
      continue;
    }

    const fm = raw.match(fnRe) || raw.match(arrowRe);
    if (fm) {
      const name = fm[1];
      const endLine = findBlockEndLine(lines, i);
      const container = currentContainer ? currentContainer.name : null;
      const isComponent = !container && /^[A-Z]/.test(name);
      symbols.push({
        name,
        qualified_name: container ? `${container}.${name}` : name,
        kind: container ? 'method' : (isComponent ? 'component' : 'function'),
        start_line: lineNum,
        end_line: endLine,
        signature: trimmed.replace(/\s*\{$/, '').slice(0, 180),
        container,
      });
      if (pendingRoute) {
        const uri = `${controllerPrefix}/${pendingRoute.path}`.replace(/\/+/g, '/') || '/';
        routes.push({ method: pendingRoute.method, uri, action: container ? `${container}.${name}` : name, line: pendingRoute.line });
        pendingRoute = null;
      }
      currentFn = { name: container ? `${container}.${name}` : name, endLine };
      continue;
    }

    const fromScope = currentFn ? currentFn.name : (currentContainer ? currentContainer.name : relPath);
    for (const c of extractLineCalls(raw)) {
      edges.push({ from_name: fromScope, to_name: c.to, kind: c.kind, line: lineNum });
    }
    let jm;
    jsxTagRe.lastIndex = 0;
    while ((jm = jsxTagRe.exec(raw)) !== null) {
      const tag = jm[1].split('.')[0];
      edges.push({ from_name: fromScope, to_name: tag, kind: 'uses_component', line: lineNum });
    }
  }

  return { symbols, edges, routes };
}

function parsePython(content, relPath) {
  const lines = content.split(/\r?\n/);
  const symbols = [];
  const edges = [];

  const routes = [];
  let currentClass = null;
  let currentFn = null;
  let pendingRoute = null;

  const classRe = /^(\s*)class\s+([A-Za-z_][A-Za-z0-9_]*)(?:\(([^)]*)\))?:/;
  const defRe = /^(\s*)(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/;
  const importRe = /^\s*(?:from\s+([A-Za-z0-9_.]+)\s+)?import\s+([A-Za-z0-9_.,\s*]+)/;
  const pyRouteRe = /^\s*@(?:app|router|bp|blueprint)\.(get|post|put|patch|delete|route)\s*\(\s*['"]([^'"]+)['"]/i;
  const djangoPathRe = /\b(?:path|re_path)\s*\(\s*['"]([^'"]+)['"]\s*,\s*([A-Za-z0-9_.]+)/;

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const raw = lines[i];
    const trimmed = raw.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;

    if (currentFn && lineNum > currentFn.endLine) currentFn = null;
    if (currentClass && lineNum > currentClass.endLine) currentClass = null;

    const pr = raw.match(pyRouteRe);
    if (pr) {
      pendingRoute = { method: pr[1].toUpperCase() === 'ROUTE' ? 'ANY' : pr[1].toUpperCase(), uri: pr[2], line: lineNum };
      continue;
    }

    const dp = raw.match(djangoPathRe);
    if (dp) {
      routes.push({ method: 'ANY', uri: dp[1], action: dp[2], line: lineNum });
      edges.push({ from_name: `ROUTE ANY ${dp[1]}`, to_name: dp[2], kind: 'route', line: lineNum });
    }

    const imp = raw.match(importRe);
    if (imp) {
      edges.push({ from_name: relPath, to_name: (imp[1] || imp[2]).trim(), kind: 'imports', line: lineNum });
      continue;
    }

    const cm = raw.match(classRe);
    if (cm) {
      const name = cm[2];
      const endLine = findPythonBlockEndLine(lines, i);
      symbols.push({
        name,
        qualified_name: name,
        kind: 'class',
        start_line: lineNum,
        end_line: endLine,
        signature: trimmed.slice(0, 180),
        container: null,
      });
      currentClass = { name, endLine };
      if (cm[3]) {
        for (const base of cm[3].split(',')) {
          const clean = base.trim();
          if (clean) edges.push({ from_name: name, to_name: clean, kind: 'extends', line: lineNum });
        }
      }
      continue;
    }

    const dm = raw.match(defRe);
    if (dm) {
      const name = dm[2];
      const indent = dm[1].length;
      const endLine = findPythonBlockEndLine(lines, i);
      const container = currentClass && indent > 0 ? currentClass.name : null;
      const qualified = container ? `${container}.${name}` : name;
      symbols.push({
        name,
        qualified_name: qualified,
        kind: container ? 'method' : 'function',
        start_line: lineNum,
        end_line: endLine,
        signature: trimmed.slice(0, 180),
        container,
      });
      if (pendingRoute) {
        routes.push({ method: pendingRoute.method, uri: pendingRoute.uri, action: qualified, line: pendingRoute.line });
        edges.push({ from_name: `ROUTE ${pendingRoute.method} ${pendingRoute.uri}`, to_name: qualified, kind: 'route', line: pendingRoute.line });
        pendingRoute = null;
      }
      currentFn = { name: qualified, endLine };
      continue;
    }

    const fromScope = currentFn ? currentFn.name : (currentClass ? currentClass.name : relPath);
    for (const c of extractLineCalls(raw)) {
      edges.push({ from_name: fromScope, to_name: c.to, kind: c.kind, line: lineNum });
    }
  }

  return { symbols, edges, routes };
}

function parseJava(content, relPath) {
  const lines = content.split(/\r?\n/);
  const symbols = [];
  const edges = [];
  const routes = [];

  let pkg = '';
  let currentContainer = null; // { name, qualified, endLine, baseRoute }
  let currentMethod = null; // { name, endLine }
  let pendingRoute = null; // { method, path, line }

  const pkgRe = /^\s*package\s+([A-Za-z0-9_.]+)\s*;/;
  const importRe = /^\s*import\s+(?:static\s+)?([A-Za-z0-9_.*]+)\s*;/;
  const typeRe = /^\s*(?:(?:public|protected|private|abstract|final|static|sealed|non-sealed)\s+)*(class|interface|enum|record|@interface)\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s*<[^>]*>)?(?:\s*\([^)]*\))?(?:\s+extends\s+([A-Za-z0-9_.,<>\s]+?))?(?:\s+implements\s+([A-Za-z0-9_.,<>\s]+?))?(?:\s+permits\s+[^{]+)?\s*\{?/;
  const methodRe = /^\s*(?:(?:public|protected|private|static|final|abstract|synchronized|native|default|strictfp)\s+)*(?:<[^>]+>\s+)?(?:[A-Za-z_][A-Za-z0-9_<>\[\].,?\s]*?\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)\s*(?:throws\s+[^{;]+)?\s*[{;]/;
  const springMapRe = /@(Get|Post|Put|Patch|Delete|Request)Mapping\s*(?:\(\s*(?:value\s*=\s*|path\s*=\s*)?(?:\{\s*)?["']([^"']*)["'])?/;
  const jpaTableRe = /@Table\s*\(\s*[^)]*name\s*=\s*["']([^"']+)["']/;
  const jpaRelRe = /@(OneToMany|ManyToOne|OneToOne|ManyToMany)\b/;
  let pendingJpaTable = null;
  let pendingJpaRel = false;
  const javaSkipMethodNames = new Set([
    'if', 'for', 'while', 'switch', 'catch', 'synchronized', 'return', 'throw', 'new', 'super', 'this',
  ]);

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const raw = lines[i];
    const trimmed = raw.trim();

    if (trimmed === '' || trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) {
      continue;
    }

    if (currentMethod && lineNum > currentMethod.endLine) currentMethod = null;
    if (currentContainer && lineNum > currentContainer.endLine) currentContainer = null;

    const pm = raw.match(pkgRe);
    if (pm) {
      pkg = pm[1];
      continue;
    }

    const im = raw.match(importRe);
    if (im) {
      edges.push({ from_name: relPath, to_name: im[1], kind: 'imports', line: lineNum });
      continue;
    }

    // Spring mapping annotations
    const sm = raw.match(springMapRe);
    if (sm) {
      const verb = sm[1].toUpperCase();
      const mapPath = sm[2] || '';
      pendingRoute = { method: verb === 'REQUEST' ? 'ANY' : verb, path: mapPath, line: lineNum };
      continue;
    }

    // JPA @Table & relationship annotations
    const jt = raw.match(jpaTableRe);
    if (jt) { pendingJpaTable = jt[1]; continue; }
    if (jpaRelRe.test(raw)) { pendingJpaRel = true; continue; }

    // Skip standalone annotations (e.g. @Override, @Service)
    if (trimmed.startsWith('@') && !trimmed.startsWith('@interface')) {
      continue;
    }

    // class / interface / enum / record / @interface
    const tm = raw.match(typeRe);
    if (tm && !trimmed.endsWith(';')) {
      const kind = tm[1] === '@interface' ? 'interface' : tm[1];
      const name = tm[2];
      const extendsRaw = tm[3];
      const implementsRaw = tm[4];
      const endLine = findBlockEndLine(lines, i);
      const qualified = pkg ? `${pkg}.${name}` : name;
      const baseRoute = pendingRoute ? pendingRoute.path : '';
      pendingRoute = null;

      symbols.push({
        name,
        qualified_name: qualified,
        kind,
        start_line: lineNum,
        end_line: endLine,
        signature: trimmed.replace(/\s*\{$/, '').slice(0, 180),
        container: pkg || null,
      });

      currentContainer = { name, qualified, endLine, baseRoute };
      currentMethod = null;
      if (pendingJpaTable) {
        edges.push({ from_name: name, to_name: pendingJpaTable, kind: 'db_table', line: lineNum });
        pendingJpaTable = null;
      }

      if (extendsRaw) {
        for (const base of extendsRaw.split(',')) {
          const clean = base.trim().replace(/<.*$/, '').split('.').pop();
          if (clean) edges.push({ from_name: name, to_name: clean, kind: 'extends', line: lineNum });
        }
      }
      if (implementsRaw) {
        for (const iface of implementsRaw.split(',')) {
          const clean = iface.trim().replace(/<.*$/, '').split('.').pop();
          if (clean) edges.push({ from_name: name, to_name: clean, kind: 'implements', line: lineNum });
        }
      }
      continue;
    }

    // Methods and constructors inside a type
    if (currentContainer && !currentMethod) {
      const mm = raw.match(methodRe);
      if (mm) {
        const name = mm[1];
        if (!javaSkipMethodNames.has(name) && !trimmed.startsWith('return ')) {
          const isConstructor = name === currentContainer.name;
          const endLine = findBlockEndLine(lines, i);
          const qualified = `${currentContainer.qualified}.${name}`;
          const sig = trimmed.replace(/\s*\{$/, '').slice(0, 180);

          symbols.push({
            name,
            qualified_name: qualified,
            kind: isConstructor ? 'constructor' : 'method',
            start_line: lineNum,
            end_line: endLine,
            signature: sig,
            container: currentContainer.name,
          });

          if (pendingRoute) {
            const fullUri = `${currentContainer.baseRoute}${pendingRoute.path}`.replace(/\/+/g, '/') || '/';
            const action = `${currentContainer.name}.${name}`;
            routes.push({ method: pendingRoute.method, uri: fullUri, action, line: pendingRoute.line });
            edges.push({
              from_name: `ROUTE ${pendingRoute.method} ${fullUri}`,
              to_name: `${currentContainer.name}.${name}`,
              kind: 'route',
              line: pendingRoute.line,
            });
            edges.push({
              from_name: `ROUTE ${pendingRoute.method} ${fullUri}`,
              to_name: currentContainer.name,
              kind: 'route',
              line: pendingRoute.line,
            });
            pendingRoute = null;
          }

          currentMethod = { name: `${currentContainer.name}.${name}`, endLine };
          continue;
        }
      }
    }

    if (pendingJpaRel && currentContainer) {
      const fieldMatch = raw.match(/^\s*(?:private|protected|public)\s+(?:[A-Za-z_][A-Za-z0-9_]*<\s*)?([A-Z][A-Za-z0-9_]*)(?:\s*>)?\s+[A-Za-z_][A-Za-z0-9_]*\s*[;=]/);
      if (fieldMatch) {
        edges.push({ from_name: currentContainer.name, to_name: fieldMatch[1], kind: 'db_relation', line: lineNum });
        pendingJpaRel = false;
      }
    }

    const fromScope = currentMethod
      ? currentMethod.name
      : (currentContainer ? currentContainer.name : relPath);
    for (const c of extractLineCalls(raw)) {
      edges.push({ from_name: fromScope, to_name: c.to, kind: c.kind, line: lineNum });
    }
  }

  return { symbols, edges, routes };
}

function parseGo(content, relPath) {
  const lines = content.split(/\r?\n/);
  const symbols = [];
  const edges = [];
  const routes = [];
  let pkg = '';

  const pkgRe = /^\s*package\s+([A-Za-z_][A-Za-z0-9_]*)/;
  const impRe = /^\s*"([^"]+)"/;
  const typeRe = /^\s*type\s+([A-Za-z_][A-Za-z0-9_]*)\s+(struct|interface)\b/;
  const funcRe = /^\s*func\s+(?:\([^)]*\*?([A-Za-z_][A-Za-z0-9_]*)\)\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*\(/;
  const goRouteRe = /\b(?:r|router|e|app|mux|http|group|v\d+)\.(GET|POST|PUT|PATCH|DELETE|HandleFunc|Handle)\s*\(\s*"([^"]+)"(?:\s*,\s*([A-Za-z0-9_.]+))?/i;

  let currentFn = null;
  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('//')) continue;
    if (currentFn && lineNum > currentFn.endLine) currentFn = null;

    const pm = raw.match(pkgRe);
    if (pm) { pkg = pm[1]; continue; }
    const im = raw.match(impRe);
    if (im && !raw.includes('(') && !raw.includes('=')) {
      edges.push({ from_name: relPath, to_name: im[1], kind: 'imports', line: lineNum });
      continue;
    }

    const gr = raw.match(goRouteRe);
    if (gr) {
      const m = gr[1].toUpperCase().replace('HANDLEFUNC', 'ANY').replace('HANDLE', 'ANY');
      const action = gr[3] || trimmed.slice(0, 100);
      routes.push({ method: m, uri: gr[2], action, line: lineNum });
      if (gr[3]) edges.push({ from_name: `ROUTE ${m} ${gr[2]}`, to_name: gr[3], kind: 'route', line: lineNum });
    }

    const tm = raw.match(typeRe);
    if (tm) {
      const endLine = findBlockEndLine(lines, i);
      symbols.push({
        name: tm[1],
        qualified_name: pkg ? `${pkg}.${tm[1]}` : tm[1],
        kind: tm[2],
        start_line: lineNum,
        end_line: endLine,
        signature: trimmed.replace(/\s*\{$/, '').slice(0, 180),
        container: pkg || null,
      });
      continue;
    }

    const fm = raw.match(funcRe);
    if (fm) {
      const recv = fm[1] || null;
      const name = fm[2];
      const endLine = findBlockEndLine(lines, i);
      const qualified = recv ? `${recv}.${name}` : (pkg ? `${pkg}.${name}` : name);
      symbols.push({
        name,
        qualified_name: qualified,
        kind: recv ? 'method' : 'function',
        start_line: lineNum,
        end_line: endLine,
        signature: trimmed.replace(/\s*\{$/, '').slice(0, 180),
        container: recv || pkg || null,
      });
      currentFn = { name: qualified, endLine };
      continue;
    }

    const fromScope = currentFn ? currentFn.name : relPath;
    for (const c of extractLineCalls(raw)) {
      edges.push({ from_name: fromScope, to_name: c.to, kind: c.kind, line: lineNum });
    }
  }
  return { symbols, edges, routes };
}

function parseRuby(content, relPath) {
  const lines = content.split(/\r?\n/);
  const symbols = [];
  const edges = [];
  const routes = [];
  let currentClass = null;

  const modClassRe = /^\s*(module|class)\s+([A-Za-z0-9_:]+)(?:\s*<\s*([A-Za-z0-9_:]+))?/;
  const defRe = /^\s*def\s+(?:self\.)?([A-Za-z_][A-Za-z0-9_?!]*)/;
  const reqRe = /^\s*require(?:_relative)?\s+['"]([^'"]+)['"]/;
  const routeRe = /^\s*(get|post|put|patch|delete|resources?)\s+['":]([^'",\s]+)['"]?(?:\s*,\s*to:\s*['"]([^'"]+)['"])?/i;

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const rq = raw.match(reqRe);
    if (rq) { edges.push({ from_name: relPath, to_name: rq[1], kind: 'imports', line: lineNum }); continue; }

    const rt = raw.match(routeRe);
    if (rt) {
      const m = rt[1].toUpperCase();
      routes.push({ method: m, uri: rt[2], action: rt[3] || trimmed.slice(0, 100), line: lineNum });
    }

    const mc = raw.match(modClassRe);
    if (mc) {
      symbols.push({
        name: mc[2],
        qualified_name: mc[2],
        kind: mc[1],
        start_line: lineNum,
        end_line: Math.min(lines.length, lineNum + 60),
        signature: trimmed.slice(0, 180),
        container: null,
      });
      currentClass = mc[2];
      if (mc[3]) edges.push({ from_name: mc[2], to_name: mc[3], kind: 'extends', line: lineNum });
      continue;
    }

    const dm = raw.match(defRe);
    if (dm) {
      symbols.push({
        name: dm[1],
        qualified_name: currentClass ? `${currentClass}#${dm[1]}` : dm[1],
        kind: currentClass ? 'method' : 'function',
        start_line: lineNum,
        end_line: Math.min(lines.length, lineNum + 35),
        signature: trimmed.slice(0, 180),
        container: currentClass,
      });
    }
  }
  return { symbols, edges, routes };
}

function parseSql(content) {
  const lines = content.split(/\r?\n/);
  const symbols = [];
  const edges = [];
  const createRe = /^\s*CREATE\s+(?:OR\s+REPLACE\s+)?(?:TEMPORARY\s+)?(TABLE|VIEW|FUNCTION|PROCEDURE|TRIGGER|INDEX)\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"'\[]?([A-Za-z0-9_.-]+)[`"'\]]?/i;
  const alterRe = /^\s*ALTER\s+TABLE\s+[`"'\[]?([A-Za-z0-9_.-]+)[`"'\]]?/i;
  const refRe = /\bREFERENCES\s+[`"'\[]?([A-Za-z0-9_.-]+)[`"'\]]?/i;
  let currentTable = null;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const m = raw.match(createRe);
    if (m) {
      const kind = m[1].toLowerCase();
      symbols.push({
        name: m[2],
        qualified_name: m[2],
        kind,
        start_line: i + 1,
        end_line: Math.min(lines.length, i + 30),
        signature: raw.trim().slice(0, 180),
        container: null,
      });
      if (kind === 'table') currentTable = m[2];
      continue;
    }
    const am = raw.match(alterRe);
    if (am) currentTable = am[1];
    const rm = raw.match(refRe);
    if (rm && currentTable) {
      edges.push({ from_name: currentTable, to_name: rm[1], kind: 'db_fk', line: i + 1 });
    }
  }
  return { symbols, edges, routes: [] };
}

function parseBraceLang(content, relPath) {
  // Universal parser for C#, Kotlin, Rust, C, C++, Swift, Dart, Scala
  const lines = content.split(/\r?\n/);
  const symbols = [];
  const edges = [];
  const routes = [];
  let container = null;
  let pendingRoute = null;

  const impRe = /^\s*(?:using|import|use|#include)\s+["<]?([A-Za-z0-9_.:/*\-\\]+)[">]?/;
  const typeRe = /^\s*(?:(?:pub(?:\([^)]*\))?|public|protected|private|internal|abstract|final|open|sealed|data|static|export|partial)\s+)*(class|struct|interface|trait|enum|record|object|actor|protocol|extension|mod|impl)\s+([A-Za-z_][A-Za-z0-9_<>:]*)/;
  const fnRe = /^\s*(?:(?:pub(?:\([^)]*\))?|public|protected|private|internal|static|async|override|suspend|virtual|inline|extern|const)\s+)*(?:fn|fun|func|def)\s+([A-Za-z_][A-Za-z0-9_]*)\s*[<(]/;
  const routeAttrRe = /(?:\[(Http(?:Get|Post|Put|Patch|Delete))(?:\s*\(\s*"([^"]*)"\))?\]|#\[(get|post|put|patch|delete)\s*\(\s*"([^"]*)"\s*\)\]|@(Get|Post|Put|Patch|Delete)Mapping\s*\(\s*(?:value\s*=\s*|path\s*=\s*)?"([^"]*)"\s*\))/i;

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) continue;
    if (container && lineNum > container.endLine) container = null;

    const ra = raw.match(routeAttrRe);
    if (ra) {
      const verb = (ra[1] || ra[3] || ra[5] || 'ANY').replace(/^Http/i, '').toUpperCase();
      const uri = ra[2] || ra[4] || ra[6] || '/';
      pendingRoute = { method: verb, uri, line: lineNum };
      continue;
    }

    const im = raw.match(impRe);
    if (im) {
      edges.push({ from_name: relPath, to_name: im[1], kind: 'imports', line: lineNum });
      continue;
    }

    const tm = raw.match(typeRe);
    if (tm) {
      const endLine = findBlockEndLine(lines, i);
      symbols.push({
        name: tm[2],
        qualified_name: tm[2],
        kind: tm[1],
        start_line: lineNum,
        end_line: endLine,
        signature: trimmed.replace(/\s*\{$/, '').slice(0, 180),
        container: null,
      });
      container = { name: tm[2], endLine };
      continue;
    }

    const fm = raw.match(fnRe);
    if (fm) {
      const endLine = findBlockEndLine(lines, i);
      const qualified = container ? `${container.name}.${fm[1]}` : fm[1];
      symbols.push({
        name: fm[1],
        qualified_name: qualified,
        kind: container ? 'method' : 'function',
        start_line: lineNum,
        end_line: endLine,
        signature: trimmed.replace(/\s*\{$/, '').slice(0, 180),
        container: container ? container.name : null,
      });
      if (pendingRoute) {
        routes.push({ method: pendingRoute.method, uri: pendingRoute.uri, action: qualified, line: pendingRoute.line });
        edges.push({ from_name: `ROUTE ${pendingRoute.method} ${pendingRoute.uri}`, to_name: qualified, kind: 'route', line: pendingRoute.line });
        pendingRoute = null;
      }
      continue;
    }

    const fromScope = container ? container.name : relPath;
    for (const c of extractLineCalls(raw)) {
      edges.push({ from_name: fromScope, to_name: c.to, kind: c.kind, line: lineNum });
    }
  }
  return { symbols, edges, routes };
}

function parseCss(content, relPath) {
  const lines = content.split(/\r?\n/);
  const symbols = [];
  const edges = [];

  const impRe = /^\s*@(?:import|use|forward)\s+(?:url\()?['"]?([^'")\s;]+)['"]?/;
  const atRuleRe = /^\s*@(keyframes|mixin|function)\s+([A-Za-z_-][A-Za-z0-9_-]*)/;
  const varRe = /^\s*(--[A-Za-z0-9_-]+)\s*:/;
  const selectorRe = /^\s*([.#][A-Za-z_-][A-Za-z0-9_:-]*)\s*(?:,\s*[^{]+)?\{/;

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('/*') || trimmed.startsWith('//') || trimmed.startsWith('*')) continue;

    const im = raw.match(impRe);
    if (im) { edges.push({ from_name: relPath, to_name: im[1], kind: 'imports', line: lineNum }); continue; }

    const am = raw.match(atRuleRe);
    if (am) {
      symbols.push({
        name: am[2],
        qualified_name: `@${am[1]} ${am[2]}`,
        kind: am[1],
        start_line: lineNum,
        end_line: findBlockEndLine(lines, i),
        signature: trimmed.replace(/\s*\{$/, '').slice(0, 180),
        container: null,
      });
      continue;
    }

    const vm = raw.match(varRe);
    if (vm) {
      symbols.push({
        name: vm[1],
        qualified_name: vm[1],
        kind: 'css_var',
        start_line: lineNum,
        end_line: lineNum,
        signature: trimmed.slice(0, 180),
        container: null,
      });
      continue;
    }

    const sm = raw.match(selectorRe);
    if (sm) {
      symbols.push({
        name: sm[1],
        qualified_name: sm[1],
        kind: 'selector',
        start_line: lineNum,
        end_line: findBlockEndLine(lines, i),
        signature: trimmed.replace(/\s*\{$/, '').slice(0, 180),
        container: null,
      });
    }
  }
  return { symbols, edges, routes: [] };
}

function parseTemplate(content, relPath, lang) {
  // Handles HTML (.html/.htm) and Laravel Blade (.blade.php)
  const lines = content.split(/\r?\n/);
  const symbols = [];
  const edges = [];

  const bladeExtendsRe = /@(?:extends|include|includeIf|includeWhen|component)\s*\(\s*['"]([^'"]+)['"]/;
  const bladeSectionRe = /@(?:section|push|stack)\s*\(\s*['"]([^'"]+)['"]/;
  const bladeCompRe = /<(x-[A-Za-z0-9_.:-]+)\b/g;
  const livewireRe = /@(?:livewire)\s*\(\s*['"]([^'"]+)['"]|<livewire:([A-Za-z0-9_.:-]+)/g;
  const routeCallRe = /\broute\s*\(\s*['"]([A-Za-z0-9_.-]+)['"]/g;
  const assetRe = /<(?:script|link)\b[^>]+(?:src|href)\s*=\s*['"]([^'"]+)['"]/i;
  const customTagRe = /<([a-z]+-[a-z0-9-]+)\b/g;
  const idRe = /\bid\s*=\s*['"]([A-Za-z_][A-Za-z0-9_:-]*)['"]/;

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const raw = lines[i];

    if (lang === 'blade') {
      const be = raw.match(bladeExtendsRe);
      if (be) edges.push({ from_name: relPath, to_name: be[1], kind: 'imports', line: lineNum });

      const bs = raw.match(bladeSectionRe);
      if (bs) {
        symbols.push({
          name: bs[1],
          qualified_name: `section:${bs[1]}`,
          kind: 'section',
          start_line: lineNum,
          end_line: Math.min(lines.length, lineNum + 30),
          signature: raw.trim().slice(0, 180),
          container: relPath,
        });
      }

      let bc;
      bladeCompRe.lastIndex = 0;
      while ((bc = bladeCompRe.exec(raw)) !== null) {
        edges.push({ from_name: relPath, to_name: bc[1], kind: 'uses_component', line: lineNum });
      }

      let lw;
      livewireRe.lastIndex = 0;
      while ((lw = livewireRe.exec(raw)) !== null) {
        edges.push({ from_name: relPath, to_name: lw[1] || lw[2], kind: 'uses_component', line: lineNum });
      }

      let rc;
      routeCallRe.lastIndex = 0;
      while ((rc = routeCallRe.exec(raw)) !== null) {
        edges.push({ from_name: relPath, to_name: rc[1], kind: 'route_ref', line: lineNum });
      }
    }

    const as = raw.match(assetRe);
    if (as && !as[1].startsWith('http') && !as[1].startsWith('{{')) {
      edges.push({ from_name: relPath, to_name: as[1], kind: 'imports', line: lineNum });
    }

    // Custom elements & Angular selectors (e.g. <app-user-card>, <my-widget>)
    let ct;
    customTagRe.lastIndex = 0;
    while ((ct = customTagRe.exec(raw)) !== null) {
      if (!ct[1].startsWith('x-')) {
        edges.push({ from_name: relPath, to_name: ct[1], kind: 'uses_component', line: lineNum });
      }
    }

    const idm = raw.match(idRe);
    if (idm) {
      symbols.push({
        name: `#${idm[1]}`,
        qualified_name: `#${idm[1]}`,
        kind: 'element_id',
        start_line: lineNum,
        end_line: lineNum,
        signature: raw.trim().slice(0, 140),
        container: relPath,
      });
    }
  }
  return { symbols, edges, routes: [] };
}

function parseGeneric(content, relPath) {
  const lines = content.split(/\r?\n/);
  const symbols = [];
  const defRe = /^\s*(?:export\s+)?(?:function|def|defp|class|module|struct|fn|sub)\s+([A-Za-z_][A-Za-z0-9_.:-]*)/i;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const m = raw.match(defRe);
    if (m) {
      symbols.push({
        name: m[1],
        qualified_name: m[1],
        kind: 'symbol',
        start_line: i + 1,
        end_line: Math.min(lines.length, i + 25),
        signature: raw.trim().slice(0, 180),
        container: relPath,
      });
    }
  }
  return { symbols, edges: [], routes: [] };
}

function parseFile(lang, content, relPath) {
  if (lang === 'php') return parsePhp(content, relPath);
  if (lang === 'js' || lang === 'ts') return parseJsTs(content, relPath);
  if (lang === 'py') return parsePython(content, relPath);
  if (lang === 'java') return parseJava(content, relPath);
  if (lang === 'go') return parseGo(content, relPath);
  if (lang === 'ruby') return parseRuby(content, relPath);
  if (lang === 'sql') return parseSql(content);
  if (lang === 'css') return parseCss(content, relPath);
  if (lang === 'html' || lang === 'blade') return parseTemplate(content, relPath, lang);
  if (['kotlin', 'rust', 'csharp', 'c', 'cpp', 'swift', 'dart', 'scala'].includes(lang)) {
    return parseBraceLang(content, relPath);
  }
  return parseGeneric(content, relPath);
}

function normalizeForSearch(text) {
  // Preserve original tokens + split camelCase / snake_case / dots / slashes for BM25
  const split = String(text || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_\-./\\:]+/g, ' ');
  return `${text}\n${split}`;
}

function buildChunks(content, relPath, lang, symbols) {
  const lines = content.split(/\r?\n/);
  const chunks = [];
  const CHUNK_SIZE = 48;
  const OVERLAP = 6;

  // For code files with extracted symbols, build symbol-aligned chunks
  const leafSyms = symbols.filter((s) => !['class', 'interface', 'trait', 'enum', 'record', 'struct', 'module'].includes(s.kind));
  const useSyms = leafSyms.length > 0 ? leafSyms : symbols;

  if (useSyms.length > 0 && lang !== 'doc' && lang !== 'config' && lang !== 'blade') {
    // Capture file header / imports / routes before first symbol (up to 45 lines)
    const firstSymLine = useSyms[0].start_line;
    if (firstSymLine > 2) {
      const headerEnd = Math.min(firstSymLine - 1, 45);
      const headerBody = lines.slice(0, headerEnd).join('\n').trim();
      if (headerBody) {
        chunks.push({
          start_line: 1,
          end_line: headerEnd,
          title: `${path.posix.basename(relPath)} header/imports`,
          content: headerBody,
        });
      }
    }

    for (const s of useSyms) {
      const total = s.end_line - s.start_line + 1;
      if (total <= CHUNK_SIZE + 12) {
        const body = lines.slice(s.start_line - 1, s.end_line).join('\n').trim();
        if (body) {
          chunks.push({
            start_line: s.start_line,
            end_line: s.end_line,
            title: `${s.kind} ${s.qualified_name}`,
            content: body,
          });
        }
      } else {
        for (let start = s.start_line; start <= s.end_line; start += (CHUNK_SIZE - OVERLAP)) {
          const end = Math.min(s.end_line, start + CHUNK_SIZE - 1);
          const body = lines.slice(start - 1, end).join('\n').trim();
          if (body) {
            chunks.push({
              start_line: start,
              end_line: end,
              title: `${s.kind} ${s.qualified_name} (part)`,
              content: body,
            });
          }
          if (end >= s.end_line) break;
        }
      }
    }
    if (chunks.length > 0) return chunks;
  }

  // Fallback window chunking for docs, Blade templates, configs, route files
  let start = 1;
  while (start <= lines.length) {
    let end = Math.min(lines.length, start + CHUNK_SIZE - 1);
    if (lang === 'doc' && end < lines.length) {
      // Prefer breaking right before a markdown heading
      for (let k = end; k > start + 15; k--) {
        if (/^#{1,3}\s+/.test(lines[k - 1])) {
          end = k - 1;
          break;
        }
      }
    }
    const slice = lines.slice(start - 1, end);
    const body = slice.join('\n').trim();
    if (body) {
      const heading = slice.find((l) => /^#{1,4}\s+/.test(l.trim()))?.trim() || `${path.posix.basename(relPath)} L${start}-${end}`;
      chunks.push({ start_line: start, end_line: end, title: heading.slice(0, 100), content: body });
    }
    if (end >= lines.length) break;
    start = Math.max(start + 1, end - OVERLAP + 1);
  }
  return chunks;
}

function createIndexStatements(db) {
  return {
    deleteFileStmt: db.prepare('DELETE FROM files WHERE path = ?'),
    upsertFileStmt: db.prepare(`
      INSERT INTO files(path, mtime_ms, size, language, lines, hash)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(path) DO UPDATE SET
        mtime_ms = excluded.mtime_ms,
        size = excluded.size,
        language = excluded.language,
        lines = excluded.lines,
        hash = excluded.hash
    `),
    deleteSymStmt: db.prepare('DELETE FROM symbols WHERE file_path = ?'),
    deleteEdgeStmt: db.prepare('DELETE FROM edges WHERE file_path = ?'),
    deleteRouteStmt: db.prepare('DELETE FROM routes WHERE file_path = ?'),
    deleteChunkFtsStmt: db.prepare('DELETE FROM chunks_fts WHERE rowid IN (SELECT id FROM chunks WHERE file_path = ?)'),
    deleteChunkStmt: db.prepare('DELETE FROM chunks WHERE file_path = ?'),
    insertSymStmt: db.prepare(`
      INSERT INTO symbols(name, name_lower, qualified_name, qualified_lower, kind, file_path, start_line, end_line, signature, container)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    insertEdgeStmt: db.prepare(`
      INSERT INTO edges(from_symbol_id, from_name, to_name, to_lower, kind, file_path, line)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `),
    insertRouteStmt: db.prepare(`
      INSERT INTO routes(method, uri, uri_lower, action, action_lower, file_path, line)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `),
    insertChunkStmt: db.prepare(`
      INSERT INTO chunks(file_path, start_line, end_line, title, content)
      VALUES (?, ?, ?, ?, ?)
    `),
    insertChunkFtsStmt: db.prepare(`
      INSERT INTO chunks_fts(rowid, file_path, title, search_text)
      VALUES (?, ?, ?, ?)
    `),
  };
}

function indexSingleFile(stmts, fullPath, relPath, lang, prevMeta, force) {
  let stat;
  try {
    stat = fs.statSync(fullPath);
  } catch {
    return 'missing';
  }
  if (stat.size > MAX_FILE_BYTES) return 'skipped';
  if (lang === 'sql' && stat.size > 100 * 1024) return 'skipped';

  const mtimeMs = Math.floor(stat.mtimeMs);
  if (!force && prevMeta && prevMeta.mtime_ms === mtimeMs && prevMeta.size === stat.size) {
    return 'skipped';
  }

  let content;
  try {
    content = fs.readFileSync(fullPath, 'utf8');
  } catch {
    return 'skipped';
  }

  const hash = crypto.createHash('sha1').update(content).digest('hex').slice(0, 12);
  const lineCount = content.split(/\r?\n/).length;
  const parsed = parseFile(lang, content, relPath);

  stmts.upsertFileStmt.run(relPath, mtimeMs, stat.size, lang, lineCount, hash);
  stmts.deleteSymStmt.run(relPath);
  stmts.deleteEdgeStmt.run(relPath);
  stmts.deleteRouteStmt.run(relPath);
  stmts.deleteChunkFtsStmt.run(relPath);
  stmts.deleteChunkStmt.run(relPath);

  const symIdByName = new Map();
  for (const s of parsed.symbols) {
    const res = stmts.insertSymStmt.run(
      s.name,
      s.name.toLowerCase(),
      s.qualified_name,
      s.qualified_name.toLowerCase(),
      s.kind,
      relPath,
      s.start_line,
      s.end_line,
      s.signature,
      s.container,
    );
    const rowId = Number(res.lastInsertRowid);
    symIdByName.set(s.qualified_name, rowId);
    symIdByName.set(s.name, rowId);
    if (s.container) {
      symIdByName.set(`${s.container}::${s.name}`, rowId);
      symIdByName.set(`${s.container}.${s.name}`, rowId);
    }
  }

  const seenEdges = new Set();
  for (const e of parsed.edges) {
    const key = `${e.from_name}|${e.to_name}|${e.kind}|${e.line}`;
    if (seenEdges.has(key)) continue;
    seenEdges.add(key);
    const fromId = symIdByName.get(e.from_name) ?? null;
    stmts.insertEdgeStmt.run(fromId, e.from_name, e.to_name, e.to_name.toLowerCase(), e.kind, relPath, e.line);
  }

  for (const r of parsed.routes) {
    stmts.insertRouteStmt.run(r.method, r.uri, r.uri.toLowerCase(), r.action, r.action.toLowerCase(), relPath, r.line);
  }

  const chunks = buildChunks(content, relPath, lang, parsed.symbols);
  for (const ch of chunks) {
    const res = stmts.insertChunkStmt.run(relPath, ch.start_line, ch.end_line, ch.title, ch.content);
    const rowId = Number(res.lastInsertRowid);
    stmts.insertChunkFtsStmt.run(
      rowId,
      normalizeForSearch(relPath),
      normalizeForSearch(ch.title),
      normalizeForSearch(ch.content),
    );
  }

  return 'indexed';
}

function refreshResolvedImports(db) {
  db.exec('DELETE FROM resolved_imports');
  const allSyms = db.prepare("SELECT file_path, name, qualified_name FROM symbols WHERE kind IN ('class','interface','trait','enum','record','struct','module','function','component','directive','ngmodule')").all();
  const byQualified = new Map();
  const byShort = new Map();
  for (const s of allSyms) {
    byQualified.set(s.qualified_name.toLowerCase(), s);
    const key = s.name.toLowerCase();
    if (!byShort.has(key)) byShort.set(key, []);
    byShort.get(key).push(s);
  }

  const allFiles = db.prepare('SELECT path FROM files').all().map((r) => r.path);
  const importEdges = db.prepare("SELECT file_path, to_name FROM edges WHERE kind = 'imports'").all();
  const insResolved = db.prepare('INSERT OR IGNORE INTO resolved_imports(from_file, to_file, symbol_name) VALUES(?, ?, ?)');

  for (const imp of importEdges) {
    const targetRaw = imp.to_name.trim();
    const targetLower = targetRaw.toLowerCase();
    let matchedFile = null;
    let matchedSym = targetRaw.split(/[\\/\\.]/).pop() || targetRaw;

    const qHit = byQualified.get(targetLower);
    if (qHit) {
      matchedFile = qHit.file_path;
      matchedSym = qHit.name;
    }

    if (!matchedFile && (targetRaw.startsWith('.') || targetRaw.includes('/') || targetRaw.includes('\\'))) {
      const base = path.posix.normalize(path.posix.join(path.posix.dirname(imp.file_path), targetRaw.replace(/\\/g, '/')));
      const candidates = [
        base,
        `${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}.jsx`, `${base}.mjs`,
        `${base}.css`, `${base}.scss`, `${base}.less`, `${base}.html`,
        `${base}.php`, `${base}.py`, `${base}.go`,
        `${base}/index.ts`, `${base}/index.tsx`, `${base}/index.js`, `${base}/index.jsx`,
      ];
      matchedFile = allFiles.find((f) => candidates.includes(f)) || null;
    }

    if (!matchedFile) {
      const shortKey = matchedSym.toLowerCase();
      const hits = byShort.get(shortKey);
      if (hits && hits.length === 1 && hits[0].file_path !== imp.file_path) {
        matchedFile = hits[0].file_path;
        matchedSym = hits[0].name;
      }
    }

    if (matchedFile && matchedFile !== imp.file_path) {
      insResolved.run(imp.file_path, matchedFile, matchedSym);
    }
  }
}

function runGit(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}

function getGitHead(absRoot) {
  try {
    return runGit(absRoot, ['rev-parse', 'HEAD']).trim();
  } catch {
    return null;
  }
}

function getGitDirtyPaths(absRoot) {
  const raw = runGit(absRoot, ['status', '--porcelain', '-uall']);
  const out = [];
  for (const line of raw.split(/\r?\n/)) {
    if (line.length <= 3) continue;
    let file = line.slice(3).trim();
    if (file.includes(' -> ')) file = file.split(' -> ').pop().trim();
    out.push(file.replace(/^"|"$/g, '').replace(/\\/g, '/'));
  }
  return out;
}

function getMeta(db, key) {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
  return row ? row.value : null;
}

function setMeta(db, key, value) {
  db.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, value);
}

export function indexProject(projectPath, { force = false, dbPath } = {}) {
  const start = Date.now();
  const absRoot = path.resolve(projectPath);
  const resolvedDbPath = dbPath || getDefaultDbPath(absRoot);
  const db = openDb(resolvedDbPath);

  const existingRows = db.prepare('SELECT path, mtime_ms, size FROM files').all();
  const existingMap = new Map(existingRows.map((r) => [r.path, r]));

  const discovered = walkFiles(absRoot);
  const seenPaths = new Set();
  const stmts = createIndexStatements(db);

  let indexedFiles = 0;
  let skippedFiles = 0;
  let removedFiles = 0;

  db.exec('BEGIN');
  try {
    for (const file of discovered) {
      seenPaths.add(file.relPath);
      const status = indexSingleFile(stmts, file.fullPath, file.relPath, file.lang, existingMap.get(file.relPath), force);
      if (status === 'indexed') indexedFiles++;
      else if (status === 'skipped') skippedFiles++;
    }

    for (const oldPath of existingMap.keys()) {
      if (!seenPaths.has(oldPath)) {
        stmts.deleteChunkFtsStmt.run(oldPath);
        stmts.deleteFileStmt.run(oldPath);
        removedFiles++;
      }
    }

    setMeta(db, 'last_indexed_at', new Date().toISOString());
    const head = getGitHead(absRoot);
    if (head) setMeta(db, 'git_head', head);
    try {
      setMeta(db, 'dirty_files', JSON.stringify(getGitDirtyPaths(absRoot)));
    } catch {
      setMeta(db, 'dirty_files', '[]');
    }

    if (indexedFiles > 0 || removedFiles > 0 || force) {
      refreshResolvedImports(db);
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    db.close();
    throw err;
  }

  const stats = {
    mode: force ? 'full' : 'walk',
    project: absRoot,
    dbPath: resolvedDbPath,
    elapsedMs: Date.now() - start,
    indexedFiles,
    skippedFiles,
    removedFiles,
    totalFiles: db.prepare('SELECT COUNT(*) AS c FROM files').get().c,
    totalSymbols: db.prepare('SELECT COUNT(*) AS c FROM symbols').get().c,
    totalEdges: db.prepare('SELECT COUNT(*) AS c FROM edges').get().c,
    totalRoutes: db.prepare('SELECT COUNT(*) AS c FROM routes').get().c,
    totalChunks: db.prepare('SELECT COUNT(*) AS c FROM chunks').get().c,
  };

  db.close();
  return stats;
}

export function fastSyncProject(projectPath, { dbPath } = {}) {
  const start = Date.now();
  const absRoot = path.resolve(projectPath);
  const resolvedDbPath = dbPath || getDefaultDbPath(absRoot);

  if (!fs.existsSync(resolvedDbPath)) {
    return indexProject(absRoot, { dbPath: resolvedDbPath });
  }

  const db = openDb(resolvedDbPath);
  const fileCount = db.prepare('SELECT COUNT(*) AS c FROM files').get().c;
  const savedHead = getMeta(db, 'git_head');
  const currentHead = getGitHead(absRoot);

  if (fileCount === 0 || !savedHead || !currentHead) {
    db.close();
    return indexProject(absRoot, { dbPath: resolvedDbPath });
  }

  let dirtyPaths;
  try {
    dirtyPaths = getGitDirtyPaths(absRoot);
  } catch {
    db.close();
    return indexProject(absRoot, { dbPath: resolvedDbPath });
  }

  const candidatePaths = new Set(dirtyPaths);
  try {
    const prevDirty = JSON.parse(getMeta(db, 'dirty_files') || '[]');
    for (const p of prevDirty) candidatePaths.add(p);
  } catch {
    // ignore
  }

  if (currentHead !== savedHead) {
    try {
      const diffOut = runGit(absRoot, ['diff', '--name-only', savedHead, currentHead]);
      for (const line of diffOut.split(/\r?\n/)) {
        const p = line.trim().replace(/\\/g, '/');
        if (p) candidatePaths.add(p);
      }
    } catch {
      db.close();
      return indexProject(absRoot, { dbPath: resolvedDbPath });
    }
  }

  // Fast exit when repo is clean and HEAD hasn't moved
  if (candidatePaths.size === 0 && currentHead === savedHead) {
    db.close();
    return {
      mode: 'git_clean',
      project: absRoot,
      elapsedMs: Date.now() - start,
      indexedFiles: 0,
      removedFiles: 0,
    };
  }

  const giMatchers = loadGitignoreMatchers(absRoot);
  const stmts = createIndexStatements(db);
  const getFileMeta = db.prepare('SELECT path, mtime_ms, size FROM files WHERE path = ?');

  let indexedFiles = 0;
  let removedFiles = 0;

  db.exec('BEGIN');
  try {
    for (const relPath of candidatePaths) {
      const lang = classifyFile(relPath, giMatchers);
      if (!lang) continue;

      const fullPath = path.join(absRoot, relPath);
      const prevMeta = getFileMeta.get(relPath);
      const status = indexSingleFile(stmts, fullPath, relPath, lang, prevMeta, false);
      if (status === 'indexed') indexedFiles++;
      else if (status === 'missing' && prevMeta) {
        stmts.deleteChunkFtsStmt.run(relPath);
        stmts.deleteFileStmt.run(relPath);
        removedFiles++;
      }
    }

    setMeta(db, 'git_head', currentHead);
    setMeta(db, 'dirty_files', JSON.stringify(dirtyPaths));
    if (indexedFiles > 0 || removedFiles > 0) {
      setMeta(db, 'last_indexed_at', new Date().toISOString());
      refreshResolvedImports(db);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    db.close();
    throw err;
  }

  db.close();
  return {
    mode: 'git_fast',
    project: absRoot,
    elapsedMs: Date.now() - start,
    indexedFiles,
    removedFiles,
  };
}

// CLI execution
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const force = args.includes('--force');
  const fast = args.includes('--fast');
  const target = args.find((a) => !a.startsWith('--')) || process.cwd();
  const stats = fast ? fastSyncProject(target) : indexProject(target, { force });
  console.log(JSON.stringify(stats, null, 2));
}
