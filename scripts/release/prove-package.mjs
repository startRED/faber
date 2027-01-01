// Proves the unpacked package on this PC, in a data folder and a window profile of its own: it opens, its engine answers, a
// conversation is sent, answered and still there after a restart, and its worker threads and native addon come from inside it.
//
//   node scripts/release/prove-package.mjs --work F:\some\empty\folder [--electron <folder of electron.exe>]
//
// It installs nothing and hears nothing of an installed Faber.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { environment } from '../compare/engine.mjs';
import { dist } from '../dist.mjs';
import { eventually, faber, powershell, processesOf, standIn } from './package-run.mjs';

const { values } = parseArgs({ options: { work: { type: 'string' }, electron: { type: 'string' } } });
assert.ok(values.work && path.isAbsolute(values.work), '--work <an empty folder>');
const world = path.join(values.work, 'world');
rmSync(world, { recursive: true, force: true });
const { app, installedMegabytes } = await dist({ version: '3.0.0', installer: false, out: path.join(values.work, 'out'), electron: values.electron });
console.log(`packed ${installedMegabytes.toFixed(0)} MB`);

const data = path.join(world, 'data');
const env = environment(world, []);
for (const folder of [data, env.TEMP, env.APPDATA, env.LOCALAPPDATA]) mkdirSync(folder, { recursive: true });
// No word about the CLIs: Faber finds them as it finds a person's.
delete env.FABER_CLI_CLAUDE;
delete env.FABER_CLI_GEMINI;
standIn(path.join(env.APPDATA, 'npm'), world);
const site = path.join(world, 'site');
mkdirSync(site);
writeFileSync(path.join(data, 'projects.json'), JSON.stringify([{ id: 'site', name: 'Site', path: site, separateCopies: false }]));
const it = faber({ folder: app, env, data });
const running = [];
const start = async () => {
  const run = it.open();
  running.push(run);
  assert.equal((await it.ready(60_000)).version, '3.0.0');
  return run;
};
const quit = async (run) => {
  it.closeWindow(run.pid);
  let code;
  void run.ended.then((ended) => { code = ended; });
  await eventually('It did not quit by itself', () => code !== undefined, 30_000);
  assert.equal(code, 0);
  await eventually('A process stayed behind', () => it.processes().length === 0, 20_000);
};
try {
  const first = await start();
  const id = await it.say('The first words');
  const said = it.read(id);
  assert.equal(said[0].text, 'The first words');
  assert.ok(said.at(-1).role === 'assistant' && said.at(-1).text.length > 10, JSON.stringify(said));
  // Each of these runs in a worker thread.
  assert.match(it.ask('export', id).markdown, /The first words/);
  await eventually('The search found nothing', () => it.ask('search', 'first', 'words').hits.length > 0, 20_000);
  const loaded = powershell(`Get-Process -Id ${it.processes().map((row) => row.pid).join(',')} | ForEach-Object { $_.Modules } | Where-Object { $_.ModuleName -like '*.node' } | ForEach-Object { $_.FileName }`).split(/\r?\n/);
  assert.ok(loaded.length > 0 && loaded.every((file) => file.toLowerCase() === path.join(app, 'resources/faber-native.node').toLowerCase()), loaded.join());
  console.log(`ok  opened, answered, exported, searched; ${loaded.length} processes loaded ${path.relative(app, loaded[0])}`);
  const { tools, said: toolSaid } = await it.tool('site');
  assert.ok(tools.includes('faber') && /rename/.test(toolSaid), toolSaid);
  const servers = readFileSync(path.join(world, 'servers.txt'), 'utf8').trim().split('\n').map(Number);
  assert.ok(processesOf(path.join(app, 'bin/faber.exe')).some((row) => servers.includes(row.pid)), 'the tool server is the packed command line');
  console.log('ok  Antigravity used a tool through the packed command line');
  console.log(`ok  with nobody reading it, the tool server ended ${await it.serverEnds('site', world, (cli) => process.kill(cli))} ms after its CLI`);
  await quit(first);
  const listedBy = () => JSON.parse(readFileSync(path.join(data, 'conversation-list.json'), 'utf8')).build;
  const program = listedBy();

  const second = await start();
  assert.deepEqual(it.read(id), said, 'the conversation after a restart');
  await it.say('And more', id);
  assert.equal(it.read(id).length, said.length * 2);
  await quit(second);
  const third = await start();
  console.log(`ok  and ${await it.serverEnds('site', world, () => third.kill())} ms after a Faber ended by force`);
  await eventually('A process stayed behind', () => it.processes().length === 0, 20_000);
  assert.equal(listedBy(), program, 'each start took itself for another program and read every conversation again');
  console.log('ok  the conversation was still there after a restart, and went on');
  console.log(existsSync(path.join(data, 'startup.log')) ? readFileSync(path.join(data, 'startup.log'), 'utf8').trim() : 'no startup.log');
} finally {
  for (const run of running) run.kill();
}
