// The offer of a larger version, however its card is answered, and a memory search of a project that was removed. Ported
// from `engine/tests/toolbox.rs`.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Permissions } from '../../../src/contract/driver.ts';
import type { Services } from '../../../src/contract/ports.ts';
import type { TurnRef } from '../../../src/contract/state.ts';
import { branchHere } from '../../../src/engine/branch.ts';
import { memorySearch } from '../../../src/engine/memory_search.ts';
import { buildTools } from '../../../src/engine/tools.ts';
import type { Conversation, Settings } from '../../../src/shared/model.ts';
import { item, NODE, server, shop } from '../projects/support/tool_store.ts';
import { temporaryFolder } from '../temp.ts';
import { openDesk, until } from './support/desk.ts';
import { fakeInstaller } from './support/installer.ts';
import { libraryWorld } from './library/world.ts';
import { quietChanges } from './support/quiet.ts';

// Nobody's own folders are read.
process.env['USERPROFILE'] = process.env['HOME'] = temporaryFolder('home');

const RUNTIME = { kind: 'file', source: 'https://github.com/x/y', sha256: 'aa', size: 3, weights_license: '', capability: 'computer', command: 'control.exe' } as const;
const stock = () =>
  shop([
    [item('careful'), { 'SKILL.md': '---\nname: careful\ndescription: Be careful.\n---\nBe careful.' }],
    [item('pages', 'browser', { server: server() }), { 'run.js': '' }],
    [item('computer-control', 'computer', { runtime: RUNTIME }), { 'SKILL.md': 'x' }],
  ]);

/** A project's agent at work in this mode, with the catalog in its toolbox. */
const agent = async (permissions: Permissions = 'ask', { settings, area = 'project', more = {} }: { settings?: Settings; area?: 'project' | 'chat'; more?: Partial<Conversation> } = {}) => {
  const store = await stock();
  const bench = fakeInstaller(store);
  const revoked: string[] = [];
  const computer = { withheld: async () => true, why: async () => undefined, launch: () => undefined, revoke: () => void revoked.push('revoke'), endAll: () => {} };
  const desk = await openDesk({
    folder: temporaryFolder('toolbox'),
    settings: { webSearch: 'off', ...settings },
    replaced: { tools: (s) => buildTools(s, { shop: () => ({ kits: store.kits, installer: bench.installer, node: () => NODE, vram: async () => null }), computer }) },
  });
  desk.mode.now = permissions;
  const { id, turn } = await desk.working(area, more);
  const answers = new Map<string, readonly [boolean, string]>();
  let calls = 0;
  const heard = async (call: string): Promise<readonly [boolean, string]> => {
    await until(() => answers.has(call));
    return answers.get(call)!;
  };
  const say = (input: unknown, tool = 'Catalog', by: TurnRef = turn): string => {
    const call = `call-${(calls += 1)}`;
    void desk.s.answer(by, { type: 'toolboxCall', id: call, tool, input }, (ok, text) => void answers.set(call, [ok, text]));
    return call;
  };
  const log = join(desk.dataDir, 'self-changes.jsonl');
  return {
    ...desk, ...bench, store, id, turn, heardOf: answers, revoked, heard, say, logFile: log,
    /** Calls and waits for the answer. */
    ask: (input: unknown, tool?: string) => heard(say(input, tool)),
    /** Calls and waits for the card. */
    async carded(input: unknown, tool?: string): Promise<string> {
      const call = say(input, tool);
      await until(() => answers.has(call) || desk.card(id, call));
      assert.ok(desk.card(id, call), answers.get(call)?.[1] ?? 'no card');
      return call;
    },
    click: (request: string, allow: boolean, always = false) => desk.call('answer', { id, turnId: turn.reply, requestId: request, allow, always }),
    lines: (): Record<string, unknown>[] => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>) : []),
    steps(): string[] {
      return this.lines().map(({ kind, id: of, how, result }) => `${String(kind)} ${String(of)} ${String(how)} ${String(result)}`);
    },
  };
};
type Agent = Awaited<ReturnType<typeof agent>>;

const OFFER = { question: 'How far should this go?', asked: 'Only the button.', bigger: 'The whole page.' };
const LARGER = 'The person wants the larger version: The whole page.. Do that.';

test('skipping, choosing as asked, the larger version or words of one’s own each give the agent its own result', async () => {
  for (const [how, want] of [['skip', 'as asked'], [OFFER.asked, 'as asked'], [OFFER.bigger, LARGER], ['only the login page', 'The person answered: only the login page.']] as const) {
    const a = await agent();
    const call = await a.carded(OFFER, 'OfferBigger');
    const { questions } = a.card(a.id, call)!.input as { questions: { question: string }[] };
    if (how === 'skip') await a.click(call, false);
    else await a.call('answer_question', { id: a.id, turnId: a.turn.reply, requestId: call, answers: { [questions[0]!.question]: how } });
    const [ok, text] = await a.heard(call);
    assert.equal(ok, true);
    assert.equal(text, want === 'as asked' ? 'The person chose the request as asked. Do exactly that.' : want, how);
    assert.deepEqual(a.waiting(a.id), []);
  }
});

test('a branch of a conversation that made the offer starts with the offer spent', async () => {
  const w = await libraryWorld([]);
  const s = Object.assign(Object.create(w.services) as Services, {
    turns: { busy: () => false, current: () => undefined, moving: () => () => {} },
    changes: { ...quietChanges, blocked: () => false, writing: () => false },
  });
  s.conversations.create({ id: 'c', area: 'chat', title: 'Page', biggerOffered: true, messages: [{ id: 'm', role: 'user', text: 'Fix the button', at: 1 }] });
  await s.conversations.saved('c');
  const branch = await branchHere(s, 'c', 'm');
  assert.equal(s.conversations.get(branch)?.biggerOffered, true);
});

test('a memory search of a conversation whose project was removed says it is for a project\'s own agent and searches nothing', () => {
  let searched = 0;
  const s = {
    conversations: { get: () => ({ area: 'project', projectId: 'gone' }) },
    projects: { get: () => undefined },
    store: { search: { queryProject: () => ((searched += 1), Promise.resolve([])) } },
  } as unknown as Services;
  const said: [boolean, string][] = [];
  void memorySearch(s)({ conversation: 'c', reply: 'r', sid: 1 }, { type: 'toolboxCall', id: '1', tool: 'MemorySearch', input: { query: 'zebra' } }, (ok, text) => void said.push([ok, text]));
  assert.deepEqual([said, searched], [[[false, "Faber searches a memory only for a project's own agent."]], 0]);
});
