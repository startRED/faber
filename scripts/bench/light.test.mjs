// The parts of the light benchmark, the router evaluation and the probes that no run has to start to be right.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { aSide, claudeResult, codexResult, entry, judgePrompt, parseRequest, parseVerdict, solved, tables } from './light-report.mjs';
import { options, requestsIn } from './light.mjs';
import { row, score } from './route-eval.mjs';
import { covered, opened, outcome, PARTS, TASKS, verdict as skillVerdict, whole } from './skill-eval.mjs';
import { checksOf, options as probeOptions, startsOf, verdict } from './selfdev.mjs';

test('every request of the benchmark is read, in the order of its number, and a wrong one is refused', () => {
  const all = requestsIn(join(import.meta.dirname, '../../bench/requests'));
  assert.ok(all.length >= 11 && all.every((r) => r.prompt && r.title));
  assert.deepEqual(all.slice(0, 2).map((r) => r.id), ['organize-folder', 'plan-an-app']);
  assert.throws(() => requestsIn(join(import.meta.dirname, '../../bench/requests'), ['nobody']), /nobody/);
  assert.deepEqual(parseRequest('---\r\nid: x\r\nkind: chat\r\nproof: none\r\nthen: more\r\n---\r\nDo it.\r\n'), { title: 'x', prompt: 'Do it.', later: ['more'], id: 'x', kind: 'chat' });
  for (const text of ['Do it.', '---\nid: x\nkind: chat\ncolour: red\n---\nDo it.', '---\nid: ../x\nkind: chat\n---\nDo it.', '---\nid: x\nkind: other\n---\nDo it.']) assert.throws(() => parseRequest(text));
});

test('a limit nobody meant starts no run', () => {
  for (const argv of [['--cap-usd', '0'], ['--per-run-usd', 'x'], ['--plain', 'gemini'], ['--vendors', 'claude,other'], ['--nothing']]) assert.throws(() => options(argv), argv.join(' '));
  for (const argv of [[], ['start', 'task'], ['toString'], ['start', '--per-run-usd', '-1'], ['task', '--vendor', 'gemini']]) assert.throws(() => probeOptions(argv), argv.join(' '));
});

test('the judge reads no name that tells the side, sees where a file was cut, and A alternates', () => {
  assert.notEqual(aSide('r1', 0), aSide('r1', 1));
  const side = { reply: 'Faber did it', files: [['faber.txt', 'x'.repeat(50_000)], ['image.png', null]], proof: { pass: false, checks: [{ ok: false, name: 'total', detail: 'at file:///F:/run/fix/plain/x.mjs and F:\\\\run\\\\fix\\\\plain' }] }, folder: 'F:\\run\\fix\\plain' };
  const said = judgePrompt({ prompt: 'One.', later: ['Two.'] }, side, { ...side, proof: undefined });
  assert.ok(!/faber|plain/i.test(said), said.match(/.{0,30}(faber|plain).{0,30}/i)?.[0]);
  assert.ok(said.includes('Two.') && said.includes('[cut]') && said.includes('- image.png') && entry(side).includes('Automatic check: FAILED'));
});

test('the verdict is the last one said, and words that are none give none', () => {
  assert.deepEqual(parseVerdict('{"winner":"A"} no: {"winner":"b","a":3,"b":8,"reason":"r"} {x}'), { winner: 'B', a: 3, b: 8, reason: 'r' });
  for (const text of ['', 'A wins', '{"winner":"C"}', '{"a":1}']) assert.equal(parseVerdict(text), null);
});

