#!/usr/bin/env node
/**
 * NUSA COURIER — make.fun entry point.
 *
 * The game is the static site in game/ (plain ES modules, no build step, no network
 * requests). This program copies game/ and screenshots/ into the output directory and
 * writes dossier.json there: the makefun/dossier/v1 document the judge reads — a
 * "## Game" summary, every source file in the order the page loads it, and the
 * screenshots as base64.
 *
 * This is the entry's own implementation, not the kit's starter: the directory walk,
 * the page scan, the module ordering and the rendering are written here. Run it with
 * Node 22+ (type stripping is built in):
 *
 *   node main.ts
 *   MAKEFUN_OUTPUT_DIR=out node main.ts
 */

import { cpSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCHEMA = 'makefun/dossier/v1';
const DOSSIER_MAX_BYTES = 4 * 1024 * 1024;
const DOSSIER_MAX_IMAGES = 8;
const DOSSIER_MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const INDEX_HTML = 'index.html';
const INDEX_HTML_MAX_BYTES = 1024 * 1024;
const GAME_PATH_MAX_BYTES = 1000;
const VENDORED_LISTED = 24;

const SOURCE_EXTENSIONS = ['html', 'js', 'mjs', 'css', 'glsl', 'vert', 'frag', 'wgsl', 'json'];
const GENERATED_NAME = /\.min\.(?:js|mjs|css)$/i;
const SOURCE_NAME = new RegExp(`\\.(?:${SOURCE_EXTENSIONS.join('|')})$`, 'i');
const MODULE_NAME = /\.(?:js|mjs)$/i;
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_MAGIC = [0xff, 0xd8, 0xff];

const CODE = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const byteLength = (value: string): number => Buffer.byteLength(value, 'utf8');
const decode = (bytes: Uint8Array): string => new TextDecoder('utf-8').decode(bytes);

export class DossierError extends Error {
  readonly limit: string | null;
  constructor(message: string, limit: string | null = null) {
    super(message);
    this.name = 'DossierError';
    this.limit = limit;
  }
}

type FileClass = 'source' | 'vendored' | 'asset';

interface GameFile {
  path: string;
  bytes: number;
  cls: FileClass;
}

interface GameTree {
  files: GameFile[];
  directories: string[];
  count: number;
  totalBytes: number;
}

interface DossierCaps {
  text_max_bytes: number;
  screenshots?: { max: number; max_bytes: number };
  game_max_files?: number;
  game_max_bytes?: number;
  game_path_max_bytes?: number;
}

// ---------------------------------------------------------------- game tree

function classify(path: string): FileClass {
  const segments = path.split('/');
  const base = segments[segments.length - 1]!;
  const dirs = segments.slice(0, -1);
  if (dirs.includes('vendor') || GENERATED_NAME.test(base)) return 'vendored';
  return SOURCE_NAME.test(base) ? 'source' : 'asset';
}

interface ResolvedGameCaps {
  game_max_files: number;
  game_max_bytes: number;
  game_path_max_bytes: number;
}

function readGameTree(gameDir: string, caps: ResolvedGameCaps): GameTree {
  let root;
  try {
    root = lstatSync(gameDir);
  } catch {
    throw new DossierError('game/: no such directory: a game is a directory of static files, its index.html at its root');
  }
  if (!root.isDirectory()) throw new DossierError('game/: not a directory (a game is a directory of static files)');

  const files: GameFile[] = [];
  const directories: string[] = [];
  let count = 0;
  let totalBytes = 0;
  const stack: string[] = [''];
  while (stack.length > 0) {
    const rel = stack.pop()!;
    let entries;
    try {
      entries = readdirSync(rel === '' ? gameDir : join(gameDir, rel), { withFileTypes: true });
    } catch (err) {
      throw new DossierError(`game/${rel === '' ? '' : `${rel}/`}: cannot be read (${(err as Error).message})`);
    }
    for (const entry of entries) {
      const path = rel === '' ? entry.name : `${rel}/${entry.name}`;
      const pathBytes = byteLength(path);
      if (pathBytes > caps.game_path_max_bytes) {
        throw new DossierError(`game/${path}: a path of ${pathBytes} bytes, over the ${caps.game_path_max_bytes} allowed (game_path_max_bytes)`, 'game_path_max_bytes');
      }
      count += 1;
      if (count > caps.game_max_files) {
        throw new DossierError(`game/: holds more than the ${caps.game_max_files} files and directories allowed (game_max_files)`, 'game_max_files');
      }
      let stat;
      try {
        stat = lstatSync(join(gameDir, path));
      } catch {
        throw new DossierError(`game/${path}: cannot be read`);
      }
      if (stat.isDirectory()) {
        directories.push(path);
        stack.push(path);
      } else if (stat.isFile()) {
        totalBytes += stat.size;
        if (totalBytes > caps.game_max_bytes) {
          throw new DossierError(`game/: its files come to more than the ${caps.game_max_bytes} bytes allowed (game_max_bytes)`, 'game_max_bytes');
        }
        files.push({ path, bytes: stat.size, cls: classify(path) });
      } else {
        throw new DossierError(`game/${path}: a symbolic link or special file (game/ holds plain files and directories only)`);
      }
    }
  }
  files.sort((a, b) => CODE(a.path, b.path));
  directories.sort(CODE);
  return { files, directories, count, totalBytes };
}

// ---------------------------------------------------------------- the page

interface ScriptFact {
  src: string | null;
  type: string;
  text: string;
}

interface LinkFact {
  href: string;
  rel: string;
}

interface ResourceFact {
  tag: string;
  src: string;
}

interface ImportMapFact {
  value: unknown;
  error: string | null;
}

interface PageFacts {
  scripts: ScriptFact[];
  links: LinkFact[];
  resources: ResourceFact[];
  importMaps: ImportMapFact[];
}

const RESOURCE_TAGS = ['img', 'source', 'video', 'audio', 'iframe'] as const;

function tagEnd(html: string, from: number): number {
  let quote = '';
  for (let i = from; i < html.length; i += 1) {
    const ch = html[i]!;
    if (quote !== '') {
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '>') return i;
  }
  return -1;
}

function attributesOf(body: string): Map<string, string> {
  const out = new Map<string, string>();
  let i = 0;
  while (i < body.length) {
    while (i < body.length && /[\s/]/.test(body[i]!)) i += 1;
    if (i >= body.length) break;
    const start = i;
    while (i < body.length && !/[\s=/>]/.test(body[i]!)) i += 1;
    const name = body.slice(start, i).toLowerCase();
    while (i < body.length && /\s/.test(body[i]!)) i += 1;
    let value = '';
    if (body[i] === '=') {
      i += 1;
      while (i < body.length && /\s/.test(body[i]!)) i += 1;
      const quote = body[i];
      if (quote === '"' || quote === "'") {
        const end = body.indexOf(quote, i + 1);
        value = body.slice(i + 1, end < 0 ? body.length : end);
        i = end < 0 ? body.length : end + 1;
      } else {
        const startValue = i;
        while (i < body.length && !/[\s>]/.test(body[i]!)) i += 1;
        value = body.slice(startValue, i);
      }
    }
    if (name !== '') out.set(name, value);
  }
  return out;
}

function closeIndexOf(html: string, from: number, name: string): number {
  const needle = `</${name}`;
  for (let i = from; i + needle.length <= html.length; i += 1) {
    if (html[i] !== '<') continue;
    let hit = true;
    for (let j = 1; j < needle.length; j += 1) {
      if (html[i + j]!.toLowerCase() !== needle[j]) {
        hit = false;
        break;
      }
    }
    if (hit) return i;
  }
  return -1;
}

function pageFacts(html: string): PageFacts {
  const scripts: ScriptFact[] = [];
  const links: LinkFact[] = [];
  const resources: ResourceFact[] = [];
  const importMaps: ImportMapFact[] = [];
  let i = 0;
  while (i < html.length) {
    const at = html.indexOf('<', i);
    if (at < 0) break;
    if (html.startsWith('<!--', at)) {
      const end = html.indexOf('-->', at + 4);
      i = end < 0 ? html.length : end + 3;
      continue;
    }
    if (html.startsWith('<!', at)) {
      const end = html.indexOf('>', at + 2);
      i = end < 0 ? html.length : end + 1;
      continue;
    }
    const rest = html.slice(at + 1, at + 8).toLowerCase();
    if (rest.startsWith('script') && !/[A-Za-z0-9]/.test(html[at + 7] ?? '')) {
      const end = tagEnd(html, at + 7);
      if (end < 0) break;
      const attrs = attributesOf(html.slice(at + 7, end));
      const type = (attrs.get('type') ?? '').trim().toLowerCase();
      const src = attrs.get('src') ?? null;
      let body = '';
      if (src === null) {
        const close = closeIndexOf(html, end + 1, 'script');
        body = html.slice(end + 1, close < 0 ? html.length : close);
        i = close < 0 ? html.length : close + 8;
      } else {
        const close = closeIndexOf(html, end + 1, 'script');
        i = close < 0 ? html.length : close + 8;
      }
      if (type === 'importmap') {
        let value: unknown = null;
        let error: string | null = null;
        try {
          value = JSON.parse(body);
        } catch (err) {
          error = (err as Error).message;
        }
        importMaps.push({ value, error });
      } else {
        scripts.push({ src, type, text: src === null ? body : '' });
      }
      continue;
    }
    if (rest.startsWith('link') && !/[A-Za-z0-9]/.test(html[at + 5] ?? '')) {
      const end = tagEnd(html, at + 5);
      if (end < 0) break;
      const attrs = attributesOf(html.slice(at + 5, end));
      const href = attrs.get('href');
      if (href !== undefined) links.push({ href, rel: (attrs.get('rel') ?? '').trim().toLowerCase() });
      i = end + 1;
      continue;
    }
    const tag = RESOURCE_TAGS.find((name) => rest.startsWith(name) && !/[A-Za-z0-9]/.test(html[at + 1 + name.length] ?? ''));
    if (tag !== undefined) {
      const end = tagEnd(html, at + 1 + tag.length);
      if (end < 0) break;
      const attrs = attributesOf(html.slice(at + 1 + tag.length, end));
      const src = attrs.get('src');
      if (src !== undefined) resources.push({ tag, src });
      i = end + 1;
      continue;
    }
    const end = tagEnd(html, at + 1);
    i = end < 0 ? html.length : end + 1;
  }
  return { scripts, links, resources, importMaps };
}

// ---------------------------------------------------------------- import maps and module order

interface ImportMap {
  imports: Record<string, string | null>;
  scopes: Record<string, Record<string, string | null>>;
}

const URI_SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;

function isRelativeRef(ref: string): boolean {
  return ref.length > 0 && !URI_SCHEME.test(ref) && !ref.startsWith('//') && !ref.startsWith('/');
}

function isRelativeSpecifier(specifier: string): boolean {
  return specifier === '.' || specifier === '..' || specifier.startsWith('./') || specifier.startsWith('../');
}

function resolveGamePath(ref: string, from: string): string | null {
  if (!isRelativeRef(ref)) return null;
  const cut = ref.search(/[?#]/);
  const raw = cut < 0 ? ref : ref.slice(0, cut);
  if (raw === '') return null;
  const parts = from.split('/').slice(0, -1);
  for (const seg of raw.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (parts.length === 0) return null;
      parts.pop();
      continue;
    }
    parts.push(seg);
  }
  if (parts.length === 0) return null;
  return parts.join('/');
}

function setOwn<T>(target: Record<string, T>, key: string, value: T): void {
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseImportMap(facts: PageFacts): ImportMap | null {
  if (facts.importMaps.length === 0) return null;
  if (facts.importMaps.length > 1) return null;
  const only = facts.importMaps[0]!;
  if (only.error !== null) return null;
  if (!isObject(only.value)) return null;
  const importsRaw = only.value.imports ?? {};
  if (!isObject(importsRaw)) return null;
  const imports: Record<string, string | null> = {};
  for (const [key, value] of Object.entries(importsRaw)) {
    if (value !== null && typeof value !== 'string') return null;
    setOwn(imports, key, value);
  }
  const scopes: Record<string, Record<string, string | null>> = {};
  const scopesRaw = only.value.scopes;
  if (scopesRaw !== undefined) {
    if (!isObject(scopesRaw)) return null;
    for (const [scope, entries] of Object.entries(scopesRaw)) {
      if (!isObject(entries)) return null;
      const inner: Record<string, string | null> = {};
      for (const [key, value] of Object.entries(entries)) {
        if (value !== null && typeof value !== 'string') return null;
        setOwn(inner, key, value);
      }
      setOwn(scopes, scope, inner);
    }
  }
  return { imports, scopes };
}

function entryOf(entries: Record<string, string | null>, specifier: string): { found: boolean; value: string | null } {
  if (Object.hasOwn(entries, specifier)) return { found: true, value: entries[specifier]! };
  let best: string | null = null;
  for (const key of Object.keys(entries)) {
    if (key.endsWith('/') && specifier.startsWith(key) && (best === null || key.length > best.length)) best = key;
  }
  if (best === null) return { found: false, value: null };
  const base = entries[best]!;
  if (base === null) return { found: true, value: null };
  return { found: true, value: `${base}${specifier.slice(best.length)}` };
}

function scopePath(scope: string): string | null {
  const cut = scope.search(/[?#]/);
  const raw = cut < 0 ? scope : scope.slice(0, cut);
  if (raw === '.' || raw === './') return '';
  return resolveGamePath(scope, INDEX_HTML);
}

function importMapMatch(map: ImportMap | null, specifier: string, from: string = INDEX_HTML): { found: boolean; value: string | null } {
  if (map === null) return { found: false, value: null };
  let best: { prefix: string; entries: Record<string, string | null> } | null = null;
  for (const [scope, entries] of Object.entries(map.scopes)) {
    const prefix = scopePath(scope);
    if (prefix === null || !from.startsWith(prefix)) continue;
    if (best === null || prefix.length > best.prefix.length) best = { prefix, entries };
  }
  if (best !== null) {
    const scoped = entryOf(best.entries, specifier);
    if (scoped.found) return scoped;
  }
  return entryOf(map.imports, specifier);
}

function resolveSpecifier(specifier: string, from: string, map: ImportMap | null): string | null {
  if (isRelativeSpecifier(specifier)) return resolveGamePath(specifier, from);
  const match = importMapMatch(map, specifier, from);
  if (!match.found || match.value === null || !isRelativeRef(match.value)) return null;
  return resolveGamePath(match.value, INDEX_HTML);
}

// Static import and export-from specifiers, in source order, by a lexical scan: comments, strings,
// templates and regular expressions are skipped so their contents are never read as imports.
function moduleImports(source: string): string[] {
  const out: string[] = [];
  const n = source.length;
  let i = 0;
  let prev = '';

  const isIdentStart = (ch: string | undefined): boolean => ch !== undefined && /[A-Za-z_$]/.test(ch);
  const isIdentPart = (ch: string | undefined): boolean => ch !== undefined && /[A-Za-z0-9_$]/.test(ch);

  const skipTrivia = (): void => {
    for (;;) {
      while (i < n && /\s/.test(source[i]!)) i += 1;
      if (source.startsWith('//', i)) {
        const newline = source.indexOf('\n', i);
        i = newline < 0 ? n : newline + 1;
        continue;
      }
      if (source.startsWith('/*', i)) {
        const end = source.indexOf('*/', i + 2);
        i = end < 0 ? n : end + 2;
        continue;
      }
      return;
    }
  };

  const readString = (quote: string): string | null => {
    i += 1;
    let value = '';
    while (i < n) {
      const ch = source[i]!;
      if (ch === quote) {
        i += 1;
        return value;
      }
      if (ch === '\\') {
        const next = source[i + 1];
        if (next === undefined) return null;
        value += next === 'n' ? '\n' : next === 't' ? '\t' : next === 'r' ? '\r' : next;
        i += 2;
        continue;
      }
      if (ch === '\n') return null;
      value += ch;
      i += 1;
    }
    return null;
  };

  const skipTemplate = (): void => {
    i += 1;
    while (i < n) {
      const ch = source[i]!;
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '`') {
        i += 1;
        return;
      }
      i += 1;
    }
  };

  const skipRegex = (): void => {
    i += 1;
    let inClass = false;
    while (i < n) {
      const ch = source[i]!;
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '[') inClass = true;
      else if (ch === ']') inClass = false;
      else if (ch === '/' && !inClass) {
        i += 1;
        while (i < n && /[A-Za-z]/.test(source[i]!)) i += 1;
        return;
      } else if (ch === '\n') return;
      i += 1;
    }
  };

  const readWord = (): string => {
    const start = i;
    while (i < n && isIdentPart(source[i]!)) i += 1;
    return source.slice(start, i);
  };

  // Reads `import ... from 'x'`, `import 'x'`, `export ... from 'x'` and `export * from 'x'`.
  const clause = (allowExport: boolean): string | null => {
    for (;;) {
      skipTrivia();
      if (i >= n) return null;
      const ch = source[i]!;
      if (ch === '=' || ch === ';') return null;
      if (ch === '"' || ch === "'") {
        const value = readString(ch);
        if (value === null) return null;
        return value;
      }
      if (ch === '{' || ch === '}' || ch === ',' || ch === '*') {
        i += 1;
        continue;
      }
      if (isIdentStart(ch)) {
        const word = readWord();
        if (word === 'from') {
          skipTrivia();
          const next = source[i];
          if (next !== '"' && next !== "'") return null;
          const value = readString(next);
          return value;
        }
        if (word === 'as' || word === 'type') continue;
        continue;
      }
      return null;
    }
  };

  while (i < n) {
    skipTrivia();
    if (i >= n) break;
    const ch = source[i]!;
    if (ch === '"' || ch === "'") {
      readString(ch);
      prev = ch;
      continue;
    }
    if (ch === '`') {
      skipTemplate();
      prev = '`';
      continue;
    }
    if (ch === '/') {
      if (prev === '' || '([{,;:=!&|?+-*%^~<>'.includes(prev)) skipRegex();
      else i += 1;
      prev = '/';
      continue;
    }
    if (isIdentStart(ch)) {
      const word = readWord();
      prev = 'a';
      if (word === 'import') {
        skipTrivia();
        if (source[i] === '(' || source[i] === '.') continue;
        const spec = clause(false);
        if (spec !== null) out.push(spec);
        continue;
      }
      if (word === 'export') {
        skipTrivia();
        if (source[i] !== '*' && source[i] !== '{') continue;
        const spec = clause(true);
        if (spec !== null) out.push(spec);
        continue;
      }
      continue;
    }
    prev = ch;
    i += 1;
  }
  return out;
}

// ---------------------------------------------------------------- the dossier

interface SourceCode {
  norm: Uint8Array;
  text: string;
  fence: string;
  block: string;
  blockBytes: number;
  lines: number;
}

const lineCount = (bytes: Uint8Array): number => {
  if (bytes.length === 0) return 0;
  let count = 0;
  for (const b of bytes) if (b === 0x0a) count += 1;
  return bytes[bytes.length - 1] === 0x0a ? count : count + 1;
};

const fenceFor = (body: string): string => {
  let longest = 0;
  for (const run of body.match(/`+/g) ?? []) longest = Math.max(longest, run.length);
  return '`'.repeat(Math.max(3, longest + 1));
};

const languageOf = (path: string): string => {
  const ext = /\.([A-Za-z0-9]+)$/.exec(path)?.[1]?.toLowerCase() ?? '';
  if (ext === 'mjs' || ext === 'js') return 'js';
  if (ext === 'glsl' || ext === 'vert' || ext === 'frag') return 'glsl';
  if (ext === 'wgsl') return 'wgsl';
  if (ext === 'html') return 'html';
  if (ext === 'css') return 'css';
  if (ext === 'json') return 'json';
  return 'text';
};

const opensWith = (bytes: Uint8Array, magic: readonly number[]): boolean =>
  bytes.length >= magic.length && magic.every((b, idx) => bytes[idx] === b);

const extensionOf = (path: string): string => {
  const base = path.split('/').pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '(none)';
};

function gameBlockLines(tree: GameTree): string[] {
  const source = tree.files.filter((f) => f.cls === 'source');
  const vendored = tree.files.filter((f) => f.cls === 'vendored');
  const assets = tree.files.filter((f) => f.cls === 'asset');
  const sum = (list: readonly GameFile[]): number => list.reduce((total, f) => total + f.bytes, 0);
  const lines = [
    '## Game',
    '',
    `Source files: ${source.length} (${sum(source)} bytes)`,
    `Vendored files: ${vendored.length} (${sum(vendored)} bytes)`,
  ];
  if (vendored.length > 0) {
    const listed = vendored.slice(0, VENDORED_LISTED).map((f) => `game/${f.path} (${f.bytes} bytes)`);
    const more = vendored.length > VENDORED_LISTED ? `, and ${vendored.length - VENDORED_LISTED} more` : '';
    lines.push(`  ${listed.join(', ')}${more}`);
  }
  const byExt = new Map<string, { n: number; bytes: number }>();
  for (const f of assets) {
    const ext = extensionOf(f.path);
    const at = byExt.get(ext) ?? { n: 0, bytes: 0 };
    at.n += 1;
    at.bytes += f.bytes;
    byExt.set(ext, at);
  }
  const extText = [...byExt]
    .sort((a, b) => CODE(a[0], b[0]))
    .map(([ext, at]) => `${ext} ${at.n} (${at.bytes} bytes)`)
    .join(', ');
  lines.push(`Assets: ${extText === '' ? 'none' : extText}`);
  lines.push(`Totals: ${tree.count} files and directories (${tree.totalBytes} bytes)`);
  return lines;
}

function sourceHead(heading: string, code: SourceCode, language: string, room: number, tail: (hidden: number) => string): string | null {
  const total = code.lines;
  const lines = code.text.split('\n');
  const open = `${code.fence}${language}\n`;
  const close = `${code.fence}\n\n`;
  const note = (k: number): string => `[${total - k} of this file's ${total} lines not shown.]\n`;
  const fixed = byteLength(heading) + byteLength(open) + byteLength(close);
  let best = 0;
  let shown = 0;
  let raw = 0;
  for (let k = 1; k < total; k += 1) {
    shown += byteLength(lines[k - 1]!) + 1;
    raw = code.norm.indexOf(0x0a, raw) + 1;
    if (fixed + shown + byteLength(note(k)) + byteLength(tail(code.norm.length - raw)) <= room) best = k;
  }
  if (best === 0) return null;
  let rawEnd = 0;
  for (let k = 0; k < best; k += 1) rawEnd = code.norm.indexOf(0x0a, rawEnd) + 1;
  const head = lines.slice(0, best).map((line) => `${line}\n`).join('');
  return `${heading}${open}${head}${close}${note(best)}${tail(code.norm.length - rawEnd)}`;
}

const cutLine = (max: number, files: number, bytes: number): string =>
  `[Cut at ${max} bytes: ${files} file${files === 1 ? '' : 's'} and ${bytes} bytes of source left out.]\n`;

function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError(`canonicalJson: ${value} is not a finite number`);
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  if (typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) throw new TypeError('canonicalJson: only plain objects and arrays');
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort(CODE)
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(',')}}`;
  }
  throw new TypeError(`canonicalJson: a ${typeof value} has no JSON form`);
}

interface ImageFact {
  name: string;
  media_type: string;
  sha256: string;
  base64: string;
}

function readImages(dir: string, caps: DossierCaps): ImageFact[] {
  const shotsDir = join(dir, 'screenshots');
  let shotsStat;
  try {
    shotsStat = lstatSync(shotsDir);
  } catch {
    throw new DossierError('buildDossier: no screenshots/ directory: an entry hands in 3 or 4 renders of its game, the first by name the cover');
  }
  if (!shotsStat.isDirectory()) throw new DossierError('buildDossier: screenshots is not a directory: an entry hands in 3 or 4 renders of its game, the first by name the cover');

  let names: string[];
  try {
    names = readdirSync(shotsDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && !entry.name.startsWith('.'))
      .map((entry) => entry.name)
      .sort(CODE);
  } catch (err) {
    throw new DossierError(`buildDossier: screenshots/ cannot be read (${(err as Error).message})`);
  }
  const maxImages = Math.min(caps.screenshots?.max ?? DOSSIER_MAX_IMAGES, DOSSIER_MAX_IMAGES);
  const maxImageBytes = Math.min(caps.screenshots?.max_bytes ?? DOSSIER_MAX_IMAGE_BYTES, DOSSIER_MAX_IMAGE_BYTES);
  if (names.length === 0) throw new DossierError('buildDossier: screenshots/ holds no image: the first is the cover');
  if (names.length > maxImages) throw new DossierError(`buildDossier: screenshots/ holds ${names.length} files, over the ${maxImages} ${caps.screenshots?.max ? 'caps.screenshots.max allows' : 'a dossier holds'}`, 'screenshots.max');

  return names.map((name) => {
    if (!IMAGE_NAME.test(name)) {
      throw new DossierError(`buildDossier: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters, not starting with . or -`);
    }
    const path = join(shotsDir, name);
    const size = lstatSync(path).size;
    if (size > maxImageBytes) {
      throw new DossierError(`buildDossier: screenshots/${name} is ${size} bytes, over the ${maxImageBytes} ${caps.screenshots?.max_bytes ? 'caps.screenshots.max_bytes allows' : 'a dossier holds'}`, 'screenshots.max_bytes');
    }
    const bytes = new Uint8Array(readFileSync(path));
    if (bytes.length > maxImageBytes) {
      throw new DossierError(`buildDossier: screenshots/${name} is ${bytes.length} bytes, over the ${maxImageBytes} ${caps.screenshots?.max_bytes ? 'caps.screenshots.max_bytes allows' : 'a dossier holds'}`, 'screenshots.max_bytes');
    }
    const media_type = opensWith(bytes, PNG_MAGIC) ? 'image/png' : opensWith(bytes, JPEG_MAGIC) ? 'image/jpeg' : null;
    if (media_type === null) throw new DossierError(`buildDossier: screenshots/${name} is neither a PNG nor a JPEG`);
    return { name, media_type, sha256: createHash('sha256').update(bytes).digest('hex'), base64: Buffer.from(bytes).toString('base64') };
  });
}

function buildDossier(dir: string, caps: DossierCaps): Uint8Array {
  if (!Number.isSafeInteger(caps.text_max_bytes) || caps.text_max_bytes <= 0) {
    throw new DossierError(`buildDossier: caps.text_max_bytes must be a positive integer, not ${String(caps.text_max_bytes)}`, 'text_max_bytes');
  }
  if (caps.screenshots !== undefined) {
    const shots = caps.screenshots;
    if (typeof shots !== 'object' || shots === null) throw new DossierError('buildDossier: caps.screenshots must be an object {max, max_bytes}');
    for (const key of ['max', 'max_bytes'] as const) {
      const value = shots[key];
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
        throw new DossierError(`buildDossier: caps.screenshots.${key} must be a positive integer, not ${String(value)}`, `screenshots.${key}`);
      }
    }
  }
  for (const key of ['game_max_files', 'game_max_bytes', 'game_path_max_bytes'] as const) {
    const value = caps[key];
    if (value === undefined) continue;
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
      throw new DossierError(`buildDossier: caps.${key} must be a whole number, not ${String(value)}`, key);
    }
  }

  const gameDir = join(dir, 'game');
  const tree = readGameTree(gameDir, {
    game_max_files: caps.game_max_files ?? Number.POSITIVE_INFINITY,
    game_max_bytes: caps.game_max_bytes ?? Number.POSITIVE_INFINITY,
    game_path_max_bytes: caps.game_path_max_bytes ?? GAME_PATH_MAX_BYTES,
  });

  const index = tree.files.find((f) => f.path === INDEX_HTML);
  if (index === undefined) throw new DossierError('buildDossier: game/index.html: no such file: a game is a directory of static files, its index.html at its root');
  if (index.bytes > INDEX_HTML_MAX_BYTES) throw new DossierError(`buildDossier: game/index.html: ${index.bytes} bytes, over the ${INDEX_HTML_MAX_BYTES} a page may be`);
  const htmlBytes = new Uint8Array(readFileSync(join(gameDir, INDEX_HTML)));
  const facts = pageFacts(decode(htmlBytes));

  const sources: { path: string; bytes: Uint8Array }[] = tree.files
    .filter((f) => f.cls === 'source')
    .map((f) => ({ path: f.path, bytes: new Uint8Array(readFileSync(join(gameDir, f.path))) }));
  const byPath = new Map(sources.map((s) => [s.path, s]));
  const importMap = parseImportMap(facts);
  const ordered = (() => {
    const order: string[] = [];
    const seen = new Set<string>();
    const visit = (path: string, walk: boolean): void => {
      if (seen.has(path) || !MODULE_NAME.test(path) || !byPath.has(path)) return;
      seen.add(path);
      order.push(path);
      if (!walk) return;
      for (const specifier of moduleImports(decode(byPath.get(path)!.bytes))) {
        const target = resolveSpecifier(specifier, path, importMap);
        if (target !== null) visit(target, true);
      }
    };
    for (const script of facts.scripts) {
      if (script.type !== 'module') {
        const classic = script.type === '' || [
          'application/ecmascript',
          'application/javascript',
          'application/x-ecmascript',
          'application/x-javascript',
          'text/ecmascript',
          'text/javascript',
          'text/javascript1.0',
          'text/javascript1.1',
          'text/javascript1.2',
          'text/javascript1.3',
          'text/javascript1.4',
          'text/javascript1.5',
          'text/jscript',
          'text/livescript',
          'text/x-ecmascript',
          'text/x-javascript',
        ].includes(script.type.split(';')[0]!.trim());
        if (classic && script.src !== null && isRelativeRef(script.src)) {
          const target = resolveGamePath(script.src, INDEX_HTML);
          if (target !== null) visit(target, false);
        }
        continue;
      }
      if (script.src !== null) {
        const target = isRelativeRef(script.src) ? resolveGamePath(script.src, INDEX_HTML) : resolveSpecifier(script.src, INDEX_HTML, importMap);
        if (target !== null) visit(target, true);
      } else {
        for (const specifier of moduleImports(script.text)) {
          const target = resolveSpecifier(specifier, INDEX_HTML, importMap);
          if (target !== null) visit(target, true);
        }
      }
    }
    return order.filter((path) => path !== INDEX_HTML);
  })();
  const seen = new Set<string>([INDEX_HTML, ...ordered]);
  const rest = sources.map((s) => s.path).filter((path) => !seen.has(path)).sort(CODE);
  const order = [INDEX_HTML, ...ordered, ...rest];

  const codes = new Map<string, SourceCode>();
  const codeOf = (path: string): SourceCode | null => {
    const cached = codes.get(path);
    if (cached !== undefined) return cached;
    const file = byPath.get(path);
    if (file === undefined) return null;
    const text = decode(file.bytes);
    const fence = fenceFor(text);
    const block = `${fence}${languageOf(path)}\n${text}${text.endsWith('\n') ? '' : '\n'}${fence}\n\n`;
    const code: SourceCode = { norm: file.bytes, text, fence, block, blockBytes: byteLength(block), lines: lineCount(file.bytes) };
    codes.set(path, code);
    return code;
  };

  const sections = order.map((path) => {
    const code = codeOf(path);
    const bytes = code === null ? 0 : code.norm.length;
    const heading = `### game/${path} (${code === null ? 0 : code.lines} ${code === null || code.lines === 1 ? 'line' : 'lines'}, ${bytes} bytes)\n\n`;
    return { heading, path, block: code === null ? null : code.block, size: byteLength(heading) + (code === null ? 0 : code.blockBytes), bytes, code };
  });
  const restBytes = new Array<number>(sections.length + 1).fill(0);
  for (let k = sections.length - 1; k >= 0; k -= 1) restBytes[k] = restBytes[k + 1]! + (k + 1 < sections.length ? sections[k + 1]!.bytes : 0);

  const head = [...gameBlockLines(tree), '', '## Sources', '', ''].join('\n');
  let out = head;
  let used = byteLength(head);
  let kept = 0;
  for (; kept < sections.length; kept += 1) {
    const section = sections[kept]!;
    const remaining = sections.length - kept - 1;
    const tail = remaining === 0 ? 0 : byteLength(cutLine(caps.text_max_bytes, remaining, restBytes[kept]!));
    if (used + section.size + tail > caps.text_max_bytes) break;
    out += section.block === null ? section.heading : `${section.heading}${section.block}`;
    used += section.size;
  }
  if (kept < sections.length) {
    const first = sections[kept]!;
    const remaining = sections.length - kept - 1;
    const after = restBytes[kept]!;
    const part = first.code === null ? null : sourceHead(first.heading, first.code, languageOf(first.path), caps.text_max_bytes - used, (hidden) => cutLine(caps.text_max_bytes, remaining, after + hidden));
    out += part ?? cutLine(caps.text_max_bytes, remaining + 1, after + first.bytes);
  }
  if (byteLength(out) > caps.text_max_bytes) {
    throw new DossierError(`buildDossier: caps.text_max_bytes ${caps.text_max_bytes} cannot hold even the Game block and the cut line`, 'text_max_bytes');
  }

  const images = readImages(dir, caps);
  const doc = { schema: SCHEMA, cover: 0, text: out.replace(/\n+$/, '\n'), images };
  const json = canonicalJson(doc);
  if (Buffer.byteLength(json) > DOSSIER_MAX_BYTES) throw new DossierError(`buildDossier: the dossier is ${Buffer.byteLength(json)} bytes, over the ${DOSSIER_MAX_BYTES} one holds`);
  return new Uint8Array(Buffer.from(json, 'utf8'));
}

// ---------------------------------------------------------------- the entry

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: GAME_PATH_MAX_BYTES,
};

try {
  mkdirSync(out, { recursive: true });
  // Rebuild the handed-in tree from this entry's own files, so a stale output cannot leak into the dossier.
  for (const dir of ['game', 'screenshots']) {
    rmSync(join(out, dir), { recursive: true, force: true });
    cpSync(join(here, dir), join(out, dir), { recursive: true });
  }
  const bytes = buildDossier(out, caps);
  writeFileSync(join(out, 'dossier.json'), bytes);
  const images = readImages(out, caps);
  console.log(`dossier.json: ${bytes.length} bytes, ${images.length} screenshots, ${join(out, 'dossier.json')}`);
} catch (err) {
  if (err instanceof DossierError) {
    console.error(`main.ts: no dossier.json written: ${err.message}`);
    process.exitCode = 1;
  } else {
    throw err;
  }
}