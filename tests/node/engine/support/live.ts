// An engine as the desktop starts it (`src/host/main.ts`, every module its own): a process spoken to in lines, and the
// comparator's fake CLIs behind it. Each world is a folder of its own.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { after } from 'node:test';
import { calls, Engine, environment, type Said, talks as talking } from '../../../../scripts/compare/engine.mjs';
import { temporaryFolder } from '../../temp.ts';

const ROOT = temporaryFolder('live');
// A program that just ended may keep its folder for a moment.
after(() => rm(ROOT, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }));

export const CHAT = readFileSync(resolve(import.meta.dirname, '../../../fixtures/claude/chat.jsonl'), 'utf8').trim().split('\n');
/** The recorded chat, each word some milliseconds after the one before. */
export const slowly = (world: string, ms: number): void => {
  const pause = JSON.stringify({ dir: 'out', msg: { faber_pause: ms } });
  const file = join(world, 'fake/slow.jsonl');
  writeFileSync(file, CHAT.flatMap((line) => (line.includes('text_delta') ? [line, pause] : [line])).join('\n'));
  use(world, { file, any: true });
};
export const CODEX = readFileSync(resolve(import.meta.dirname, '../../../fixtures/codex/chat.jsonl'), 'utf8').trim().split('\n');
export const useOf = (world: string, vendor: string, how: unknown): void => writeFileSync(join(world, 'fake/use.json'), JSON.stringify({ [vendor]: how }));
/** The recorded chat, which stops after its first words until `release`. */
export const holdingFile = (world: string, vendor = 'claude') => {
  const file = join(world, `fake/holding-${vendor}.jsonl`);
  const [lines, words] = vendor === 'claude' ? [CHAT, 'text_delta'] : [CODEX, 'agentMessage/delta'];
  const at = lines.findIndex((line) => line.includes(words)) + 1;
  rmSync(join(world, 'fake/release'), { force: true });
  writeFileSync(file, [...lines.slice(0, at), JSON.stringify({ dir: 'out', msg: { faber_hold: true } }), ...lines.slice(at)].join('\n'));
  return { file, any: true };
};
export const holding = (world: string, vendor = 'claude'): void => useOf(world, vendor, holdingFile(world, vendor));
export const textOf = (file: string): string | null => (existsSync(file) ? readFileSync(file, 'utf8') : null);
export const release = (world: string): void => writeFileSync(join(world, 'fake/release'), '');
export const use = (world: string, claude: unknown): void => writeFileSync(join(world, 'fake/use.json'), JSON.stringify({ claude }));
/** The conversations' own processes. */
export const talks = (world: string) => calls(world).filter(talking);
export const ASKED = 'In one sentence: why is the sky blue?';
export const NO_GIT_ON_PATH = { PATH: join(process.env['SystemRoot'] ?? '/nowhere', 'System32') };
export const worldOf = (name: string): string => {
  const world = join(ROOT, name);
  for (const folder of ['home', 'tmp', 'data', 'fake']) mkdirSync(join(world, folder), { recursive: true });
  return world;
};
/** An engine that ends with its test, also one that failed. */
export const started = async (
  world: string, stop: (end: () => Promise<unknown>) => void, clis: readonly string[] = ['claude'], more?: Readonly<Record<string, string>>,
): Promise<Engine> => {
  const engine = new Engine('ts', world, clis, undefined, more);
  stop(async () => engine.ended ?? engine.stop());
  await engine.started();
  return engine;
};
export const request = (text: string, conversationId?: string) => ({ req: { ...(conversationId && { conversationId }), area: 'chat', text, images: [], files: [], choice: { vendor: 'claude' } } });
export const send = async (engine: Engine, text: string, id?: string): Promise<string> => {
  const { ok, error } = await engine.call('send', request(text, id));
  assert.equal(error, undefined);
  return ok as string;
};
export const messagesOf = (said: readonly Said[], id: string, role: string) => said.flatMap(({ event }) => (event?.type === 'message' && event.conversationId === id && event.message.role === role ? [event.message] : []));
/** The words a screen ends with when it puts the pieces together as they come. */
export const followed = (said: readonly Said[], id: string): string => messagesOf(said, id, 'assistant').reduce((text, m) => (m.textFrom === undefined ? m.text : text.slice(0, m.textFrom) + m.text), '');
/** The title a small model gives after the first answer; nothing waits for it. */
export const named = async (engine: Engine, id: string, title: string): Promise<void> => {
  for (let left = 100; (await engine.call('open', { id })).ok.title !== title; left -= 1) {
    assert.ok(left > 0, 'the title never came');
    await new Promise((over) => setTimeout(over, 50));
  }
};
export const lastOf = async (engine: Engine, id: string) => (await engine.call('open', { id })).ok.messages.at(-1);
/** The reply on the screen has words, and is still coming. */
export const streaming = (engine: Engine, id: string): Promise<unknown> => engine.when(() => messagesOf(engine.said, id, 'assistant').find((m) => m.status === 'streaming' && m.text !== ''), 'the first words');
/** What the disk has of a conversation's last message: a streaming reply is saved again a moment after each change. */
export const savedText = (world: string, id: string): string => JSON.parse(textOf(join(world, 'data/conversations', `${id}.json`)) ?? '{"messages":[{"text":""}]}').messages.at(-1).text;
let seed: string | undefined;
/** A repository with one saved file, known to Faber under its name. */
export const repository = (world: string, name: string, separateCopies: boolean) => {
  if (seed === undefined) {
    const cwd = mkdtempSync(join(ROOT, 'repository-'));
    writeFileSync(join(cwd, 'a.txt'), 'before');
    const env = environment(world, []);
    for (const args of [['init', '-q'], ['add', '.'], ['commit', '-qm', 'first']]) {
      execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { cwd, env, windowsHide: true, stdio: 'pipe' });
    }
    seed = cwd;
  }
  const path = join(world, name);
  cpSync(seed, path, { recursive: true, errorOnExist: true, force: false });
  return { id: name, name, path, separateCopies };
};
export const read = (folder: string, name = 'a.txt'): string | null => textOf(join(folder, name));
/** The point of the last message, once nothing that began before it may still write. */
export const closedPoint = async (engine: Engine, id: string): Promise<{ messageId: string }> => {
  for (let left = 400; ; left -= 1) {
    const point = (await engine.call('rewind_points', { id })).ok?.at(-1);
    if (point?.sealed) return point;
    assert.ok(left > 0, `the point never closed: ${engine.stderr}`);
    await new Promise((over) => setTimeout(over, 50));
  }
};
export const restore = async (engine: Engine, id: string, mode: 'files' | 'both'): Promise<void> => {
  const { messageId } = await closedPoint(engine, id);
  const { ok, error } = await engine.call('rewind_restore', { request: { conversationId: id, messageId, mode, savedVersions: [] } });
  assert.deepEqual([error, ok?.failed, ok?.kept, ok?.partial, ok?.recovery], [undefined, [], [], false, false]);
};
