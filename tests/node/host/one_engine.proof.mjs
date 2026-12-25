// The proof that the first engine (2.0, in Rust) and this one never have one data folder open together, with nothing but
// the folder between them: no window, no place, as after a crash of the window's process. The first engine is stood in by
// what it holds while it is open: the data folder's claim (`budget.lock`) and the lock of a move (`start.lock`), taken
// with the same calls, which this engine's addon makes from the same crate.
//
//   node tests/node/host/one_engine.proof.mjs [folder]
//
// The folder (`../ts-tmp/one-engine` beside the checkout) is emptied at the start and at the end.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Engine, ROOT } from '../../../scripts/compare/engine.mjs';
import { lockFile } from '../../../src/native/index.ts';
import { claimFolder } from '../../../src/store/budget.ts';

const base = path.resolve(process.argv[2] ?? path.join(ROOT, '../ts-tmp/one-engine'));
const clear = () => rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
clear();
for (const dir of ['home/AppData/Local', 'home/AppData/Roaming', 'tmp', 'data/conversations']) mkdirSync(path.join(base, dir), { recursive: true });
const world = realpathSync.native(base);
const chat = path.join(world, 'data/conversations/one.json');
writeFileSync(path.join(world, 'data/settings.json'), JSON.stringify({ setup: 'done', language: 'en' }));
writeFileSync(chat, JSON.stringify({ id: 'one', title: 'T0', area: 'chat', createdAt: 1, updatedAt: 2, messages: [{ id: 'q', role: 'user', text: 'Hello', at: 1 }] }));

const title = () => JSON.parse(readFileSync(chat, 'utf8')).title;
const contents = () => Object.fromEntries(readdirSync(path.join(world, 'data'), { recursive: true }).filter((name) => !/\.(log|lock)$/.test(name) && statSync(path.join(world, 'data', name)).isFile()).map((name) => {
  try { return [name, createHash('sha256').update(readFileSync(path.join(world, 'data', name))).digest('hex')]; } catch { return [name, 'held']; }
}));
const started = [];
const data = path.join(world, 'data');
const start = () => {
  const engine = new Engine('ts', world, []);
  started.push(engine);
  return engine;
};
const open = async () => {
  const engine = start();
  await engine.started();
  return engine;
};
const rename = async (engine, to) => {
  assert.deepEqual(await engine.call('rename', { id: 'one', title: to }), { ok: null });
  await engine.when(() => title() === to, `${to} on the disk`);
};
/** A start beside the engine that is open ends by itself and changes no file. */
const refused = async () => {
  const before = contents();
  const late = start();
  assert.equal(await Promise.race([late.exited, late.started().then(() => 'opened')]), 1, late.stderr);
  assert.deepEqual(contents(), before);
  return late.stderr.trim().split('\n').at(-1).slice(0, 200);
};
const said = (what) => console.log(`ok  ${what}`);

/** The first engine, open: what it holds, or nothing when another has the folder. */
const firstEngine = async () => {
  mkdirSync(path.join(data, 'storage-move'), { recursive: true });
  const move = await lockFile(path.join(data, 'storage-move', 'start.lock'));
  const claim = move && (await claimFolder(data).catch(() => undefined));
  if (!claim) return void move?.close();
  return { close: async () => (await claim.close(), move.close()) };
};

try {
  let ours = await open();
  await rename(ours, 'T1');
  assert.equal(await firstEngine(), undefined);
  said('this one open, the first is refused');
  // Saves, one that replaces a file and one of the settings included, do not let the folder go.
  for (let i = 0; i < 5; i += 1) await rename(ours, `T2.${i}`);
  assert.equal((await ours.call('save_settings', { patch: { userName: 'Bia' } })).error, undefined);
  await assert.rejects(claimFolder(data));
  assert.match(await refused(), /error\.store\.otherFaber/);
  await rename(ours, 'T3');
  said('after its saves both are still refused, and it goes on');
  assert.equal(await ours.stop(), 0);
  let first = await firstEngine();
  assert.ok(first, 'closed: nothing is left held');
  assert.match(await refused(), /error\.store\.otherFaber/);
  await first.close();
  said('the first one open, this one refused');
  ours = await open();
  await rename(ours, 'T6');
  ours.child.kill('SIGKILL');
  await ours.exited;
  first = await firstEngine();
  assert.ok(first, 'ended by force: nothing is left held');
  await first.close();
  assert.equal(title(), 'T6');
  said('ended by force: nothing is left held');
} finally {
  for (const engine of started) if (engine.ended === undefined) engine.child.kill();
  await Promise.all(started.map((engine) => engine.exited));
  clear();
}
