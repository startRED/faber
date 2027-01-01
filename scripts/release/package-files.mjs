// What the packed app opens when it runs, read from its own scripts: every module they import and every file they name beside
// themselves (`import.meta.dirname` or `import.meta.url`, joined by hand). `scripts/dist.mjs` fails when one is not in the
// package, so a file somebody starts to read cannot be forgotten: that would only show on a person's PC.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import path from 'node:path';
import { parseAst } from 'rolldown/parseAst';

const slashes = (file) => file.replaceAll('\\', '/');
/** Every file under `folder`, by its path with `/`. */
export const walk = (folder, at = '') => readdirSync(path.join(folder, at), { withFileTypes: true })
  .flatMap((entry) => (entry.isDirectory() ? walk(folder, `${at}${entry.name}/`) : [`${at}${entry.name}`]));

const JOINS = new Set(['join', 'resolve']);
/** `path.join`, `win32.join` or the bare `join`. */
const joins = (callee) => JOINS.has(callee.type === 'MemberExpression' ? callee.property.name : callee.name);
const isMeta = (node, name) => node?.type === 'MemberExpression' && node.object.type === 'MetaProperty' && node.property.name === name;

/** The parts of a path put one after the other: `open` says that what follows `at` is only known when it runs. */
function joined(start, parts, names) {
  let { at, open } = start;
  for (const part of parts) {
    if (open) break;
    const { text, open: rest } = textOf(part, names);
    at = text ? path.posix.join(at, text) : at;
    // `src/x/` when nothing of the next name is known, `src/x/tray-` when its start is.
    if (rest && !text) at = `${at}/`;
    open = rest;
  }
  return { at, open };
}
/** What a part of a path says before it runs. */
function textOf(node, names) {
  if (node.type === 'Literal' && typeof node.value === 'string') return { text: node.value, open: false };
  if (node.type === 'TemplateLiteral') return { text: node.quasis[0].value.cooked, open: node.expressions.length > 0 };
  if (node.type === 'Identifier' && names.get(node.name)?.text) return names.get(node.name);
  if (node.type === 'CallExpression' && joins(node.callee) && node.arguments[0]) {
    const { at, open } = joined({ at: '', open: false }, node.arguments, names);
    return { text: at, open };
  }
  return { text: '', open: true };
}

/** The place an expression names, as `joined` answers it; null for one that is not beside the code. */
function placeOf(node, file, names) {
  if (isMeta(node, 'dirname')) return { at: path.posix.dirname(file), open: false };
  if (isMeta(node, 'filename')) return { at: file, open: false };
  if (node.type === 'Identifier') return names.get(node.name)?.at ? names.get(node.name) : null;
  const base = node.type === 'NewExpression' && node.callee.name === 'URL' && isMeta(node.arguments[1], 'url')
    ? { at: path.posix.dirname(file), open: false }
    : node.type === 'CallExpression' && joins(node.callee) && node.arguments[0] ? placeOf(node.arguments[0], file, names) : null;
  if (!base) return null;
  return joined(base, node.type === 'NewExpression' ? [node.arguments[0]] : node.arguments.slice(1), names);
}

/** What one script imports and which files it names. Throws for an import nobody can know before it runs. */
export function readsOf(file, text) {
  const imports = [];
  const places = [];
  const names = new Map();
  const visit = (node, parent) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach((one) => visit(one, parent));
    if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && node.init) {
      const place = placeOf(node.init, file, names);
      const said = place ? null : textOf(node.init, names);
      if (place) names.set(node.id.name, place);
      else if (said.text) names.set(node.id.name, said);
    }
    if ((node.type === 'ImportDeclaration' || node.type === 'ExportAllDeclaration' || node.type === 'ExportNamedDeclaration') && node.source) imports.push(node.source.value);
    if (node.type === 'ImportExpression' || (node.type === 'CallExpression' && node.callee.name === 'require')) {
      const [name] = node.source ? [node.source] : node.arguments;
      if (name?.type !== 'Literal') throw new Error(`${file} loads a module whose name is only known when it runs`);
      imports.push(name.value);
    }
    // The widest join of a place is the one that is read; the smaller ones inside it are its parts.
    const place = node.type === 'CallExpression' || node.type === 'NewExpression' ? placeOf(node, file, names) : null;
    if (place && !(parent && placeOf(parent, file, names))) places.push(place);
    for (const [key, value] of Object.entries(node)) if (key !== 'type' && value && typeof value === 'object') visit(value, node.type ? node : parent);
  };
  visit(parseAst(text, { sourceType: file.endsWith('.cjs') ? 'commonjs' : 'module' }).body, null);
  return { imports, places };
}

