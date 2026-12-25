// node profile-look.mjs <checkout> <work folder>: warm looks at 2,000 small files, wall time and where the thread's time goes.
import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { Session } from 'node:inspector/promises';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const [checkout, work] = process.argv.slice(2).map((p) => path.resolve(p));
const { History } = await import(pathToFileURL(path.join(checkout, 'src/projects/rewind.ts')).href);
const top = path.join(work, 'look');
rmSync(top, { recursive: true, force: true });
mkdirSync(path.join(top, 'data'), { recursive: true });
const BIG = process.argv[4] === 'big';
const names = Array.from({ length: BIG ? 260 : 2000 }, (_, i) => `src/part${i % 40}/file${i}.js`);
for (const [i, name] of names.entries()) {
  mkdirSync(path.dirname(path.join(top, 'site', name)), { recursive: true });
  writeFileSync(path.join(top, 'site', name), BIG ? Buffer.alloc(250_000, `big ${i} `) : `export const n = ${i};\n`);
}
const root = realpathSync.native(path.join(top, 'site'));
const listing = Buffer.from(names.map((n) => `${n}\0`).join(''));
const history = await History.open(realpathSync.native(path.join(top, 'data')), 1, async ({ ignored }) => (ignored ? new Uint8Array() : listing));
let at = 1;
const MIB = 2 ** 20;
let peak = 0;
const held = monitorEventLoopDelay({ resolution: 1 });
const rested = process.memoryUsage().rss / MIB;
const watch = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss / MIB); }, 1);
held.enable();
const saved = { sessions: {}, tentative: {}, choice: null, plan: null, context: null, summary: null };
const look = async () => {
  const id = `m${++at}`;
  const [start, cpu] = [performance.now(), process.threadCpuUsage()];
  await history.capture({ root, conversation: '3611dcb7-6387-47c6-8b25-1b6f20903171', saved, message: id, turn: `t${id}`, at, unknownAuthor: false });
  const used = process.threadCpuUsage(cpu);
  return [Math.round(performance.now() - start), Math.round((used.user + used.system) / 1000)];
};
console.log('cold [wall, thread cpu]', await look());
const warm = [];
for (let i = 0; i < 10; i++) warm.push(await look());
console.log('warm', JSON.stringify(warm), 'reused', history.work.filesReused, 'read', history.work.filesRead);
held.disable();
clearInterval(watch);
console.log(`rss before ${rested.toFixed(0)} MiB, peak ${peak.toFixed(0)} MiB; the look's own loop held at most ${(held.max / 1e6).toFixed(1)} ms`);
if (BIG) { history.close(); rmSync(top, { recursive: true, force: true }); process.exit(0); }
const session = new Session();
session.connect();
await session.post('Profiler.enable');
await session.post('Profiler.setSamplingInterval', { interval: 200 });
await session.post('Profiler.start');
for (let i = 0; i < 3; i++) await look();
const { profile } = await session.post('Profiler.stop');
const self = new Map();
const byId = new Map(profile.nodes.map((n) => [n.id, n]));
profile.samples.forEach((id, i) => {
  const { functionName, url } = byId.get(id).callFrame;
  const key = `${functionName || '(anonymous)'} ${url.split('/').slice(-2).join('/')}`;
  self.set(key, (self.get(key) ?? 0) + profile.timeDeltas[i] / 3000);
});
for (const [key, ms] of [...self].sort((a, b) => b[1] - a[1]).slice(0, 22)) console.log(ms.toFixed(1).padStart(7), 'ms a look ', key);
history.close();
rmSync(top, { recursive: true, force: true });
