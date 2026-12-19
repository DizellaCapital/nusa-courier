#!/usr/bin/env node
/**
 * NUSA COURIER — the entry's own build step.
 *
 * The game is the static site in game/ (plain ES modules, no build step, no network
 * requests). This program copies game/ and screenshots/ into the output directory and
 * writes dossier.json there: the makefun/dossier/v1 document the judge reads. It does the
 * whole job itself instead of calling out to a library — it walks game/, reads the page's
 * script tags, follows the module graph to learn the order the page loads sources in,
 * renders every source into a fenced block, and packs that text together with the
 * screenshots into canonical JSON.
 *
 * Run with Node 22+ (type stripping is built in):
 *
 *   node main.ts
 *   MAKEFUN_OUTPUT_DIR=out node main.ts
 */

import { cpSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCHEMA = 'makefun/dossier/v1';

/** The caps the scorer hands the builder; the program refuses to write past any of them. */
const LIMITS = {
  text: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_files: 993,
  game_bytes: 50331648,
  path_bytes: 1000,
  index_bytes: 1024 * 1024,
  dossier_bytes: 4 * 1024 * 1024,
};

const SOURCE_EXTENSIONS = ['html', 'js', 'mjs', 'css', 'glsl', 'vert', 'frag', 'wgsl', 'json'];
const MODULE_EXTENSION = /\.(?:js|mjs)$/i;
const MINIFIED_EXTENSION = /\.min\.(?:js|mjs|css)$/i;
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_MAGIC = [0xff, 0xd8, 0xff];
const INDEX_HTML = 'index.html';

// The MIME types a classic <script> may carry and still run as a classic script.
const CLASSIC_TYPES = new Set([
  '',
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
]);

const utf8 = new TextDecoder();

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const byteLength = (value: string): number => Buffer.byteLength(value, 'utf8');
const decode = (bytes: Uint8Array): string => utf8.decode(bytes);
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

class Refusal extends Error {
  readonly limit: string | null;

  constructor(message: string, limit: string | null = null) {
    super(message);
    this.name = 'Refusal';
    this.limit = limit;
  }
}

// ---------------------------------------------------------------- the game tree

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

function classify(path: string): FileClass {
  const segments = path.split('/');
  const base = segments[segments.length - 1]!;
  const folders = segments.slice(0, -1);
  if (folders.includes('vendor') || MINIFIED_EXTENSION.test(base)) return 'vendored';
  return SOURCE_EXTENSIONS.includes(base.split('.').pop()?.toLowerCase() ?? '') ? 'source' : 'asset';
}

function readGameTree(gameDir: string): GameTree {
  let root;
  try {
    root = lstatSync(gameDir);
  } catch {
    throw new Refusal('game/: no such directory: a game is a directory of static files, its index.html at its root');
  }
  if (!root.isDirectory()) throw new Refusal('game/: not a directory (a game is a directory of static files)');

  const files: GameFile[] = [];
  const directories: string[] = [];
  let count = 0;
  let totalBytes = 0;

  const walk = (absolute: string, relative: string): void => {
    let entries;
    try {
      entries = readdirSync(absolute, { withFileTypes: true });
    } catch (err) {
      throw new Refusal(`game/${relative === '' ? '' : `${relative}/`}: cannot be read (${(err as Error).message})`);
    }
    for (const entry of entries) {
      const path = relative === '' ? entry.name : `${relative}/${entry.name}`;
      const pathBytes = byteLength(path);
      if (pathBytes > LIMITS.path_bytes) {
        throw new Refusal(`game/${path}: a path of ${pathBytes} bytes, over the ${LIMITS.path_bytes} allowed`, 'game_path_max_bytes');
      }
      count += 1;
      if (count > LIMITS.game_files) {
        throw new Refusal(`game/: holds more than the ${LIMITS.game_files} files and directories allowed`, 'game_max_files');
      }
      let stat;
      try {
        stat = lstatSync(join(absolute, entry.name));
      } catch {
        throw new Refusal(`game/${path}: cannot be read`);
      }
      if (stat.isDirectory()) {
        directories.push(path);
        walk(join(absolute, entry.name), path);
      } else if (stat.isFile()) {
        totalBytes += stat.size;
        if (totalBytes > LIMITS.game_bytes) {
          throw new Refusal(`game/: its files come to more than the ${LIMITS.game_bytes} bytes allowed`, 'game_max_bytes');
        }
        files.push({ path, bytes: stat.size, cls: classify(path) });
      } else {
        throw new Refusal(`game/${path}: a symbolic link or special file (game/ holds plain files and directories only)`);
      }
    }
  };

  walk(gameDir, '');
  files.sort((a, b) => cmp(a.path, b.path));
  directories.sort(cmp);
  return { files, directories, count, totalBytes };
}

// ---------------------------------------------------------------- the page

interface ScriptFact {
  src: string | null;
  type: string;
  text: string;
}

interface ImportMapFact {
  value: unknown;
  error: string | null;
}

interface PageFacts {
  scripts: ScriptFact[];
  importMaps: ImportMapFact[];
}

const RESOURCE_TAGS = ['img', 'source', 'video', 'audio', 'iframe'] as const;

/** The index of the '>' that closes a tag, respecting quoted attribute values. */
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

/** Every attribute of a tag as a lowercased-name → value map. */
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
        const valueStart = i;
        while (i < body.length && !/[\s>]/.test(body[i]!)) i += 1;
        value = body.slice(valueStart, i);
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

/**
 * Reads the page's script tags and its single import map. `<link>` and media references are
 * not part of the dossier, so they are not collected here; the grader checks those separately.
 */
function pageFacts(html: string): PageFacts {
  const scripts: ScriptFact[] = [];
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
      const close = closeIndexOf(html, end + 1, 'script');
      const body = src === null ? html.slice(end + 1, close < 0 ? html.length : close) : '';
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
        scripts.push({ src, type, text: body });
      }
      i = close < 0 ? html.length : close + 8;
      continue;
    }
    const tag = RESOURCE_TAGS.find((name) => rest.startsWith(name) && !/[A-Za-z0-9]/.test(html[at + 1 + name.length] ?? ''));
    if (tag !== undefined) {
      const end = tagEnd(html, at + 1 + tag.length);
      if (end < 0) break;
      i = end + 1;
      continue;
    }
    const end = tagEnd(html, at + 1);
    i = end < 0 ? html.length : end + 1;
  }
  return { scripts, importMaps };
}

