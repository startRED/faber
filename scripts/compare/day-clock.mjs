// Loaded ahead of the engine by day.mjs (`node --import`), in its worker threads too: the time of day goes on as fast as the day
// asks, and the engine says what it holds.
//
// `<world>/fake/clock` holds the milliseconds the clock is to be ahead; it walks there a minute at a time, and what a timer of
// half a minute or more waits for comes when its minute does; the limit of a program is not one of them. A shorter one runs in real time: it waits for a program, so the
// clock stands for a moment while one of a second or more is new.
// `<world>/fake/measure` holds a number: `fake/measured-<number>.json` answers with the memory after a collection.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { setFlagsFromString } from 'node:v8';
import vm from 'node:vm';
import { isMainThread } from 'node:worker_threads';

const fake = path.join(process.env.FABER_DATA_DIR ?? '.', '..', 'fake');
const MINUTE = 60_000;
const LONG = 30_000;
const STANDS = 1_500;

// The CLIs and the programs the engine starts inherit the variable that loads this, and keep their own time.
if (!isMainThread || /[\\/]host[\\/]main\.ts$/.test(process.argv[1] ?? '')) {
  const said = (name) => { try { return readFileSync(path.join(fake, name), 'utf8'); } catch { return ''; } };
  const real = { now: Date.now, set: globalThis.setTimeout, clear: globalThis.clearTimeout };
  // Opened again, it is as late as it was.
  let ahead = Number(said('clock'));
  const now = () => real.now() + ahead;
  Date.now = now;
  globalThis.Date = new Proxy(Date, { construct: (target, args, as) => Reflect.construct(target, args.length ? args : [now()], as) });
  // The limits of git and of the disk are on `performance.now()`, which stays: what waits for the day asks one of these two.
  if (isMainThread) {
    const ours = (file) => import(pathToFileURL(path.resolve(path.dirname(process.argv[1]), '..', file)).href);
    (await ours('lib/clock.ts')).systemClock.steady = () => performance.now() + ahead;
    (await ours('drivers/runner.ts')).systemTimers.now = () => performance.now() + ahead;
  }

  const late = new Map();
  const short = new Map();
  const due = (timer) => { const one = late.get(timer); late.delete(timer); real.clear(timer); one?.run(); };
  globalThis.setTimeout = Object.assign((run, ms, ...args) => {
    if (!(ms >= LONG) || /[\\/]host[\\/](?:git|world)\.ts/.test(new Error().stack)) {
      const timer = real.set(() => { short.delete(timer); run(...args); }, ms);
      if (ms >= 1_000) short.set(timer, performance.now());
      return timer;
    }
    const timer = real.set(() => due(timer), ms);
    late.set(timer, { at: now() + ms, run: () => run(...args) });
    return timer;
  }, real.set);
  globalThis.clearTimeout = (timer) => { late.delete(timer); short.delete(timer); real.clear(timer); };

  let measured = said('measure');
  setInterval(() => {
    const wanted = Number(said('clock'));
    if (wanted > ahead && ![...short.values()].some((since) => performance.now() - since < STANDS)) {
      ahead = Math.min(wanted, ahead + MINUTE);
      for (const [timer] of [...late].filter(([, one]) => one.at <= now()).sort(([, a], [, b]) => a.at - b.at)) real.set(due, 0, timer);
      if (isMainThread) writeFileSync(path.join(fake, 'clock-at'), String(ahead));
    }
    const asked = isMainThread ? said('measure') : measured;
    if (asked === measured) return;
    measured = asked;
    setFlagsFromString('--expose-gc');
    const collect = vm.runInNewContext('gc');
    collect();
    collect();
    const holds = {};
    for (const kind of process.getActiveResourcesInfo()) holds[kind] = (holds[kind] ?? 0) + 1;
    writeFileSync(path.join(fake, `measured-${asked}.json`), JSON.stringify({ ...process.memoryUsage(), late: late.size, holds }));
  }, 10).unref();
}
