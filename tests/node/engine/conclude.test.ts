// What Faber asks of a project task that ended without a conclusion, or with one it refused, and of notes that grew too long.
// The real turns and waits, sessions that only listen, and notes on the real disk. Ported from the tests of `ended.rs`.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { correct } from '../../../src/engine/conclude.ts';
import type { KeptDecision } from '../../../src/shared/kept.ts';
import type { Conversation, Message, ToolUse, WrapUp } from '../../../src/shared/model.ts';
import { keptOf } from '../../../src/store/project_memory.ts';
import { JOBS } from '../../../src/worker/jobs.ts';
import { temporaryFolder } from '../temp.ts';
import { type Desk, openDesk, settled } from './support/desk.ts';

const root = temporaryFolder('conclude');
let desks = 0;
const RULE = '- Keep exports local.';
const DONE = { recap: 'All of it.', done: true, outcome: 'done' } as WrapUp;
const wrote = { id: 'w', name: 'Write', input: { file_path: 'a.html' }, ok: true } as ToolUse;
const noted = { id: 'n', name: 'Edit', input: { file_path: '.faber/decisions.md' }, ok: true } as ToolUse;

const desk = async (on: readonly string[] = ['conclude', 'foldNotes']): Promise<Desk & { looks: () => number; notes: (text: string) => void }> => {
  let looks = 0;
  const workers = {
    async run(name: keyof typeof JOBS, ...args: never[]): Promise<unknown> {
      try {
        return await (JOBS[name] as (...args: never[]) => unknown)(...args);
      } finally {
        if (name === 'foldState') looks += 1;
      }
    },
  };
  const d = await openDesk({ folder: join(root, `${(desks += 1)}`), world: { workers } as never });
  const kept: KeptDecision[] = [keptOf(RULE)];
  Object.assign(d.s.store, { decisions: { read: async () => kept } });
  for (const name of on) d.around.automatic.add(name);
  mkdirSync(join(d.project, '.faber'), { recursive: true });
  // The engine may still be reading the file (EBUSY on Windows). It lets go on this same thread, so the wait must not block it.
  const notes = async (text: string): Promise<void> => {
    for (let tries = 200; ; tries -= 1) {
      try {
        return writeFileSync(join(d.project, '.faber/decisions.md'), text);
      } catch (e) {
        if (tries === 0 || (e as NodeJS.ErrnoException).code !== 'EBUSY') throw e;
        await new Promise((done) => setTimeout(done, 10));
      }
    }
  };
  return { ...d, looks: () => looks, notes };
};
const waitFor = async (what: () => boolean): Promise<void> => {
  for (let i = 0; i < 1000 && !what(); i += 1) await new Promise((done) => setTimeout(done, 5));
  assert.ok(what(), 'it never came');
};
/** The turn under way ends well, and Faber's look at it is over. */
const ends = async (d: Awaited<ReturnType<typeof desk>>, id: string, more: Partial<Message>, looked = true): Promise<void> => {
  const { reply } = d.s.turns.current(id) as { reply: string };
  const before = d.looks();
  d.says(id, { type: 'text', text: 'Finished.' });
  d.s.conversations.message(id, reply, (m) => void Object.assign(m, more));
  d.done(id);
  if (looked) await waitFor(() => d.looks() > before);
  await settled();
};
const asks = (d: Desk, id: string): readonly string[] => (d.s.conversations.get(id)?.messages ?? []).filter((m) => m.wake?.why === 'wake.conclusion').map((m) => m.text);

test('a task that changed files and did not conclude is asked once, and not again when it still does not', async () => {
  const d = await desk();
  const { id } = await d.working('project');
  await ends(d, id, { tools: [wrote] });
  assert.equal(asks(d, id).length, 1);
  assert.match(asks(d, id)[0] ?? '', /^Faber sends this, not the person: your last turn ended without concluding/);
  await ends(d, id, {}, false);
  assert.equal(asks(d, id).length, 1);
  assert.equal(d.s.turns.current(id), undefined);
});