// ---------------------------------------------------------------- the import map

interface ImportMap {
  imports: Record<string, string | null>;
  scopes: Record<string, Record<string, string | null>>;
}

const URI_SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;

function isAbsoluteUrl(ref: string): boolean {
  return URI_SCHEME.test(ref) || ref.startsWith('//');
}

/** A bare relative reference: one that does not name another scheme and is not root-relative. */
function isRelativeRef(ref: string): boolean {
  return ref.length > 0 && !isAbsoluteUrl(ref) && !ref.startsWith('/');
}

function isRelativeSpecifier(specifier: string): boolean {
  return specifier === '.' || specifier === '..' || specifier.startsWith('./') || specifier.startsWith('../');
}

function setOwn<T>(target: Record<string, T>, key: string, value: T): void {
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Resolves a reference against a file inside game/, walking '..' and '.' segments out. */
function resolveGamePath(ref: string, from: string): string | null {
  const cut = ref.search(/[?#]/);
  const raw = cut < 0 ? ref : ref.slice(0, cut);
  if (raw === '') return null;
  const parts = from.split('/').slice(0, -1);
  const segments = raw.startsWith('/') ? [] : parts;
  if (raw.startsWith('/') && raw.indexOf('..') >= 0) {
    // Root-relative refs still may not climb above the game root.
    for (const seg of raw.split('/')) {
      if (seg === '' || seg === '.') continue;
      if (seg === '..') {
        if (segments.length === 0) return null;
        segments.pop();
      } else segments.push(seg);
    }
    return segments.length === 0 ? null : segments.join('/');
  }
  for (const seg of raw.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (segments.length === 0) return null;
      segments.pop();
      continue;
    }
    segments.push(seg);
  }
  return segments.length === 0 ? null : segments.join('/');
}

function entryOf(entries: Record<string, string | null>, specifier: string): { found: boolean; value: string | null } {
  if (Object.hasOwn(entries, specifier)) return { found: true, value: entries[specifier]! };
  let best: string | null = null;
  for (const key of Object.keys(entries)) {
    if (key.endsWith('/') && specifier.startsWith(key) && (best === null || key.length > best.length)) best = key;
  }
  if (best === null) return { found: false, value: null };
  const base = entries[best]!;
  return { found: true, value: base === null ? null : `${base}${specifier.slice(best.length)}` };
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

function parseImportMap(facts: PageFacts): ImportMap | null {
  if (facts.importMaps.length !== 1) return null;
  const only = facts.importMaps[0]!;
  if (only.error !== null || !isObject(only.value)) return null;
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

// ---------------------------------------------------------------- the module graph

type Token =
  | { kind: 'ident'; value: string }
  | { kind: 'string'; value: string }
  | { kind: 'number'; value: string }
  | { kind: 'punct'; value: string };

const WORD_BREAKS = /[\s{}'"(),;=:/*%<>!&|?~^@[\]#+.]/;

/** Reads a string literal starting at `i` (on the quote) and returns the index after its closing quote. */
function skipQuoted(source: string, i: number): number {
  const quote = source[i]!;
  i += 1;
  const n = source.length;
  while (i < n) {
    const ch = source[i]!;
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === quote) return i + 1;
    i += 1;
  }
  return n;
}

/** Skips a template literal starting at the backtick; `${}` expressions are skipped recursively. */
function skipTemplate(source: string, i: number): number {
  const n = source.length;
  i += 1;
  while (i < n) {
    const ch = source[i]!;
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '`') return i + 1;
    if (ch === '$' && source[i + 1] === '{') {
      i = skipBraced(source, i + 2);
      continue;
    }
    i += 1;
  }
  return n;
}

/** Skips a braced expression starting just after '{'; returns the index after the matching '}'. */
function skipBraced(source: string, i: number): number {
  const n = source.length;
  let depth = 1;
  while (i < n) {
    const ch = source[i]!;
    if (ch === '"' || ch === "'") {
      i = skipQuoted(source, i);
      continue;
    }
    if (ch === '`') {
      i = skipTemplate(source, i);
      continue;
    }
    if (ch === '/' && source[i + 1] === '/') {
      const newline = source.indexOf('\n', i);
      i = newline < 0 ? n : newline + 1;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      i = end < 0 ? n : end + 2;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
    i += 1;
  }
  return n;
}

/** Splits a module into tokens, leaving comments, strings (as their values), templates and regexes out of the way. */
function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  const n = source.length;
  let i = 0;
  let previous: Token | null = null;

  const push = (token: Token): void => {
    tokens.push(token);
    previous = token;
  };

  while (i < n) {
    const ch = source[i]!;

    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '/' && source[i + 1] === '/') {
      const newline = source.indexOf('\n', i);
      i = newline < 0 ? n : newline + 1;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      i = end < 0 ? n : end + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      let value = '';
      i += 1;
      while (i < n) {
        const current = source[i]!;
        if (current === '\\') {
          const escaped = source[i + 1];
          if (escaped === 'n') value += '\n';
          else if (escaped === 't') value += '\t';
          else if (escaped === 'r') value += '\r';
          else if (escaped === 'b') value += '\b';
          else if (escaped === 'f') value += '\f';
          else if (escaped === 'v') value += '\v';
          else if (escaped === '0') value += '\0';
          else if (escaped === 'x' || escaped === 'u') {
            const width = escaped === 'x' ? 2 : 4;
            const hex = source.slice(i + 2, i + 2 + width);
            if (/^[0-9a-fA-F]+$/.test(hex)) {
              value += String.fromCharCode(Number.parseInt(hex, 16));
              i += 2 + width;
              continue;
            }
            value += escaped;
            i += 2;
            continue;
          }
          if (escaped === '\n' || escaped === '\r') {
            i += 2;
            continue;
          }
          value += escaped ?? '';
          i += 2;
          continue;
        }
        if (current === '"' || current === "'") {
          i += 1;
          break;
        }
        if (current === '\n' || current === '\r') break; // unterminated: keep what we have
        value += current;
        i += 1;
      }
      push({ kind: 'string', value });
      continue;
    }
    if (ch === '`') {
      i = skipTemplate(source, i);
      push({ kind: 'punct', value: '`<template>`' });
      continue;
    }

    // A regular expression literal, only where a division cannot start.
    const regexAllowed =
      previous === null ||
      (previous.kind === 'punct' && '([{,;:=!&|?+-*%^~<>'.includes(previous.value)) ||
      (previous.kind === 'ident' &&
        ['return', 'typeof', 'instanceof', 'in', 'new', 'delete', 'void', 'of', 'else', 'do', 'yield', 'await'].includes(previous.value));
    if (ch === '/' && regexAllowed) {
      i += 1;
      let inClass = false;
      while (i < n) {
        const current = source[i]!;
        if (current === '\\') {
          i += 2;
          continue;
        }
        if (current === '[') inClass = true;
        else if (current === ']') inClass = false;
        else if (current === '/' && !inClass) {
          i += 1;
          while (i < n && /[A-Za-z]/.test(source[i]!)) i += 1;
          break;
        } else if (current === '\n' || current === '\r') break;
        i += 1;
      }
      push({ kind: 'punct', value: '/<regex>/' });
      continue;
    }

    if (/[0-9]/.test(ch)) {
      const start = i;
      while (i < n && /[0-9A-Za-z_.]/.test(source[i]!)) i += 1;
      push({ kind: 'number', value: source.slice(start, i) });
      continue;
    }

    if (!WORD_BREAKS.test(ch)) {
      const start = i;
      while (i < n && !WORD_BREAKS.test(source[i]!)) i += 1;
      push({ kind: 'ident', value: source.slice(start, i) });
      continue;
    }

    push({ kind: 'punct', value: ch });
    i += 1;
  }

  return tokens;
}

/**
 * The static import and export-from specifiers of a module, in source order. Dynamic
 * import() calls and export declarations are not static imports, so they are skipped.
 */
function staticSpecifiers(tokens: readonly Token[]): string[] {
  const found: string[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    if (token.kind !== 'ident') continue;
    if (token.value !== 'import' && token.value !== 'export') continue;
    const spec = clauseSpecifier(tokens, i);
    if (spec !== null) found.push(spec);
  }
  return found;
}

function clauseSpecifier(tokens: readonly Token[], start: number): string | null {
  const keyword = tokens[start]!.value;
  let j = start + 1;
  const first = tokens[j];
  if (first === undefined) return null;
  if (first.kind === 'punct' && first.value === '(') return null; // import(...) is dynamic
  if (first.kind === 'string') return keyword === 'import' ? first.value : null; // export default 'x' is not a re-export
  if (keyword === 'export') {
    if (!(first.kind === 'punct' && (first.value === '*' || first.value === '{'))) return null;
  } else if (!(first.kind === 'ident' || (first.kind === 'punct' && (first.value === '*' || first.value === '{')))) {
    return null;
  }
  j += 1;
  if (keyword === 'import' && j < tokens.length && tokens[j]!.kind === 'punct' && tokens[j]!.value === '.') return null; // import.meta
  let sawFrom = false;
  while (j < tokens.length) {
    const token = tokens[j]!;
    if (token.kind === 'string') return sawFrom ? token.value : null;
    if (token.kind === 'ident') {
      if (token.value === 'from') {
        sawFrom = true;
        j += 1;
        continue;
      }
      if (token.value === 'as') {
        j += 2;
        continue;
      }
      j += 1;
      continue;
    }
    if (token.kind === 'punct') {
      if (token.value === ';' || token.value === '=' || token.value === '(') return null;
      j += 1;
      continue;
    }
    return null;
  }
  return null;
}

// ---------------------------------------------------------------- loading order

function languageOf(path: string): string {
  const ext = /\.([A-Za-z0-9]+)$/.exec(path)?.[1]?.toLowerCase() ?? '';
  if (ext === 'mjs' || ext === 'js') return 'js';
  if (ext === 'glsl' || ext === 'vert' || ext === 'frag') return 'glsl';
  if (ext === 'wgsl') return 'wgsl';
  if (ext === 'html') return 'html';
  if (ext === 'css') return 'css';
  if (ext === 'json') return 'json';
  return 'text';
}

function extensionOf(path: string): string {
  const base = path.split('/').pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '(none)';
}

const lineCount = (bytes: Uint8Array): number => {
  if (bytes.length === 0) return 0;
  let count = 0;
  for (const b of bytes) if (b === 0x0a) count += 1;
  return bytes[bytes.length - 1] === 0x0a ? count : count + 1;
};

const fenceFor = (text: string): string => {
  let longest = 0;
  for (const run of text.match(/`+/g) ?? []) longest = Math.max(longest, run.length);
  return '`'.repeat(Math.max(3, longest + 1));
};

interface SourceSection {
  path: string;
  bytes: Uint8Array;
  text: string;
  lines: number;
  fence: string;
  language: string;
  block: string;
  heading: string;
  /** Byte offset just after each line's LF; lineEnds[k] is the end of the first k lines. */
  lineEnds: number[];
}

function makeSection(path: string, bytes: Uint8Array): SourceSection {
  const text = decode(bytes);
  const fence = fenceFor(text);
  const block = `${fence}${languageOf(path)}\n${text}${text.endsWith('\n') ? '' : '\n'}${fence}\n\n`;
  const lineEnds: number[] = [0];
  for (let i = 0; i < bytes.length; i += 1) if (bytes[i] === 0x0a) lineEnds.push(i + 1);
  return {
    path,
    bytes,
    text,
    lines: lineCount(bytes),
    fence,
    language: languageOf(path),
    block,
    heading: `### game/${path} (${lineCount(bytes)} ${lineCount(bytes) === 1 ? 'line' : 'lines'}, ${bytes.length} bytes)\n\n`,
    lineEnds,
  };
}

/** The order the page loads its sources in: index.html first, then its modules depth-first, then the rest by path. */
function loadOrder(files: Map<string, Uint8Array>, facts: PageFacts, map: ImportMap | null): string[] {
  const order: string[] = [];
  const seen = new Set<string>();
  const visit = (path: string, walk: boolean): void => {
    if (seen.has(path) || !MODULE_EXTENSION.test(path) || !files.has(path)) return;
    seen.add(path);
    order.push(path);
    if (!walk) return;
    for (const specifier of staticSpecifiers(tokenize(decode(files.get(path)!)))) {
      const target = resolveSpecifier(specifier, path, map);
      if (target !== null) visit(target, true);
    }
  };

  for (const script of facts.scripts) {
    if (script.type !== 'module') {
      // A classic script runs where it stands and imports nothing; an import map does not apply to it.
      if (CLASSIC_TYPES.has(script.type) && script.src !== null && isRelativeRef(script.src)) {
        const target = resolveGamePath(script.src, INDEX_HTML);
        if (target !== null) visit(target, false);
      }
      continue;
    }
    if (script.src !== null) {
      const target = isRelativeRef(script.src) ? resolveGamePath(script.src, INDEX_HTML) : resolveSpecifier(script.src, INDEX_HTML, map);
      if (target !== null) visit(target, true);
    } else {
      for (const specifier of staticSpecifiers(tokenize(script.text))) {
        const target = resolveSpecifier(specifier, INDEX_HTML, map);
        if (target !== null) visit(target, true);
      }
    }
  }

  return order.filter((path) => path !== INDEX_HTML);
}

// ---------------------------------------------------------------- the text

const VENDORED_LISTED = 24;

function gameBlock(tree: GameTree): string[] {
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
  const byExtension = new Map<string, { n: number; bytes: number }>();
  for (const f of assets) {
    const ext = extensionOf(f.path);
    const entry = byExtension.get(ext) ?? { n: 0, bytes: 0 };
    entry.n += 1;
    entry.bytes += f.bytes;
    byExtension.set(ext, entry);
  }
  const assetsText = [...byExtension]
    .sort((a, b) => cmp(a[0], b[0]))
    .map(([ext, entry]) => `${ext} ${entry.n} (${entry.bytes} bytes)`)
    .join(', ');
  lines.push(`Assets: ${assetsText === '' ? 'none' : assetsText}`);
  lines.push(`Totals: ${tree.count} files and directories (${tree.totalBytes} bytes)`);
  return lines;
}

const cutLine = (files: number, bytes: number): string =>
  `[Cut at ${LIMITS.text} bytes: ${files} file${files === 1 ? '' : 's'} and ${bytes} bytes of source left out.]\n`;

/**
 * The first source that does not fit whole: its heading, as many of its complete lines as fit
 * in `room`, the fence closed, how many of its lines are hidden, and the cut line for the rest.
 */
function partialSection(section: SourceSection, room: number, tail: (hidden: number) => string): string | null {
  const total = section.lines;
  if (total < 2) return null;
  const lines = section.text.split('\n');
  const open = `${section.fence}${section.language}\n`;
  const close = `${section.fence}\n\n`;
  const note = (shown: number): string => `[${total - shown} of this file's ${total} lines not shown.]\n`;
  const fixed = byteLength(section.heading) + byteLength(open) + byteLength(close);
  let best = 0;
  let shown = 0;
  for (let k = 1; k < total; k += 1) {
    shown += byteLength(lines[k - 1]!) + 1;
    const hidden = section.bytes.length - (section.lineEnds[k] ?? section.bytes.length);
    if (fixed + shown + byteLength(note(k)) + byteLength(tail(hidden)) <= room) best = k;
  }
  if (best === 0) return null;
  const head = lines.slice(0, best).map((line) => `${line}\n`).join('');
  return `${section.heading}${open}${head}${close}${note(best)}${tail(section.bytes.length - (section.lineEnds[best] ?? section.bytes.length))}`;
}

function renderText(tree: GameTree, sections: SourceSection[], order: string[]): string {
  const head = [...gameBlock(tree), '', '## Sources', '', ''].join('\n');
  const bytesAfter: number[] = new Array<number>(sections.length + 1).fill(0);
  for (let k = sections.length - 1; k >= 0; k -= 1) bytesAfter[k] = bytesAfter[k + 1]! + (k + 1 < sections.length ? sections[k + 1]!.bytes.length : 0);

  const byPath = new Map(sections.map((section) => [section.path, section]));
  const ordered = order.map((path) => byPath.get(path)).filter((section): section is SourceSection => section !== undefined);

  let out = head;
  let used = byteLength(head);
  let kept = 0;
  for (; kept < ordered.length; kept += 1) {
    const section = ordered[kept]!;
    const remaining = ordered.length - kept - 1;
    const tailBytes = remaining === 0 ? 0 : byteLength(cutLine(remaining, bytesAfter[kept]!));
    const sectionBytes = byteLength(section.heading) + byteLength(section.block);
    if (used + sectionBytes + tailBytes > LIMITS.text) break;
    out += section.heading + section.block;
    used += sectionBytes;
  }
  if (kept < ordered.length) {
    const section = ordered[kept]!;
    const remaining = ordered.length - kept - 1;
    const after = bytesAfter[kept]!;
    const part = partialSection(section, LIMITS.text - used, (hidden) => cutLine(remaining, after + hidden));
    out += part ?? cutLine(remaining + 1, after + section.bytes.length);
  }
  return out.replace(/\n+$/, '\n');
}

// ---------------------------------------------------------------- the dossier

interface ImageFact {
  name: string;
  media_type: string;
  sha256: string;
  base64: string;
}

function readImages(dir: string): ImageFact[] {
  const shotsDir = join(dir, 'screenshots');
  let shotsStat;
  try {
    shotsStat = lstatSync(shotsDir);
  } catch {
    throw new Refusal('buildDossier: no screenshots/ directory: an entry hands in 3 or 4 renders of its game, the first by name the cover');
  }
  if (!shotsStat.isDirectory()) {
    throw new Refusal('buildDossier: screenshots is not a directory: an entry hands in 3 or 4 renders of its game, the first by name the cover');
  }

  let names: string[];
  try {
    names = readdirSync(shotsDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && !entry.name.startsWith('.'))
      .map((entry) => entry.name)
      .sort(cmp);
  } catch (err) {
    throw new Refusal(`buildDossier: screenshots/ cannot be read (${(err as Error).message})`);
  }

  const maxImages = Math.min(LIMITS.screenshots.max, 8);
  const maxImageBytes = Math.min(LIMITS.screenshots.max_bytes, 4 * 1024 * 1024);
  if (names.length === 0) throw new Refusal('buildDossier: screenshots/ holds no image: the first is the cover');
  if (names.length > maxImages) {
    throw new Refusal(`buildDossier: screenshots/ holds ${names.length} files, over the ${maxImages} the caps allow`, 'screenshots.max');
  }

  return names.map((name) => {
    if (!IMAGE_NAME.test(name)) {
      throw new Refusal(`buildDossier: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters, not starting with . or -`);
    }
    const path = join(shotsDir, name);
    const size = lstatSync(path).size;
    if (size > maxImageBytes) {
      throw new Refusal(`buildDossier: screenshots/${name} is ${size} bytes, over the ${maxImageBytes} the caps allow`, 'screenshots.max_bytes');
    }
    const bytes = new Uint8Array(readFileSync(path));
    if (bytes.length > maxImageBytes) {
      throw new Refusal(`buildDossier: screenshots/${name} is ${bytes.length} bytes, over the ${maxImageBytes} the caps allow`, 'screenshots.max_bytes');
    }
    const mediaType = opensWith(bytes, PNG_MAGIC) ? 'image/png' : opensWith(bytes, JPEG_MAGIC) ? 'image/jpeg' : null;
    if (mediaType === null) throw new Refusal(`buildDossier: screenshots/${name} is neither a PNG nor a JPEG`);
    return { name, media_type: mediaType, sha256: sha256(bytes), base64: Buffer.from(bytes).toString('base64') };
  });
}

const opensWith = (bytes: Uint8Array, magic: readonly number[]): boolean =>
  bytes.length >= magic.length && magic.every((value, index) => bytes[index] === value);

/** JSON with every object's keys in code-unit order and no whitespace: one spelling per value. */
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
      .sort(cmp)
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(',')}}`;
  }
  throw new TypeError(`canonicalJson: a ${typeof value} has no JSON form`);
}

function buildDossier(dir: string): Uint8Array {
  const gameDir = join(dir, 'game');
  const tree = readGameTree(gameDir);

  const index = tree.files.find((f) => f.path === INDEX_HTML);
  if (index === undefined) throw new Refusal('buildDossier: game/index.html: no such file: a game is a directory of static files, its index.html at its root');
  if (index.bytes > LIMITS.index_bytes) throw new Refusal(`buildDossier: game/index.html: ${index.bytes} bytes, over the ${LIMITS.index_bytes} a page may be`);

  const files = new Map<string, Uint8Array>();
  for (const file of tree.files) {
    if (file.cls === 'source') files.set(file.path, new Uint8Array(readFileSync(join(gameDir, file.path))));
  }

  const page = pageFacts(decode(new Uint8Array(readFileSync(join(gameDir, INDEX_HTML)))));
  const map = parseImportMap(page);
  const ordered = loadOrder(files, page, map);
  const seen = new Set<string>([INDEX_HTML, ...ordered]);
  const rest = [...files.keys()].filter((path) => !seen.has(path)).sort(cmp);
  const order = [INDEX_HTML, ...ordered, ...rest];

  const sections = order.map((path) => {
    const bytes = files.get(path) ?? new Uint8Array(0);
    return makeSection(path, bytes);
  });

  const text = renderText(tree, sections, order);
  const images = readImages(dir);
  const document = { schema: SCHEMA, cover: 0, text, images };
  const json = canonicalJson(document);
  if (byteLength(json) > LIMITS.dossier_bytes) {
    throw new Refusal(`buildDossier: the dossier is ${byteLength(json)} bytes, over the ${LIMITS.dossier_bytes} one holds`);
  }
  return new Uint8Array(Buffer.from(json, 'utf8'));
}

// ---------------------------------------------------------------- the entry

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const repo = here;

try {
  mkdirSync(out, { recursive: true });
  // Hand the tree to the output directory fresh, so a stale build cannot leak into the dossier.
  if (resolve(out) !== resolve(repo)) {
    for (const dir of ['game', 'screenshots']) {
      rmSync(join(out, dir), { recursive: true, force: true });
      cpSync(join(repo, dir), join(out, dir), { recursive: true });
    }
  }
  const bytes = buildDossier(resolve(out) === resolve(repo) ? repo : out);
  writeFileSync(join(out, 'dossier.json'), bytes);
  const images = readImages(resolve(out) === resolve(repo) ? repo : out);
  console.log(`dossier.json: ${bytes.length} bytes, ${images.length} screenshots, ${join(out, 'dossier.json')}`);
} catch (err) {
  if (err instanceof Refusal) {
    console.error(`main.ts: no dossier.json written: ${err.message}`);
    process.exitCode = 1;
  } else {
    throw err;
  }
}