/** Where `name`, imported by `file`, is among the packed files; null when it is not. */
function moduleOf(name, file, staged) {
  if (/^\.{1,2}\//.test(name)) return path.posix.join(path.posix.dirname(file), name);
  const [scope, second] = name.split('/');
  const own = name.startsWith('@') ? `${scope}/${second}` : scope;
  const manifest = path.join(staged, 'node_modules', own, 'package.json');
  if (!existsSync(manifest)) return null;
  const { exports, module, main } = JSON.parse(readFileSync(manifest, 'utf8'));
  const inside = name.slice(own.length + 1);
  const entry = inside || (typeof exports === 'string' ? exports : exports?.['.']?.import ?? exports?.['.']?.default ?? exports?.['.']) || module || main || 'index.js';
  const at = typeof entry === 'string' ? entry : entry.default;
  return slashes(path.posix.join('node_modules', own, at));
}

/**
 * The files `entries` need, following what each script imports and names. `source` is the repository: a folder whose files are
 * only chosen when the app runs must be packed whole, and only the repository says what whole is. `elsewhere` holds the places
 * looked for beside the code that the package keeps in another place on purpose, `bundled` the ones whose scripts a bundler
 * already followed. `started` are the scripts named by their place and not by an import: a thread, another process.
 */
export function needsOf(entries, { staged, source, elsewhere = [], bundled = [] }) {
  const packed = new Set(walk(staged));
  const needed = new Set();
  const missing = [];
  const started = new Set();
  const queue = [];
  const made = (at) => bundled.some((place) => `${at}/`.startsWith(place));
  const need = (file, by) => {
    if (needed.has(file)) return;
    needed.add(file);
    if (!packed.has(file)) missing.push(`${file} (${by})`);
    else if (/\.c?js$/.test(file) && !made(file)) queue.push(file);
  };
  // What a bundler made for the package is whole there, and the repository may hold another build of it.
  const home = (at) => (made(at) ? [staged] : [source, staged]).map((root) => path.join(root, at)).find((place) => existsSync(place) && statSync(place).isDirectory());
  const needPlace = ({ at, open }, by) => {
    if (at.startsWith('../') || elsewhere.some((place) => at.startsWith(place))) return;
    if (!open && packed.has(at)) {
      if (at.endsWith('.js') && !made(at)) started.add(at);
      return need(at, by);
    }
    const folder = at.endsWith('/') ? at.slice(0, -1) : home(at) ? at : null;
    // A join that is only the root of further joins names no file.
    if (folder === '.' && !open) return;
    if (folder === '.' || folder === '') throw new Error(`${by} may read any file of the app: name the folder`);
    if (!open && folder === null) return need(at, by);
    const [within, start] = folder === null ? [path.posix.dirname(at), path.posix.basename(at)] : [folder, ''];
    // A script beside others is an import's matter, except when it is started by its name.
    const whole = home(within) ? walk(home(within)).filter((file) => file.startsWith(start) && (start || !/\.tsx?$/.test(file))) : [];
    if (!whole.length && !folder) return need(at, by);
    for (const file of whole) {
      const script = `${within}/${file.replace(/\.ts$/, '.js')}`;
      if (script.endsWith('.js') && !made(script)) started.add(script);
      need(script, by);
    }
  };
  for (const entry of entries) need(entry, 'the start');
  while (queue.length) {
    const file = queue.pop();
    const { imports, places } = readsOf(file, readFileSync(path.join(staged, file), 'utf8'));
    for (const name of imports) {
      if (isBuiltin(name) || name === 'electron') continue;
      const at = moduleOf(name, file, staged);
      if (at) need(at, file);
      else missing.push(`the package ${name} (${file})`);
    }
    for (const place of places) needPlace(place, file);
  }
  return { needed: [...needed].sort(), started: [...started].sort(), missing };
}
