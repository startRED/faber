// A whole Faber started from the shell of an agent of a model on this PC: its own CLIs talk to the person's account, never to
// that model. The engine runs with the comparator's small environment and its fake CLI, which writes down what it was given.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { calls, Engine } from '../../../scripts/compare/engine.mjs';
import { IDENTITY_VARS } from '../../../src/core/proc.ts';
import { agentEnvironment, modelOf } from '../../../src/store/local_models.ts';
import { temporaryFolder } from '../temp.ts';

const ROOT = temporaryFolder('by-agent');
after(() => rm(ROOT, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }));

test('who the agent was and the address and key of its model on this PC stop at the Faber it started', async (t) => {
  for (const folder of ['home', 'tmp', 'data', 'fake']) mkdirSync(join(ROOT, folder), { recursive: true });
  const given = Object.entries({ FABER_AGENT_DEPTH: '1', FABER_AGENT_TOKEN: 'its', FABER_AGENT_AUTH: 'its', FABER_CONVERSATION: 'its', ...agentEnvironment(modelOf('m.gguf', 'local-one'), 4000, 'key-of-the-server') }).filter(([, value]) => value !== null);
  const entry = join(ROOT, 'main.mjs');
  // gh and other programs get the engine's environment as it is, so its names are written down once it has started.
  const names = `(await import('node:fs')).writeFileSync(${JSON.stringify(join(ROOT, 'names.json'))}, JSON.stringify(Object.keys(process.env)))`;
  writeFileSync(entry, `Object.assign(process.env, ${JSON.stringify(Object.fromEntries(given))});\nsetInterval(async () => ${names}, 200).unref();\nawait import(${JSON.stringify(pathToFileURL(resolve(import.meta.dirname, '../../../src/host/main.ts')).href)});\n`);
  process.env.FABER_TS_HOST = entry;
  const engine = new Engine('ts', ROOT, ['claude']);
  delete process.env.FABER_TS_HOST;
  t.after(async () => engine.ended ?? engine.stop());
  await engine.started();
  await engine.call('send', { req: { area: 'chat', text: 'Hello', images: [], files: [], choice: { vendor: 'claude' } } });
  await engine.idle();
  const started = calls(ROOT) as readonly { readonly env: Readonly<Record<string, string>> }[];
  assert.ok(started.length > 0);
  const ours = given.map(([name]) => name).filter((name) => !['FABER_AGENT_DEPTH', 'NO_PROXY', 'no_proxy'].includes(name));
  // A session of this Faber's own speaks as itself.
  for (const { env } of started) assert.deepEqual(ours.filter((name) => (IDENTITY_VARS.includes(name) ? env[name] === 'its' : name in env)), []);
  const left = JSON.parse(readFileSync(join(ROOT, 'names.json'), 'utf8')) as string[];
  assert.deepEqual(ours.filter((name) => left.includes(name)), []);
});