test('a refused conclusion is told why; each refusal of its proof is answered, up to the limit', async () => {
  const d = await desk();
  const { id } = await d.working('project');
  d.s.conversations.edit(id, 'turns', (c) => void delete (c.messages[0] as Message).wake);
  await ends(d, id, { tools: [wrote], conclusionError: 'Faber did not accept done: run the tests' });
  assert.match(asks(d, id)[0] ?? '', /was not accepted yet[\s\S]*The previous conclusion was rejected: Faber did not accept done: run the tests\. Correct it in the closing block\.$/);
  for (let i = 0; i < 3; i += 1) await ends(d, id, { conclusionError: 'Faber did not accept done: again' });
  assert.equal(asks(d, id).length, 4);
  assert.match(asks(d, id)[1] ?? '', /ended without concluding/, 'its answer to Faber folds away, so it writes the message again');
  await ends(d, id, { conclusionError: 'Faber did not accept done: again' }, false);
  assert.equal(asks(d, id).length, 4);
});

test('nobody is asked who has something else to do, in a chat, or with it turned off', async () => {
  const cases: [string, (d: Desk, id: string) => void][] = [
    ['waits for its conversations', (d, id) => d.s.conversations.edit(id, 'turns', (c) => void (c.waitingOn = { ids: ['child'], note: 'x', since: 1, until: 9e9 } as never))],
    ['turned off', (d) => d.around.automatic.clear()],
    ['put away', (d, id) => d.s.conversations.edit(id, 'turns', (c) => void Object.assign(c, { archivedAt: 1 }))],
    ['runs on this PC', (d, id) => d.s.conversations.message(id, d.lastOf(id).id, (m) => void (m.vendor = 'local'))],
    ['a card waits for the person', (d, id) => d.s.conversations.message(id, d.lastOf(id).id, (m) => void Object.assign(m, { vendor: 'codex', permissions: [{ requestId: 'x', tool: 'ExitPlanMode', input: {} }] }))],
  ];
  for (const [what, make] of cases) {
    const d = await desk();
    const { id } = await d.working('project');
    make(d, id);
    await ends(d, id, { tools: [wrote] }, false);
    await new Promise((done) => setTimeout(done, 20));
    assert.deepEqual(asks(d, id), [], what);
  }
  const d = await desk();
  const { id } = await d.working('chat');
  await ends(d, id, { tools: [wrote] }, false);
  assert.deepEqual(asks(d, id), []);
});

test('a message sent while the notes are read takes the place of the question', async () => {
  const d = await desk();
  const { id } = await d.working('project');
  const before = d.looks();
  const { reply } = d.s.turns.current(id) as { reply: string };
  d.s.conversations.message(id, reply, (m) => void (m.tools = [wrote]));
  d.done(id);
  await d.s.turns.sendByItself(id, 'Something else', { why: 'wake.asked' });
  await waitFor(() => d.looks() > before);
  await settled();
  assert.deepEqual(asks(d, id), []);
});

