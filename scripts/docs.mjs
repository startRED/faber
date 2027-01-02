// Keeps the living documents small enough to read whole, findable from the project's map, and linked correctly (R187).
// An agent reads only the pages its task names, so each page answers one kind of question; a page past the limit splits
// by topic instead of growing. Dated history (docs/history/, docs/superpowers/) and the logo sources are left alone.
//
// The notes of .faber/notes/ are the map over those pages: one note for each part of Faber, with its files, what it depends on
// and its pages. A page, a screen file or an engine module with no note fails, and so does a note that names what is gone.
//
//   node scripts/docs.mjs        (npm run docs)
//
// prints one line per problem and exits 1 when there is any.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { posix } from 'node:path';

export const MAX_LINES = 240;
export const MAX_BYTES = 20_000;

/** Pages over the limit on purpose, and why. */
export const LARGE = {
  'docs/decisions.md': 'the ledger: one row per decision, searched by its words and read by scripts/numbers.mjs',
  'docs/product-map.md': 'read whole on purpose, to find a second way to do the same thing; tests/node/projects/product_map.test.ts reads it',
  'docs/security-r97-review.md': 'a verified review kept as written; only its R121/R124 section changes',
};

/**
 * Files an agent reads whole before it starts, each with a lower limit than a page: every session loads the guide, and
 * a task's session loads its brief. Past it, a line moves out to a page the guide links, or the task splits in two.
 */
export const READ_FIRST = { 'AGENTS.md': 14_000, task: 6_000 };

const HISTORY = ['docs/history/', 'docs/superpowers/', 'docs/brand/'];

/** A task of the queue: a brief that leaves with the pull request that does it, listed by docs/tasks/README.md. */
const isTask = (file) => file.startsWith('docs/tasks/') && file !== 'docs/tasks/README.md';

/** An idea page: listed by docs/ideas/README.md instead of docs/README.md, checked for size and links like a living page. */
const isIdea = (file) => file.startsWith('docs/ideas/') && file !== 'docs/ideas/README.md';

/** Living pages: every Markdown file under docs/ except history, the logo sources and the queue's tasks. */
export const isLiving = (file) =>
  file.startsWith('docs/') && file.endsWith('.md') && !HISTORY.some((h) => file.startsWith(h)) && !isTask(file);

/** A heading's anchor as GitHub writes it: from the rendered text, so links, code marks and emphasis go first. */
export const slug = (text) =>
  text
    .trim()
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/[`*]/g, '')
    .replace(/(^|[^\p{L}\p{N}])_+|_+(?=[^\p{L}\p{N}]|$)/gu, '$1')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');

/** Every anchor of a Markdown text; a repeat gets the first free `-1`, `-2` as on GitHub. Code blocks hold no headings. */
export function anchors(text) {
  const taken = new Set();
  let fence = false;
  for (const line of text.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const heading = !fence && /^#{1,6} (.+)$/.exec(line);
    if (!heading) continue;
    const base = slug(heading[1].replace(/\s+#+\s*$/, ''));
    let anchor = base;
    for (let n = 1; taken.has(anchor); n++) anchor = `${base}-${n}`;
    taken.add(anchor);
  }
  return taken;
}

/** The relative links of a Markdown text, outside code: `[text](href)`, `[text](href "title")` and `[ref]: href`. */
export function links(text) {
  const out = [];
  let fence = false;
  for (const line of text.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (fence) continue;
    const plain = line.replace(/`[^`]*`/g, '');
    const hrefs = [...plain.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g)].map((m) => m[1]);
    const ref = /^\s{0,3}\[[^\]]+\]:\s*<?([^\s>]+)/.exec(plain);
    if (ref) hrefs.push(ref[1]);
    for (const href of hrefs) if (!/^[a-z][a-z+.-]*:/i.test(href)) out.push(href);
  }
  return out;
}