test('a count or a price the CLI did not tell stays unknown', () => {
  const told = claudeResult(JSON.stringify({ type: 'result', subtype: 'success', result: 'ok', session_id: 's', total_cost_usd: 0.5, usage: { input_tokens: 1, output_tokens: 2, cache_read_input_tokens: 3, cache_creation_input_tokens: 0 } }));
  assert.deepEqual([told.ok, told.partial, told.usd, told.usage], [true, false, 0.5, { input: 1, output: 2, cacheRead: 3, cacheWrite: 0 }]);
  const less = claudeResult(JSON.stringify({ type: 'result', subtype: 'error_max_budget_usd', usage: {} }));
  assert.deepEqual([less.ok, less.partial, less.usd, less.error], [false, true, null, 'error_max_budget_usd']);

  const codex = (usage) => codexResult([{ type: 'item.completed', item: { type: 'agent_message', text: 'ok' } }, { type: 'turn.completed', usage }].map((e) => JSON.stringify(e)).join('\n'), 'gpt-6.1-sol');
  const full = codex({ input_tokens: 1000, cached_input_tokens: 600, cache_write_input_tokens: 0, output_tokens: 10 });
  assert.deepEqual([full.ok, full.partial, full.usage.input, full.usd > 0], [true, false, 400, true]);
  assert.deepEqual([codex({ input_tokens: 1000 }).partial, codex({ input_tokens: 1000 }).usd], [true, null]);
  assert.equal(codexResult('{"type":"turn.failed","error":{"message":"no"}}', 'gpt-6.1-sol').ok, false);
});

test('a request is solved by a passed proof inside the time, and an unknown price makes the sum unknown', () => {
  const run = (pass, usd, timedOut = false) => ({ secs: 1, usage: { input: 1, output: 1, cacheRead: 9, cacheWrite: 1 }, usd, timedOut, proof: { pass, checks: [{ ok: pass }] } });
  const rows = [{ id: 'a', kind: 'project', faber: run(true, 1), plain: run(true, 1) }, { id: 'b', kind: 'project', faber: run(false, 2), plain: run(true, null, true) }];
  assert.deepEqual(solved(rows, 'faber'), { runs: 2, proved: 2, solved: 1, timedOut: 0, usd: 3, usdPerSolved: 3, fresh: 6 });
  assert.deepEqual([solved(rows, 'plain').solved, solved(rows, 'plain').usdPerSolved], [1, null]);
  assert.match(tables([...rows, { id: 'c', kind: 'chat', skipped: 'the cap' }]), /Not run: c \(the cap\)/);
});

test('a router is scored field by field, and no verdict counts as wrong in all of them', () => {
  const labels = ['code', 2, true, false];
  const found = score([{ request: 'one', labels, said: null, secs: 3 }, { request: 'two', labels, said: 'not a verdict', secs: 1 }]);
  assert.deepEqual([found.asked, found.valid, found.misses.length, found.slowest], [2, 0, 2, 3]);
  assert.match(row('m', 'low', found), /^\| m \| low \| 0% \| 0% \|/);
  const said = (difficulty) => JSON.stringify({ kind: 'code', difficulty, check: 'blind', scope: 'open', confidence: 1 });
  const hard = ['code', 'hard', 'blind', 'open'];
  const two = score([{ request: 'one', labels: hard, said: said('hard'), secs: 1 }, { request: 'two', labels: hard, said: said('easy'), secs: 1 }]);
  assert.deepEqual([two.same, two.weak], [1, 1], 'what a wrong reading costs is the model it leads to');
});