test('notes over their size are asked to be folded again only once they grew, and a kept decision that went is told once', async () => {
  const d = await desk();
  const { id } = await d.working('project');
  const long = `${RULE} [by person]\n\n${'x'.repeat(8193)}`;
  await d.notes(long);
  await ends(d, id, { wrapUp: DONE, tools: [noted] });
  assert.match(asks(d, id)[0] ?? '', /tidy the project notes[\s\S]*\nFold \.faber\/decisions\.md \(8\.\d KB, target 8 KB\): merge duplicates/);
  assert.deepEqual(d.s.conversations.get(id)?.messages[1]?.foldKept, [keptOf(RULE)]);
  await d.notes(long.replace('local', 'remote'));
  await ends(d, id, { wrapUp: DONE, tools: [noted] });
  assert.equal(asks(d, id).length, 1, 'one fold for a request, even when the notes are still long');
  assert.equal(d.lastOf(id).foldLost, true);
  const texts = (): string[] => d.commands.flatMap(({ command }) => (command.kind === 'send' ? [command.turn.text] : []));
  await d.s.turns.sendByItself(id, 'Next task', { why: 'wake.asked' });
  await settled();
  assert.match(texts().at(-1) ?? '', /Next task\nNotice: A decision kept by the person is missing/);
  await ends(d, id, { wrapUp: DONE, tools: [noted] }, false);
  await d.s.turns.sendByItself(id, 'Another', { why: 'wake.asked' });
  await settled();
  assert.doesNotMatch(texts().at(-1) ?? '', /Notice:/);

  const same = await d.working('project');
  await ends(d, same.id, { wrapUp: DONE, tools: [noted] });
  assert.deepEqual(asks(d, same.id), [], 'a line that changed gives nothing more to merge');
  await d.notes(long + 'y'.repeat(2048));
  const other = await d.working('project');
  await ends(d, other.id, { wrapUp: DONE, tools: [noted] });
  assert.equal(asks(d, other.id).length, 1, 'the notes grew');
  // Its fold is checked now: a look left on its way would count as the next conversation's.
  await ends(d, other.id, { wrapUp: DONE, tools: [noted] });
  const third = await d.working('project');
  await ends(d, third.id, { wrapUp: DONE, tools: [noted] });
  assert.deepEqual(asks(d, third.id), [], 'this size was asked about');
  await d.notes('Short.');
  await ends(d, (await d.working('project')).id, { wrapUp: DONE, tools: [noted] });
  await d.notes(long);
  const fourth = await d.working('project');
  await ends(d, fourth.id, { wrapUp: DONE, tools: [noted] });
  assert.equal(asks(d, fourth.id).length, 1, 'folded since, it counts from its new size');
});

test('only the conversation that wrote to a note is asked to fold it', async () => {
  const d = await desk();
  await d.notes(`${RULE}\n\n${'x'.repeat(8193)}`);
  const shell = (command: string): ToolUse => ({ id: 's', name: 'Bash', input: { command }, ok: true });
  for (const [tools, asked] of [[[], 0], [[shell('cat .faber/decisions.md')], 0], [[{ ...noted, ok: false }], 0], [[shell("cat >> .faber/decisions.md <<'E'\nx\nE")], 1]] as const) {
    const { id } = await d.working('project');
    await ends(d, id, { wrapUp: DONE, tools: [...tools] });
    assert.equal(asks(d, id).length, asked, JSON.stringify(tools));
  }
});

test('a fold that kept every decision says nothing', async () => {
  const d = await desk();
  const { id } = await d.working('project');
  await d.notes(`${RULE} [by person]\n\n${'x'.repeat(8193)}`);
  await ends(d, id, { wrapUp: DONE, tools: [noted] });
  await d.notes(`${RULE} [by person]\n`);
  await ends(d, id, { wrapUp: DONE, tools: [noted] });
  assert.equal(d.s.conversations.get(id)?.messages.some((m) => m.foldKept || m.foldLost), false);
});

test('the short correction is only for a message the person still sees', () => {
  const said = (messages: Partial<Message>[]): Conversation => ({ messages: messages.map((m, i) => ({ id: `${i}`, role: 'assistant', text: 'x', at: 1, ...m })) }) as Conversation;
  const refused = { conclusionError: 'no' };
  assert.notEqual(correct(said([{ role: 'user' }, refused])), null);
  assert.match(correct(said([{ role: 'user' }, {}])) ?? '', /do not write it again\. If something asked is left/, 'it only lacks the block');
  assert.equal(correct(said([{ role: 'user' }, {}, { role: 'user', wake: { why: 'wake.peer' } }, { text: '' }])), null, 'the last answer said nothing');
  assert.equal(correct(said([{ role: 'user' }, refused, { role: 'user', wake: { why: 'wake.conclusion' } }, refused])), null);
  assert.equal(correct(said([{ role: 'user' }, { ...refused, text: 'before the step', tools: [{ ...wrote, at: 15 }] }])), null, 'nothing was said after its last step');
});

const edits = (...files: string[]): ToolUse[] => files.map((file_path, n) => ({ id: `e${n}`, name: 'Write', input: { file_path }, ok: true }) as ToolUse);

