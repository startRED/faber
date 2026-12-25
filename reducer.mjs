// node reducer.mjs <copy> <delay in ms, or 0 for V8's own>: the setting, and a measure that follows the memory while nothing happens.
import { readFileSync, writeFileSync } from 'node:fs'; import path from 'node:path';
const [folder, delay] = process.argv.slice(2);
const edit = (file, from, to) => { const f = path.join(folder, file); const t = readFileSync(f, 'utf8').replaceAll('\r\n', '\n'); if (t.split(from).length !== 2) throw new Error(`${file} is not as expected`); writeFileSync(f, t.replace(from, () => to)); };
if (delay !== '0') edit('src/host/heap.ts', "'--heap-growing-percent=100'", `'--heap-growing-percent=100', '--gc-memory-reducer-start-delay-ms=${delay}'`);
edit('scripts/measure/feel.mjs', "  await settle(20_000);\n  await shot('start');", `  const follow = async (name, times) => {
    await loops.engine?.begin(); const from = performance.now();
    for (const at of times) { await sleep(Math.max(0, at * 1000 - (performance.now() - from))); const m = await memory(app); add(\`\${name}, \${at} s: whole (MB)\`, m.total); add(\`\${name}, \${at} s: engine (MB)\`, m.engine); }
    const { late, gc } = (await loops.engine?.end()) ?? {};
    if (gc) { add(\`\${name}: worst pause to collect (ms)\`, round(Math.max(0, ...gc))); add(\`\${name}: worst wait of the engine (ms)\`, Math.max(0, ...late)); }
  };
  await follow('opened', [3, 6, 10, 15, 20, 30, 40, 50]);
  await click(ROW(HUGE.title), SHOWS(HUGE.marker)); await sleep(2000);
  await click(ROW(SHORT[0].title), SHOWS(SHORT[0].marker));
  await follow('the 28 MB chat closed', [3, 6, 10, 15, 20, 30, 40, 50]);
  await shot('start');`);
