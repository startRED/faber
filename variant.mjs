// Throwaway: the settings of the collector under comparison, written into this machine's copy of the sources.
import { readFileSync, writeFileSync } from 'node:fs';
const J = '--max-semi-space-size=2 --initial-old-space-size=32 --heap-growing-percent=50';
const V = {
  asis: {},
  exec: { js: J, exec: ['--max-semi-space-size=2'] },
  set: { js: J, set: ['--semi-space-growth-factor=1', '--max-semi-space-size=2', '--heap-growing-percent=50'] },
  setonly: { js: '--max-semi-space-size=2', set: ['--semi-space-growth-factor=1', '--max-semi-space-size=2'] },
}[process.argv[2]];
const patch = (file, from, to) => { const t = readFileSync(file, 'utf8'); if (!t.includes(from)) throw new Error(file); writeFileSync(file, t.replace(from, () => to)); };
const spell = "app.commandLine.appendSwitch('disable-spell-checking');";
if (V.js) patch('src/desktop/main.ts', spell, `app.commandLine.appendSwitch('js-flags', '${V.js}');\n${spell}`);
if (V.exec) patch('src/desktop/engine.ts', "stdio: 'inherit' }", `stdio: 'inherit', execArgv: ${JSON.stringify(V.exec)} }`);
if (V.set) { writeFileSync('src/host/heap.ts', `import { setFlagsFromString } from 'node:v8';\nfor (const flag of ${JSON.stringify(V.set)}) setFlagsFromString(flag);\n`); patch('src/host/main.ts', 'import', "import './heap.ts';\nimport"); }
console.log(process.argv[2], JSON.stringify(V));