test('a note about a file the work changed is looked at again, once, unless the work already wrote to it', async () => {
  const d = await desk();
  mkdirSync(join(d.project, '.faber/notes'), { recursive: true });
  writeFileSync(join(d.project, '.faber/notes/boss.md'), '- Life is set in `src/boss.ts`.\n');
  const quiet = await d.working('project');
  await ends(d, quiet.id, { wrapUp: DONE, tools: edits('src/other.ts') });
  assert.deepEqual(asks(d, quiet.id), [], 'another file says nothing about it');
  const told = await d.working('project');
  await ends(d, told.id, { wrapUp: DONE, tools: edits(join(d.project, 'src/boss.ts'), '.faber/notes/boss.md') });
  assert.deepEqual(asks(d, told.id), []);
  const { id } = await d.working('project');
  await ends(d, id, { wrapUp: DONE, tools: edits(join(d.project, 'src/boss.ts')) });
  assert.match(asks(d, id)[0] ?? '', /tidy the project notes[^]*\nThis work changed files these notes are about: \.faber\/notes\/boss\.md \(src\/boss\.ts\)\./);
  const again = async (...files: string[]): Promise<void> => {
    if (d.s.turns.current(id)) await ends(d, id, { wrapUp: DONE, tools: [] }, false);
    d.s.conversations.append(id, [{ id: `more-${asks(d, id).length}-${files.length}`, role: 'user', text: 'More', at: 9 } as Message]);
    await d.s.turns.sendByItself(id, 'Go', { why: 'wake.asked' });
    await settled();
    await ends(d, id, { wrapUp: DONE, tools: edits(...files) });
  };
  await again('src/boss.ts');
  assert.equal(asks(d, id).length, 1, 'it was left as it is, so it still held');
  d.s.conversations.message(id, d.lastOf(id).id, (m) => void (m.tools = edits('.faber/notes/boss.md')));
  await again('src/boss.ts', 'src/other.ts');
  assert.equal(asks(d, id).length, 2, 'written since, it can fall behind again');
});

test('what a command changed counts like an edit', async () => {
  const d = await desk();
  mkdirSync(join(d.project, '.faber/notes'), { recursive: true });
  writeFileSync(join(d.project, '.faber/notes/boss.md'), '- Life is set in `src/boss.ts`.\n');
  Object.assign(d.s.changes, { answerChanges: async () => ({ files: [{ path: 'src/boss.ts' }] }) });
  const { id } = await d.working('project');
  await ends(d, id, { wrapUp: DONE, tools: [{ id: 'b', name: 'Bash', input: { command: 'sed -i s/1/2/ src/boss.ts' }, ok: true } as ToolUse] });
  await waitFor(() => asks(d, id).length === 1);
});

test('the first real work of a project leaves its first map; a small one, a piece of another, or one with its own docs does not', async () => {
  const many = { wrapUp: DONE, tools: edits('a.ts', 'b.ts', 'c.ts') };
  const d = await desk();
  const small = await d.working('project');
  await ends(d, small.id, { wrapUp: DONE, tools: edits('a.ts') });
  const piece = await d.working('project');
  d.s.conversations.edit(piece.id, 'turns', (c) => void Object.assign(c, { startedBy: small.id }));
  await ends(d, piece.id, many);
  assert.deepEqual([asks(d, small.id), asks(d, piece.id)], [[], []]);
  const { id } = await d.working('project');
  await ends(d, id, many);
  assert.match(asks(d, id)[0] ?? '', /This project has no notes/);
  const next = await d.working('project');
  await ends(d, next.id, many);
  assert.deepEqual(asks(d, next.id), [], 'a project is asked once');
  const documented = await desk();
  mkdirSync(join(documented.project, 'docs'));
  writeFileSync(join(documented.project, 'docs/README.md'), '# Docs\n');
  const own = await documented.working('project');
  await ends(documented, own.id, many);
  assert.deepEqual(asks(documented, own.id), []);
  const off = await desk(['conclude']);
  const switched = await off.working('project');
  await ends(off, switched.id, many);
  assert.deepEqual(asks(off, switched.id), []);
});
