// Every key the Rust source names (error.*, reason.*, wake.*, …) that src/ never names: what the new engine may have stopped
// saying. Usage: node scripts/compare/rust-keys.mjs <folder with the Rust>. Ends 1 while one of them has no reason below.
// Read from source text: tests and comments are left out, and a key that src/ names but never says is not found here.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

/** Keys src/ says without naming them whole, or that are no text for a person. `built`: the piece of src/ that makes them, checked. */
const EXPLAINED = [
  { keys: /^act\.reach\./, built: ['src/core/act.ts', '`act.reach.failed.${group}`'] },
  { keys: /^reason\.fail\./, built: ['src/core/failure.ts', '`reason.fail.${kind}`'] },
  { keys: /^reason\.lesson\./, built: ['src/store/lessons.ts', '`reason.lesson.${refusal}`'] },
  { keys: /^reason\.moved\./, built: ['src/engine/recovery.ts', '`reason.moved.${'] },
  { keys: /^reason\.project\./, built: ['src/core/project_guard.ts', '`reason.project.${'] },
  { keys: /^error\.project\.(disconnected|missing)$/, built: ['src/engine/projects.ts', '`error.project.${state}`'] },
  { keys: /^error\.tools\.(integrity|host|size|tree)$/, built: ['src/projects/tools/npm.ts', '`error.tools.${what}`'] },
  { keys: /^error\.tools\.(python|uvMissing|vram)$/, built: ['src/projects/tools/runtime.ts', '`error.tools.${what}`'] },
  { keys: /^visual\.failed$/, why: 'only macOS and Linux said it, while the network of a drawn page was not ready; the new app is Windows and has no such wait' },
  { keys: /^media\.\w+$/, why: 'names of files, not keys' },
  { keys: /^(settings\.json\.tmp|visual\.js)$/, why: 'names of files, not keys' },
  { keys: /^tools\.(repair|switch|update)$/, built: ['src/projects/toolbox/changes.ts', 'kind: `tools.${kind}`'] },
];

const ours = resolve(import.meta.dirname, '../..');
const rust = process.argv[2] && resolve(process.argv[2]);
if (!rust) {
  console.error('usage: rust-keys.mjs <folder with the Rust>');
  process.exit(64);
}
const files = (dir, end) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && end.test(e.name)).map((e) => join(e.parentPath, e.name));
const read = (file) => readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
const slashes = (path) => path.replaceAll('\\', '/');

const texts = read(join(ours, 'ui/locales/en.ts'));
const shown = new Set([...texts.matchAll(/^\s*['"]([a-zA-Z][\w-]*(?:\.[\w-]+)+)['"]\s*:/gm)].map((m) => m[1]));
const families = new Set([...shown].map((key) => key.split('.')[0]));

/** Without the test modules, each up to the brace that closes it, and without comments. */
const working = (text) => text.replace(/^([ \t]*)#\[cfg\(test\)\]\n\1(?:pub(?:\([^)]*\))? )?mod \w+ \{[\s\S]*?^\1\}/gm, '').replace(/^\s*\/\/.*$/gm, '');
const crates = readdirSync(rust, { withFileTypes: true }).filter((e) => e.isDirectory() && !['ui', 'src', 'testkit', 'node_modules', 'target'].includes(e.name)).map((e) => join(rust, e.name, 'src'));
const sources = crates.flatMap((dir) => { try { return files(dir, /(?<!tests?)\.rs$/); } catch { return []; } });
const named = new Map();
for (const file of sources)
  for (const [, key] of working(read(file)).matchAll(/"([a-z][\w-]*(?:\.[\w-]+)+)"/g))
    if (families.has(key.split('.')[0])) named.set(key, [...new Set([...(named.get(key) ?? []), slashes(relative(rust, file))])]);
if (named.size === 0) {
  console.error(`no key in ${rust}: is the Rust there?`);
  process.exit(64);
}

const src = files(join(ours, 'src'), /\.(ts|mjs|js|html)$/).map((f) => read(f).replace(/^\s*(\/\/|\/?\*).*$/gm, '')).join('\n');
const says = new Set([...src.matchAll(/(?<![\w.])[a-z][\w-]*(?:\.[\w-]+)+/g)].map((m) => m[0]));
const missing = [...named.keys()].filter((key) => !says.has(key)).sort();
let open = 0;
console.log(`${named.size} keys in the Rust, ${missing.length} not whole in src/`);
for (const key of missing) {
  const { built, why } = EXPLAINED.find((one) => one.keys.test(key)) ?? {};
  const reason = built ? read(join(ours, built[0])).includes(built[1]) && `built in ${built[0]}` : why;
  if (!reason) open += 1;
  console.log(`${reason ? 'ok  ' : 'OPEN'} ${key}${shown.has(key) ? '' : ' (no text)'}: ${reason || named.get(key).join(', ')}`);
}
console.log(open === 0 ? 'every one is explained' : `${open} without a reason`);
process.exitCode = open === 0 ? 0 : 1;