/** `docs/…` paths named in source text, except in a string literal (a test's sample path, not a pointer). */
export function mentions(text) {
  return [...text.matchAll(/(?<!["'\w/.-])docs\/[\w./-]+?\.md(#[\w-]+)?/g)].map((m) => m[0]);
}

/** The map's notes, how long each may be (src/store/project_memory/entries.ts asks for the same), and the page that leads to them. */
const NOTES = '.faber/notes/';
export const NOTE_BYTES = { index: 6 * 1024, note: 12 * 1024 };
const isNote = (file) => file.startsWith(NOTES) && file.endsWith('.md');
/** Files somebody would look for by name: each has a home in a note. Parts of a module, in folders, follow the module. */
const HOMED = /^(?:ui\/[^/]+\.tsx|src\/engine\/[^/]+\.ts)$/;
/** A path of this repository written in backticks: a file, or a folder with its slash. */
const PATH = /^(?:\.faber|\.github|assets|bench|demos|docs|installer|native|scripts|src|tests|ui|winproc)\/[\w./@-]*$/;

/** What is wrong with the notes: size, index, files that are gone, decisions no longer in force, and parts no note speaks of. */
export function noteProblems(files, read, exists) {
  const notes = files.filter(isNote);
  if (!notes.length) return [];
  const found = [];
  const index = `${NOTES}index.md`;
  const to = (note, href) => posix.normalize(posix.join(posix.dirname(note), href.split('#')[0]));
  const indexed = new Set(notes.includes(index) ? links(read(index)).map((href) => to(index, href)) : []);
  const decisions = files.includes('docs/decisions.md') ? new Set([...read('docs/decisions.md').matchAll(/^\| (R\d+) \|/gm)].map((m) => m[1])) : undefined;
  const named = new Set();
  const homes = new Map();
  for (const note of notes) {
    const text = read(note);
    const [bytes, limit] = [Buffer.byteLength(text), note === index ? NOTE_BYTES.index : NOTE_BYTES.note];
    if (bytes > limit) found.push(`${note}: ${bytes} bytes; the limit is ${limit}: move what it explains to the page it names`);
    if (note !== index && !indexed.has(note)) found.push(`${note}: not in ${index}; add a row that says when to read it`);
    for (const [, path] of text.matchAll(/`([^`\n]+)`/g)) {
      if (!PATH.test(path)) continue;
      named.add(path);
      if (!exists(path.replace(/\/$/, ''))) found.push(`${note}: names ${path}, which does not exist`);
    }
    for (const [, number] of text.matchAll(/^- (R\d+):/gm)) if (decisions && !decisions.has(number)) found.push(`${note}: ${number} is not in docs/decisions.md; drop it or name the one that replaced it`);
    if (note === index) continue;
    for (const [, href] of text.matchAll(/^\| \[[^\]]*\]\(([^)]+)\)/gm)) {
      const page = to(note, href);
      if (homes.has(page)) found.push(`${note}: ${page} already has its row in ${homes.get(page)}; keep one`);
      else homes.set(page, note);
    }
  }
  for (const file of files) if (HOMED.test(file) && !named.has(file)) found.push(`${file}: in no note of ${NOTES}; name it in the note of its part`);
  return found;
}

const CATALOG = 'src/projects/tools/tools.json';
const SMALL = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

/**
 * A catalog total a public page states (`118 skills, 4 tool servers`) that tools.json no longer has. A total is two
 * digits or more, so "at most 6 skills" is a limit and not one; the servers are read off the same line. What is retired
 * is kept only for who still has it, so it does not count.
 */
export function staleCounts(page, text, catalog) {
  const [offered, serving] = [catalog.skills, catalog.servers].map((list) => list.filter(({ tier }) => tier !== 'retired').length);
  const found = [];
  for (const line of text.split('\n')) {
    // The product map keeps one dated measurement, which states the catalog of its day.
    if (page === 'docs/product-map.md' && line.includes('warm-cache')) continue;
    const skills = /\b(\d{2,}) (?:pinned )?skills\b/.exec(line);
    if (!skills) continue;
    if (Number(skills[1]) !== offered)
      found.push(`${page}: says ${skills[1]} skills; ${CATALOG} has ${offered}`);
    const servers = new RegExp(`\\b(\\d+|${SMALL.join('|')}) (?:tool )?servers?\\b`).exec(line);
    if (servers && ![String(serving), SMALL[serving]].includes(servers[1]))
      found.push(`${page}: says ${servers[1]} tool servers; ${CATALOG} has ${serving}`);
  }
  return found;
}

/** Every problem in the tree whose tracked files are `files`, read with `read`. */
export function problems(files, read, exists) {
  const found = [];
  const pages = files.filter(isLiving);
  for (const file of files) {
    const limit = file === 'AGENTS.md' ? READ_FIRST['AGENTS.md'] : isTask(file) ? READ_FIRST.task : 0;
    const bytes = limit && Buffer.byteLength(read(file));
    if (bytes > limit) found.push(`${file}: ${bytes} bytes; agents read it whole before they start, so the limit is ${limit}`);
  }
  // The first page a newcomer reads says how to install Faber (task 215).
  if (files.includes('README.md')) {
    const readme = read('README.md');
    if (/nothing to install/i.test(readme)) found.push('README.md: says "Nothing to install", but releases exist; keep its Install section');
    if (!readme.includes('/releases/latest')) found.push('README.md: no link to /releases/latest; its Install section points newcomers there');
  }
  if (files.includes(CATALOG)) {
    const catalog = JSON.parse(read(CATALOG));
    for (const page of ['README.md', ...pages]) if (files.includes(page)) found.push(...staleCounts(page, read(page), catalog));
  }
  const index = read('docs/README.md');
  const listed = new Set([
    ...links(index).map((href) => posix.join('docs', href.split('#')[0])),
    ...files.filter(isNote).flatMap((note) => links(read(note)).map((href) => posix.join(posix.dirname(note), href.split('#')[0]))),
  ]);
  found.push(...noteProblems(files, read, exists));
  const ideasIndex = files.includes('docs/ideas/README.md') ? read('docs/ideas/README.md') : '';
  const listedIdeas = new Set(links(ideasIndex).map((href) => posix.join('docs/ideas', href.split('#')[0])));
  const anchorsOf = new Map();
  const anchorSet = (file) => {
    if (!anchorsOf.has(file)) anchorsOf.set(file, anchors(read(file)));
    return anchorsOf.get(file);
  };
  const resolve = (file, target, anchor, where) => {
    if (!exists(target)) return found.push(`${where}: ${target} does not exist`);
    if (anchor && target.endsWith('.md') && !anchorSet(target).has(anchor)) found.push(`${where}: ${target} has no #${anchor}`);
  };

  for (const page of pages) {
    const text = read(page);
    const lines = text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
    const bytes = Buffer.byteLength(text);
    if (!LARGE[page] && (lines > MAX_LINES || bytes > MAX_BYTES))
      found.push(`${page}: ${lines} lines, ${bytes} bytes; the limit is ${MAX_LINES} lines and ${MAX_BYTES} bytes: split it by topic`);
    if (isIdea(page)) {
      if (!listedIdeas.has(page)) found.push(`${page}: not in docs/ideas/README.md; add a row that says when to read it`);
    } else if (page !== 'docs/README.md' && !listed.has(page)) {
      found.push(`${page}: in no note of ${NOTES} and not in docs/README.md; add a row that says when to read it`);
    }
  }

  // Links in the living pages and the agents' own guides.
  const guides = files.filter(
    (f) => isLiving(f) || isNote(f) || f === 'AGENTS.md' || f === 'README.md' || /^\.claude\/skills\/.+\.md$/.test(f) || f === 'tests/coherence/weekly.md',
  );
  for (const file of guides) {
    for (const href of links(read(file))) {
      const [path, anchor] = href.split('#');
      // A leading slash starts at the repository root, as on GitHub.
      const from = path.startsWith('/') ? path.slice(1) : posix.join(posix.dirname(file), path);
      const target = path ? posix.normalize(from).replace(/\/$/, '') : file;
      resolve(file, target, anchor, `${file}: link ${href}`);
    }
  }

  // Pointers to living pages from code, comments and config.
  for (const file of files) {
    // A script test's sample paths are status lines, not pointers.
    if (file.startsWith('docs/') || /\.test\.mjs$/.test(file)) continue;
    if (!/\.(rs|ts|tsx|mjs|js|css|ya?ml|json|toml|md)$|^\.gitignore$/.test(file)) continue;
    for (const mention of mentions(read(file))) {
      const [target, anchor] = mention.split('#');
      if (HISTORY.some((h) => target.startsWith(h))) continue;
      resolve(file, target, anchor, `${file}: ${mention}`);
    }
  }
  return found;
}

if (process.argv[1]?.endsWith('docs.mjs')) {
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' })
    .split('\n')
    .filter((f) => f && existsSync(f));
  const read = (f) => readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
  const exists = (f) => existsSync(f) && (statSync(f).isFile() || statSync(f).isDirectory());
  const found = problems(files, read, exists);
  for (const line of found) console.log(line);
  if (found.length) process.exit(1);
  console.log(`docs: ${files.filter(isLiving).length} living pages and ${files.filter(isNote).length} notes, each within its limit, listed and linked`);
}
