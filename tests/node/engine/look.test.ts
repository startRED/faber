// Look around: where the text a reply removed still is, what the offer becomes, and the count of offers made and used.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { byteLength } from '../../../src/lib/text.ts';
import { buildChecks } from '../../../src/engine/checks.ts';
import { AFTER_TURN } from '../../../src/core/look.ts';
import { inputHash } from '../../../src/core/model.ts';
import { parseJson } from '../../../src/shared/codec/codec.ts';
import type { Message, ToolUse } from '../../../src/shared/model.ts';
import { TRANSCRIPTS_DIR } from '../../../src/store/archive.ts';
import { counts, isRequest, REQUESTS } from '../../../src/store/look_log.ts';
import { transcriptStore } from '../../../src/store/transcript.ts';
import { temporaryFolder } from '../temp.ts';
import { openDesk, until } from './support/desk.ts';

const BAD = 'let d = parse(s).unwrap();';
const GOOD = 'let d = parse(s)?;';
const root = temporaryFolder('look');
// What is found is asked here, not how fast: a busy PC goes past the 300 ms (its own test is tests/node/core/look).
Object.assign(AFTER_TURN, { time: 60_000 });
let folders = 0;
const edit = (path: string, from: string, to: string): ToolUse => ({ id: 'e1', name: 'Edit', input: { file_path: path, old_string: from, new_string: to }, ok: true });
const check = (id: string, ok: boolean): ToolUse => ({ id, name: 'Bash', input: { command: 'cargo test' }, ok });
const FIX = [check('t1', false), edit('src/a.rs', BAD, GOOD), check('t2', true)];
const SPELLING = [edit('intro.md', 'The colour of the sky', 'The color of the sky')];

const open = async () => {
  const d = await openDesk({ folder: join(root, String((folders += 1))), replaced: { checks: buildChecks(() => null) } });
  d.around.automatic.add('offers');
  const log = join(d.dataDir, 'look.jsonl');
  return {
    ...d, log,
    put(path: string, text: string): void {
      mkdirSync(dirname(join(d.project, path)), { recursive: true });
      writeFileSync(join(d.project, path), text);
    },
    /** A reply that ran these tools and ended. */
    async ends(tools: ToolUse[], text = 'Do it.', id?: string): Promise<{ id: string; now(): Message }> {
      let turn;
      if (id === undefined) ({ id, turn } = await d.working('project'));
      else {
        await d.s.turns.sendByItself(id, text, { why: 'wake.asked' });
        turn = d.s.turns.current(id) ?? assert.fail('no turn');
      }
      const { reply } = turn;
      d.s.conversations.message(id, reply, (m) => void (m.tools = structuredClone(tools)));
      d.done(id);
      return { id, now: () => d.s.conversations.get(turn.conversation)?.messages.find((m) => m.id === reply) as Message };
    },
    events: (): unknown[] =>
      // What follows the last line's end is still being written.
      (existsSync(log) ? readFileSync(log, 'utf8').split('\n').slice(0, -1) : []).map((line) => {
        const { at, ...rest } = JSON.parse(line) as { at: number };
        assert.ok(at > 0);
        return rest;
      }),
  };
};
const quiet = (): Promise<void> => new Promise((done) => setTimeout(done, 80));

test('a fix is offered, the offer names where the same line still is, and it is counted once, then its use', async () => {
  const d = await open();
  d.put('src/a.rs', `fn a() {\n    ${GOOD}\n}\n`);
  d.put('src/b.rs', `fn b() {\n    ${BAD}\n}\n`);
  const { id, now } = await d.ends(FIX);
  await until(() => now().look?.places);
  assert.deepEqual(now().look, { reason: 'look.fixed', places: ['src/b.rs:2'] });
  await until(() => d.events().length === 1);
  await d.s.turns.sendByItself(id, `${REQUESTS[0]} you just fixed in the other places it could be.`, { why: 'wake.asked' });
  await until(() => d.events().length === 2);
  assert.deepEqual(d.events(), ['offered', 'used'].map((event) => ({ event, sign: 'look.fixed', area: 'project' })));
  assert.deepEqual(await counts(d.dataDir), [{ sign: 'look.fixed', area: 'project', offered: 1, used: 1 }]);
});

