// Builds reference/ from the two desktop apps installed on this PC: reads each app's asar archives,
// copies every file into reference/<mirror>/ and rewrites the vendor words of the original apps into
// the mirror names (see reference/MAPPING.md). Run it again whenever either app updates.
//
//   node scripts/reference-sync.mjs                 (both apps, default install locations)
//   node scripts/reference-sync.mjs --only hearth    (one app)
//   node scripts/reference-sync.mjs --claude-dir "C:/path/to/app" --orbit-dir "C:/path/to/install"
//
// The script never copies login files or tokens; it only reads the installed application folders.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = dirname(dirname(fileURLToPath(import.meta.url)));
const REF = join(REPO, 'reference');

/** The words of the original apps and the words of the mirror. Order matters: phrases first. */
const WORDS = [
  ['Vertex AI', 'Meridian Cloud'],
  ['Anthropic', 'Meridian'],
  ['anthropic', 'meridian'],
  ['ANTHROPIC', 'MERIDIAN'],
  ['Claude', 'Hearth'],
  ['claude', 'hearth'],
  ['CLAUDE', 'HEARTH'],
  ['Antigravity', 'Orbit'],
  ['antigravity', 'orbit'],
  ['ANTIGRAVITY', 'ORBIT'],
  ['Gemini', 'Beacon'],
  ['gemini', 'beacon'],
  ['GEMINI', 'BEACON'],
  ['Google', 'Meridian'],
  ['google', 'meridian'],
  ['GOOGLE', 'MERIDIAN'],
  ['Bedrock', 'Mesa'],
  ['bedrock', 'mesa'],
  ['Opus', 'Summit'],
  ['Sonnet', 'Crest'],
  ['Haiku', 'Leaf'],
];

/** The mirror's own codename for the second app's internal prefix (`agyDesktopHelper` -> `orbitDesktopHelper`). */
const AGY = [/agy(?=[A-Z0-9_-])/g, /\bagy\b/g];

/**
 * Protobuf's own package identifiers are wire-level names, not product words: generated files embed
 * their descriptors as base64, and those bytes keep the original spelling no matter what the text
 * scrub does. Rewriting the readable `google.protobuf` / `google/protobuf` tokens while the base64
 * bytes still say the same would split the registry in two name spaces and every lookup would miss.
 * These tokens are therefore shielded from the word table (the protobuf spec itself fixes the
 * package name `google.protobuf` for the well-known types, so keeping it is normal clean-room work).
 */
const PROTO_TOKENS = ['google/protobuf', 'google.protobuf', 'google_protobuf'];

/**
 * Rewrites one string with the mirror words.
 * @param {string} text
 * @returns {string}
 */
export function scrub(text) {
  let out = text;
  const held = [];
  for (const token of PROTO_TOKENS) {
    out = out.split(token).join(`\u0000${held.length}\u0000`);
    held.push(token);
  }
  for (const [from, to] of WORDS) out = out.split(from).join(to);
  out = out.split('@ant/').join('@meridian/');
  for (const rule of AGY) out = out.replace(rule, 'orbit');
  for (let i = 0; i < held.length; i += 1) out = out.split(`\u0000${i}\u0000`).join(held[i]);
  return out;
}

/** Rewrites one path segment (a file or folder name). `@ant` becomes `@meridian`.
 * @param {string} name
 * @returns {string}
 */
export function scrubName(name) {
  let out = scrub(name);
  out = out === '@ant' ? '@meridian' : out;
  return out;
}

/** True when a buffer looks like text: it decodes and re-encodes to the same bytes, and NUL bytes (rare inside
 * real text, everywhere inside wasm) stay under half a percent of the file.
 * @param {Buffer} buf
 * @returns {boolean}
 */
export function isText(buf) {
  if (buf.length > 40 * 1024 * 1024) return false;
  let nuls = 0;
  for (let i = 0; i < buf.length; i += 1) if (buf[i] === 0) nuls += 1;
  if (nuls * 200 > buf.length) return false;
  return Buffer.from(buf.toString('utf8'), 'utf8').equals(buf);
}

