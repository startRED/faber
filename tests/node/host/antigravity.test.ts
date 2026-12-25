// Antigravity in a whole Faber: the CLI starts Faber's own program as a tool server, a call goes through it into the engine
// and back, and closing Faber leaves nothing of it running. The engine runs with the comparator's small environment.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Engine } from '../../../scripts/compare/engine.mjs';
import { toolServer } from '../../../src/host/antigravity.ts';
import { temporaryFolder } from '../temp.ts';

const ROOT = temporaryFolder('antigravity');
after(() => rm(ROOT, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }));

test('an installed Faber is its own command line, and one from the sources is run as plain Node', () => {
  const script = fileURLToPath(new URL('../../../src/cli/main.ts', import.meta.url));
  assert.deepEqual(toolServer('C:/Faber/bin/faber.exe', 'C:/Faber/faber.exe', true), { command: 'C:/Faber/bin/faber.exe' });
  assert.deepEqual(toolServer(undefined, 'node.exe', false), { command: 'node.exe', args: [script] });
  assert.deepEqual(toolServer(undefined, 'electron.exe', true), { command: 'electron.exe', args: [script], env: { ELECTRON_RUN_AS_NODE: '1' } });
});

const running = (pid: number): boolean => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

test("a call of Antigravity goes through Faber's tool server into the engine and back, and nothing stays running", async (t) => {
  for (const folder of ['home', 'tmp', 'data', 'fake', 'site']) mkdirSync(join(ROOT, folder), { recursive: true });
  writeFileSync(join(ROOT, 'data', 'projects.json'), JSON.stringify([{ id: 'site', name: 'Site', path: join(ROOT, 'site'), separateCopies: false }]));
  const cli = { command: process.execPath, prefix: [resolve(import.meta.dirname, 'support/agy_with_tools.mjs'), ROOT] };
  const entry = join(ROOT, 'main.mjs');
  writeFileSync(entry, `process.env.FABER_CLI_GEMINI = ${JSON.stringify(JSON.stringify(cli))};\nawait import(${JSON.stringify(pathToFileURL(resolve(import.meta.dirname, '../../../src/host/main.ts')).href)});\n`);
  process.env.FABER_TS_HOST = entry;
  const engine = new Engine('ts', ROOT, []);
  delete process.env.FABER_TS_HOST;
  t.after(async () => engine.ended ?? engine.stop());
  await engine.started();
  await engine.call('setup_check', { vendor: 'antigravity' });
  const { ok: state } = (await engine.call('state')) as { ok: { antigravityModels?: { id: string }[] } };
  assert.deepEqual(state.antigravityModels?.map((model) => model.id), ['gemini-4-neon-high'], 'the models of the check are there for the screen');
  const { ok: id, error } = (await engine.call('send', { req: { area: 'project', projectId: 'site', text: 'Hello', images: [], files: [], choice: { vendor: 'gemini' } } })) as { ok: string; error?: unknown };
  assert.equal(error, undefined);
  await engine.idle();
  const { ok: conversation } = (await engine.call('open', { id })) as { ok: { messages: { role: string; status: string; text: string; tools?: { name: string; ok?: boolean }[] }[] } };
  const reply = conversation.messages.at(-1);
  assert.equal(reply?.status, 'done');
  const { tools, said } = JSON.parse(reply.text) as { tools: string[]; said: string };
  assert.ok(tools.includes('faber') && tools.includes('catalog'), String(tools));
  assert.match(said, /rename/, "the engine's own answer");
  const pids = readFileSync(join(ROOT, 'servers.txt'), 'utf8').trim().split('\n').map(Number);
  assert.ok(pids.length > 0 && pids.every(running));
  assert.equal(await engine.stop(), 0);
  assert.deepEqual(pids.filter(running), []);
});
