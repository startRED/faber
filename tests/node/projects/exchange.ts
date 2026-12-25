// The attack a deletion must stand: while it runs, a thread changes folders of the tree for junctions to a folder outside.
// The same as the addon's own test does (tests/node/native/files.test.ts), here against what the engine calls.
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';

const SUBS = ['c0', 'c1', 'c2', 'c3'];
const thread = `
  const fs = require('node:fs');
  const path = require('node:path');
  const { workerData: { dir, away, outside, last }, parentPort } = require('node:worker_threads');
  parentPort.once('message', () => {
    const until = performance.now() + 500;
    let done = 0;
    for (const name of ${JSON.stringify(SUBS)}) {
      const at = path.join(dir, name);
      while (performance.now() < until && fs.existsSync(path.join(at, 'f0')) && fs.existsSync(path.join(at, last)));
      for (let tries = 0; tries < 200; tries++) {
        try {
          fs.renameSync(at, path.join(away, name));
          fs.symlinkSync(outside, at, 'junction');
          done++;
          break;
        } catch (error) { if (error.code === 'ENOENT') break; }
      }
    }
    parentPort.postMessage(done);
  });
  parentPort.postMessage('ready');`;

/** One round in the empty folder `at`. Answers how many folders were changed and how many files outside were lost. */
export async function exchanged(at: string, removeTree: (dir: string) => Promise<unknown>): Promise<{ changed: number; lost: number }> {
  const [outside, dir, away] = [join(at, 'outside'), join(at, 'tree'), join(at, 'away')];
  const names = Array.from({ length: 200 }, (_, i) => `f${i}`);
  mkdirSync(away, { recursive: true });
  // The same names on both sides: a name read in the tree must not be removed through the link.
  for (const place of [outside, ...SUBS.map((name) => join(dir, name))]) {
    mkdirSync(place, { recursive: true });
    for (const name of names) writeFileSync(join(place, name), 'x');
  }
  const worker = new Worker(thread, { eval: true, workerData: { dir, away, outside, last: names.at(-1) } });
  const next = (): Promise<unknown> => new Promise((resolve, reject) => { worker.once('message', resolve).once('error', reject); });
  await next();
  const done = next();
  worker.postMessage('go');
  // The exchange may get in the way of the removal; what counts is what it never reaches.
  await removeTree(dir).catch(() => {});
  const changed = Number(await done);
  await worker.terminate();
  await removeTree(dir).catch(() => {});
  return { changed, lost: names.length - readdirSync(outside).length };
}