/** The asar header as a tree of { offset, size } or { files }. Minimal reader: asar is one JSON header then packed files.
 * @param {Buffer} buf the whole asar file
 * @returns {{ base: number, header: object }}
 */
export function readAsarHeader(buf) {
  const headerPickleSize = buf.readUInt32LE(4);
  const stringLength = buf.readUInt32LE(12);
  const header = JSON.parse(buf.toString('utf8', 16, 16 + stringLength));
  return { base: 8 + headerPickleSize, header };
}

/** Extracts one asar file into a directory, scrubbing every text file and renaming text names.
 * @param {string} asarPath
 * @param {string} targetDir
 * @param {{ skip?: (rel: string) => boolean }} [options]
 * @returns {{ files: number, scrubbed: number, renamed: number }}
 */
export function extractAsar(asarPath, targetDir, options = {}) {
  const buf = readFileSync(asarPath);
  const { base, header } = readAsarHeader(buf);
  const result = { files: 0, scrubbed: 0, renamed: 0 };
  const used = new Map();

  const target = (rel) => {
    const parts = rel.split('/');
    const renamedParts = parts.map(scrubName);
    // scrubName sees one segment at a time, so the google/protobuf folder pair would split into
    // meridian/protobuf; put the shielded pair back together.
    for (let i = 0; i + 1 < renamedParts.length; i += 1) {
      if (renamedParts[i] === 'meridian' && renamedParts[i + 1] === 'protobuf') renamedParts[i] = 'google';
    }
    // Count a rename only when the name itself changes, not when a parent directory was renamed.
    if (renamedParts[renamedParts.length - 1] !== parts[parts.length - 1]) result.renamed += 1;
    const renamed = renamedParts.join('/');
    let path = renamed;
    for (let n = 1; used.has(path); n += 1) {
      const cut = renamed.lastIndexOf('.');
      path = cut > 0 ? `${renamed.slice(0, cut)}-${n}${renamed.slice(cut)}` : `${renamed}-${n}`;
    }
    used.set(path, true);
    return path;
  };

  const walk = (node, rel) => {
    for (const [name, entry] of Object.entries(node.files ?? {})) {
      const child = rel ? `${rel}/${name}` : name;
      if (entry.files) {
        if (options.skip?.(child)) continue;
        const dir = join(targetDir, target(child));
        mkdirSync(dir, { recursive: true });
        walk(entry, child);
      } else if (!options.skip?.(child)) {
        const out = join(targetDir, target(child));
        mkdirSync(dirname(out), { recursive: true });
        const data = buf.subarray(base + Number(entry.offset), base + Number(entry.offset) + entry.size);
        result.files += 1;
        if (isText(data)) {
          result.scrubbed += 1;
          writeFileSync(out, scrub(data.toString('utf8')));
        } else {
          writeFileSync(out, data);
        }
      }
    }
  };
  walk(header, '');
  return result;
}

/** Copies a directory outside any asar, scrubbing text files and renaming text names.
 * @param {string} from
 * @param {string} to
 * @param {{ skip?: (rel: string) => boolean }} [options]
 * @returns {{ files: number, scrubbed: number, renamed: number }}
 */
export function copyTree(from, to, options = {}) {
  const result = { files: 0, scrubbed: 0, renamed: 0 };
  const walk = (dir, rel) => {
    for (const name of readdirSync(dir)) {
      const child = rel ? `${rel}/${name}` : name;
      const src = join(dir, name);
      const dst = join(to, scrubName(child));
      if (options.skip?.(child)) continue;
      if (statSync(src).isDirectory()) {
        if (scrubName(child) !== child) result.renamed += 1;
        mkdirSync(dst, { recursive: true });
        walk(src, scrubName(child));
      } else {
        const buf = readFileSync(src);
        result.files += 1;
        if (scrubName(child) !== child) result.renamed += 1;
        if (isText(buf)) {
          result.scrubbed += 1;
          writeFileSync(dst, scrub(buf.toString('utf8')));
        } else {
          writeFileSync(dst, buf);
        }
      }
    }
  };
  mkdirSync(to, { recursive: true });
  walk(from, '');
  return result;
}

