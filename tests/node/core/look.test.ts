import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import * as l from '../../../src/core/look.ts';
import type { Message, ToolUse } from '../../../src/shared/model.ts';

const tool = (name: string, input: unknown, ok = true, over: Partial<ToolUse> = {}): ToolUse => ({ id: 't', name, input, ok, ...over });
const bash = (command: string, ok: boolean, over: Partial<ToolUse> = {}) => tool('Bash', { command }, ok, over);
const edit = (path: string, before = 'a', next = 'b', ok = true) => tool('Edit', { file_path: path, old_string: before, new_string: next }, ok);
const turn = (tools: ToolUse[], over: Partial<Message> = {}): Message => ({ id: 'm', role: 'assistant', text: 'done', at: 0, status: 'done', tools, ...over });
const offered = (tools: ToolUse[], over: Partial<Message> = {}) => l.of(turn(tools, over))?.reason ?? null;

test('a turn that went from red to green offers to look around', () => {
  const fixed = [bash('npm test', false), edit('src/a.js'), bash('npm test', true)];
  assert.equal(offered(fixed), 'look.fixed');
  assert.equal(offered(fixed, { status: 'stopped' }), null);
  assert.equal(offered(fixed, { wrapUp: { recap: 'r', ask: 'which?' } }), null);
  assert.equal(offered([...fixed, edit('src/b.js')]), null, 'code changed after the pass');
  assert.equal(offered([...fixed, edit('README.md')]), 'look.fixed');
  assert.equal(offered([...fixed, edit('src/b.js', 'a', 'b', false)]), 'look.fixed');
  assert.equal(offered([bash('npm test', false), bash('npm test', true)]), null, 'nothing changed between');
  assert.equal(offered([edit('src/a.js'), bash('npm test', true)]), null);
  assert.equal(offered([bash('cargo test', false), edit('a.rs'), bash('cargo test --lib', true)]), null, 'a narrower rerun stays red');
  assert.equal(offered([...fixed, bash('npm run lint', false)]), null);
  assert.equal(offered([...fixed, bash('npm test', false, { declined: true })]), 'look.fixed');
});

test('removed lines are those the reply neither kept nor wrote elsewhere', () => {
  const m = turn([
    edit('a.js', '  const total = price * qty;\n  keep this line here\n}', '  keep this line here\n  return 0;'),
    tool('MultiEdit', { edits: [{ old_string: 'short\n// ------------\nmoved_function_call();', new_string: '' }] }),
    tool('Write', { content: 'moved_function_call();' }),
    tool('fileChange', [{ path: 'b.js', diff: '--- a\n+++ b\n-removed_by_codex_line\n+new_codex_line_here' }]),
    edit('c.js', 'declined_edit_removed_this', '', false),
  ]);
  assert.deepEqual(l.removed(m), ['const total = price * qty;', 'removed_by_codex_line']);
  const many = Array.from({ length: 11 }, (_, i) => `removed line number ${i}`).join('\n');
  assert.deepEqual(l.removed(turn([edit('a.js', many, '')])), [], 'a rewrite is not a fix');
});

const base = join(import.meta.dirname, '../../../node_modules/.cache/faber-tests');
const made: string[] = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

test('the removed text is found by path and line, common lines dropped, bounds kept', async () => {
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(join(base, 'look-'));
  made.push(dir);
  const files: [string, string | Buffer][] = [
    ['b.js', `x\n${'\n'.repeat(8)}needle_one here\n`], ['a/c.js', 'needle_one\ncommon_line\n'.repeat(1)], ['node_modules/x.js', 'needle_one'],
    ['.hidden/x.js', 'needle_one'], ['bin.js', 'needle_one\0'], ['bad.js', Buffer.from([0xff, 0x6e])], ['big.js', `needle_one${' '.repeat(101)}`],
    ['many.js', 'common_line\n'.repeat(9)],
  ];
  for (const [path, text] of files) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  const limits = { ...l.AFTER_TURN, fileBytes: 110, time: 60_000 };
  assert.deepEqual(await l.search(dir, ['needle_one', 'common_line'], limits), ['a/c.js:1', 'b.js:10']);
  assert.deepEqual(await l.search(dir, [], limits), []);
  assert.deepEqual(await l.search(dir, ['needle_one'], { ...limits, files: 0 }), []);
  assert.deepEqual(await l.search(dir, ['needle_one'], { ...limits, time: 0 }), []);
});

test('the offer names the places, or offers the same text alone', () => {
  assert.deepEqual(l.withPlaces(turn([], { look: { reason: 'look.fixed' } }), ['a:1']), { reason: 'look.fixed', places: ['a:1'] });
  assert.deepEqual(l.withPlaces(turn([]), ['a:1']), { reason: 'look.sameText', places: ['a:1'] });
  assert.equal(l.withPlaces(turn([]), []), null);
  assert.equal(l.withPlaces(turn([], { nudge: { reason: 'r', vendor: 'claude', model: 'm', effort: 'low' } }), ['a:1']), null);
});