test('text a change removed that is still elsewhere is an offer of its own; one that is nowhere, or offers off, is none', async () => {
  const d = await open();
  d.put('intro.md', 'The color of the sky\n');
  d.put('notes/later.md', '# Later\n\nThe colour of the sky changes at dusk.\n');
  const { id, now } = await d.ends(SPELLING);
  await until(() => now().look);
  assert.deepEqual(now().look, { reason: 'look.sameText', places: ['notes/later.md:3'] });
  await until(() => d.events().length === 1);
  assert.deepEqual(d.events(), [{ event: 'offered', sign: 'look.sameText', area: 'project' }]);
  const nowhere = await d.ends([edit('intro.md', 'A title nobody else wrote', 'A better title')], 'And the title.', id);
  await quiet();
  assert.equal(nowhere.now().look, undefined);
  d.around.automatic.delete('offers');
  const off = await d.ends(SPELLING, 'Again.', id);
  await quiet();
  assert.equal(off.now().look, undefined);
  assert.equal(d.events().length, 1);
});

test('look verifies 2.0 decimal spelling', async () => {
  const d = await open();
  d.put('notes/later.md', 'The colour of the sky\n');
  const { id, turn } = await d.working('project');
  const pages = transcriptStore(join(d.dataDir, TRANSCRIPTS_DIR));
  const tool = SPELLING[0]!;
  const text = JSON.stringify(tool.input).replace('{', '{"n":1.0,');
  const detail = { pages: await pages.appendDetail(id, tool.id, text), bytes: byteLength(text), hash: inputHash(parseJson(text)) };
  d.s.conversations.message(id, turn.reply, (m) => void (m.tools = [{ ...tool, input: {}, detail }]));
  d.done(id);
  await until(() => d.s.conversations.get(id)?.messages.find((m) => m.id === turn.reply)?.look);
});

test('a change whose input was moved to its pages is read whole, and one that is not what it was offers nothing', async () => {
  const d = await open();
  d.put('notes/later.md', 'The colour of the sky\n');
  const pages = transcriptStore(join(d.dataDir, TRANSCRIPTS_DIR));
  const [whole] = SPELLING as [ToolUse];
  const text = JSON.stringify(whole.input);
  for (const [hash, found] of [[inputHash(whole.input), true], ['0'.repeat(64), false]] as const) {
    const { id, turn } = await d.working('project');
    const detail = { pages: await pages.appendDetail(id, whole.id, text), bytes: byteLength(text), hash };
    d.s.conversations.message(id, turn.reply, (m) => void (m.tools = [{ ...whole, input: { file_path: 'intro.md' }, detail }]));
    d.done(id);
    const look = () => d.s.conversations.get(id)?.messages.find((m) => m.id === turn.reply)?.look;
    if (found) await until(look);
    else await quiet();
    assert.equal(look()?.reason, found ? 'look.sameText' : undefined);
  }
});

test('nothing is written without a sign', async () => {
  const d = await open();
  const { id } = await d.ends([]);
  await d.s.turns.sendByItself(id, `${REQUESTS[0]}.`, { why: 'wake.asked' });
  await quiet();
  assert.ok(!existsSync(d.log));
});

test('the request is recognised in every language of the screen', async () => {
  for (const [n, name] of ['en', 'pt-BR', 'es', 'fr', 'de'].entries()) {
    const text = readFileSync(join(import.meta.dirname, `../../../ui/locales/${name}.ts`), 'utf8');
    const ask = /'look\.ask': '(.+)'/.exec(text)?.[1] ?? assert.fail(name);
    assert.ok(ask.startsWith(REQUESTS[n] ?? '-') && isRequest(ask), name);
  }
});
