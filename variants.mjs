// node variants.mjs <folder> <variant>: changes the collector settings of a copy, and nothing else. `before`: none of the three gains.
import { execFileSync } from 'node:child_process'; import { readFileSync, writeFileSync } from 'node:fs'; import path from 'node:path';
const [folder, variant] = process.argv.slice(2);
const edit = (file, from, to) => { const f = path.join(folder, file); const t = readFileSync(f, 'utf8'); if (!from.test(t)) throw new Error(`${file} is not as expected`); writeFileSync(f, t.replace(from, to)); };
const windowFlags = (words) => edit('src/desktop/main.ts', /^app\.commandLine\.appendSwitch\('js-flags'.*$/m, words ? `app.commandLine.appendSwitch('js-flags', '${words}');` : '');
const engineFlags = (list) => edit('src/host/heap.ts', /\[('--[^\]]*)\]/, `[${list.map((f) => `'${f}'`).join(', ')}]`);
({
  before: () => execFileSync('git', ['apply', 'before.patch'], { cwd: folder, stdio: 'inherit' }),
  all: () => {},
  engine: () => windowFlags(''),
  engine8: () => { windowFlags(''); engineFlags(['--semi-space-growth-factor=1', '--max-semi-space-size=8', '--heap-growing-percent=100']); },
  // V8 as it comes, in both.
  none: () => { windowFlags(''); engineFlags([]); },
  // The window's space for new objects as V8 has it; only what is old is collected sooner.
  windowold: () => windowFlags('--initial-old-space-size=32 --heap-growing-percent=50'),
  window8: () => windowFlags('--max-semi-space-size=8'),
})[variant]();