test('a skill counts as opened by the tool or by its file, and only the catalog ones are judged', () => {
  const names = new Map([['pdf', 'pdf'], ['docx', 'docx'], ['launch', 'marketing-launch'], ['marketing-launch', 'marketing-launch']]);
  const tools = [
    { name: 'Skill', input: { skill: 'faber:launch' }, ok: true },
    { name: 'Skill', input: { skill: 'superpowers:brainstorming' }, ok: true },
    { name: 'commandExecution', input: { command: 'Get-Content "C:\\d\\tools\\kits\\k1\\skills\\pdf\\SKILL.md"; cat C:/d/guide-plugin/skills/fix-a-bug/SKILL.md' }, ok: true },
    { name: 'Read', input: { file_path: 'notes.md' }, ok: true },
    { name: 'Read', input: { file_path: 'C:/d/tools/plugin/skills/xlsx/SKILL.md' }, ok: false },
  ];
  assert.deepEqual(opened(tools, names), ['marketing-launch', 'own:superpowers:brainstorming', 'pdf', 'own:faber-guide:fix-a-bug']);
  const task = { any: ['pdf'], fine: ['docx'] };
  assert.deepEqual([['own:x', 'pdf'], ['docx'], ['xlsx', 'docx'], []].map((ids) => skillVerdict(task, ids)), ['right', 'missed', 'wrong', 'missed']);
  assert.deepEqual([['pdf'], ['own:x'], ['docx']].map((ids) => skillVerdict({ fine: ['docx'] }, ids)), ['waste', 'right', 'right']);
  const replies = [undefined, { error: 'error.x' }, { tools: [{ name: 'AskUserQuestion' }] }, { status: 'streaming', tools: [] }, { status: 'streaming', tools: [{ name: 'Read' }] }, { status: 'done' }];
  assert.deepEqual(replies.map((reply) => outcome(task, [], reply)), ['failed', 'failed', 'asked', 'cut', 'missed', 'missed']);
  assert.equal(outcome(task, ['pdf'], { needsYou: true }), 'right');
  const two = whole({ messages: [{ role: 'user' }, { role: 'assistant', acts: ['route'], tools: [tools[0]] }, { role: 'user' }, { role: 'assistant', status: 'streaming', tools: [tools[3]] }] });
  assert.deepEqual([two.status, two.acts, opened(two.tools, names)], ['streaming', ['route'], ['marketing-launch']], 'a second turn hides nothing of the first');
  assert.equal(whole({ messages: [{ role: 'user' }] }), undefined);
  assert.equal(new Set(TASKS.map(({ id }) => id)).size, TASKS.length);
});

test('a request with several parts counts each part once, and Faber\'s own skills apart', () => {
  const task = { groups: [['taste', 'impeccable'], ['copywriting']], fine: ['ponytail'], guides: ['frontend-craft', 'frontend-proof'] };
  assert.deepEqual(covered(task, ['taste', 'impeccable', 'ponytail', 'pdf', 'own:faber-guide:frontend-craft', 'own:mine']), { parts: 1, of: 2, twice: 1, waste: ['pdf'], guides: 1, guidesOf: 2 });
  assert.equal(covered(task, ['impeccable', 'copywriting']).parts, 2);
  const known = new Set(JSON.parse(readFileSync(new URL('../../src/projects/tools/tools.json', import.meta.url), 'utf8')).skills.filter(({ tier }) => tier !== 'retired').map(({ id }) => id));
  for (const { id, groups, fine } of PARTS) for (const skill of [...groups.flat(), ...fine]) assert.ok(known.has(skill), `${id}: ${skill}`);
});

test('a probe believes the steps, not the words', () => {
  const [edit, passed, failed] = [{ name: 'Edit' }, { name: 'mcp__faber__verify', ok: true }, { name: 'verify', ok: false }];
  assert.deepEqual(checksOf([edit, passed]).map(([, ok]) => ok), [true, true]);
  assert.deepEqual(checksOf([passed, edit]).map(([, ok]) => ok), [true, false], 'an edit after the last check is not checked');
  assert.deepEqual(checksOf([edit, passed, failed]).map(([, ok]) => ok), [true, false]);
  assert.deepEqual(checksOf([edit]).map(([, ok]) => ok), [false, false]);
  assert.equal(startsOf([{ name: 'Bash', input: { action: 'start' } }]), 0);
  assert.deepEqual([[true, { starts: 2, plan: 0 }], [true, { starts: 1, plan: 3 }], [true, { starts: 1, plan: 0 }], [false, { starts: 1, plan: 0, end: 'done' }], [false, { starts: 0, plan: 9, end: 'done' }], [false, { starts: 0, plan: 0, end: 'cut' }]].map((args) => verdict(...args)),
    ['split', 'planned only', 'did it alone', 'split a small one', 'direct', 'unfinished']);
});