/** The installed Claude Desktop app folder (the one holding resources/app.asar), newest version first.
 * Lists WindowsApps directly; when the folder refuses to be listed, asks PowerShell for the package location.
 * @returns {string|null}
 */
export function findClaudeAppDir() {
  const windowsApps = 'C:/Program Files/WindowsApps';
  let names = [];
  try {
    names = readdirSync(windowsApps).filter((name) => /^Claude_[0-9.]+_x64__[a-z0-9]+$/i.test(name)).sort().reverse();
  } catch {
    try {
      const out = execFileSync('powershell.exe', [
        '-NoProfile',
        '-Command',
        "(Get-AppxPackage -Name Claude).InstallLocation",
      ]).toString();
      const location = out.trim();
      for (const candidate of [location, join(location, 'app')]) {
        if (candidate && existsSync(join(candidate, 'resources', 'app.asar'))) return candidate;
      }
      return null;
    } catch {
      return null;
    }
  }
  for (const name of names) {
    const app = join(windowsApps, name, 'app');
    if (existsSync(join(app, 'resources', 'app.asar'))) return app;
  }
  return null;
}

const isMain = process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('scripts/reference-sync.mjs');
if (!isMain) {
  // Imported as a module (tests); the CLI below only runs when this file is the entry point.
} else {
const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const only = arg('only');

const claudeDir = arg('claude-dir') ?? findClaudeAppDir();
const orbitDir = arg('orbit-dir') ?? join(process.env.LOCALAPPDATA ?? 'C:/Users/Erick/AppData/Local', 'Programs', 'antigravity');

const plans = [];
if ((!only || only === 'hearth') && claudeDir) {
  plans.push({
    name: 'hearth-desktop',
    prep: () => {
      const total = { files: 0, scrubbed: 0, renamed: 0 };
      for (const [file, into] of [
        ['resources/app.asar', ''],
        ['resources/ion-dist.asar', 'ion-dist'],
      ]) {
        const asar = join(claudeDir, file);
        if (!existsSync(asar)) continue;
        const r = extractAsar(asar, join(REF, 'hearth-desktop', into), {
          skip: (rel) => rel === 'compile-cache' || rel.startsWith('compile-cache/'),
        });
        total.files += r.files;
        total.scrubbed += r.scrubbed;
        total.renamed += r.renamed;
      }
      return total;
    },
  });
}
if ((!only || only === 'orbit') && existsSync(join(orbitDir, 'resources', 'app.asar'))) {
  plans.push({
    name: 'orbit-desktop',
    prep: () => {
      const total = { files: 0, scrubbed: 0, renamed: 0 };
      const add = (r) => {
        total.files += r.files;
        total.scrubbed += r.scrubbed;
        total.renamed += r.renamed;
      };
      add(extractAsar(join(orbitDir, 'resources', 'app.asar'), join(REF, 'orbit-desktop'), {}));
      const unpacked = join(orbitDir, 'resources', 'app.asar.unpacked');
      if (existsSync(unpacked)) add(copyTree(unpacked, join(REF, 'orbit-desktop', 'unpacked'), {}));
      const bin = join(orbitDir, 'resources', 'bin');
      if (existsSync(bin)) add(copyTree(bin, join(REF, 'orbit-desktop', 'bin'), {}));
      return total;
    },
  });
}

if (plans.length === 0) {
  console.error('reference-sync: no installed app found; pass --claude-dir or --orbit-dir.');
  process.exit(1);
}

for (const plan of plans) {
  const target = join(REF, plan.name);
  // The per-app README is written by hand, not by the apps; keep it across a refresh.
  const kept = new Map();
  const readme = join(target, 'README.md');
  if (existsSync(readme)) kept.set('README.md', readFileSync(readme));
  if (existsSync(target)) rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  for (const [name, data] of kept) writeFileSync(join(target, name), data);
  const count = plan.prep();
  console.log(`${plan.name}: ${count.files} files copied, ${count.scrubbed} text files scrubbed, ${count.renamed} names rewritten.`);
}
console.log(`reference-sync: done, ${relative(process.cwd(), REF)} updated.`);
}