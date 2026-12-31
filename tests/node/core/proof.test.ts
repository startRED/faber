import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { needsConclusion } from '../../../src/core/conversation_state.ts';
import { deletedByCommand } from '../../../src/core/guard.ts';
import { RAN, TOOL } from '../../../src/core/nudge.ts';
import * as p from '../../../src/core/proof.ts';
import type { ConclusionSummary, Conversation, Message, PlanStep, ToolUse } from '../../../src/shared/model.ts';

const windows = process.platform === 'win32';
const tool = (name: string, input: unknown, ok = true, over: Partial<ToolUse> = {}): ToolUse => ({ id: 't', name, input, ok, ...over });
const edit = (path: string, over: Partial<ToolUse> = {}) => tool('Edit', { file_path: path, old_string: 'a', new_string: 'b' }, true, over);
const bash = (command: string, ok = true, over: Partial<ToolUse> = {}) => tool('Bash', { command }, ok, over);
const powershell = (script: string, ok = true, over: Partial<ToolUse> = {}) =>
  tool('commandExecution', `"C:\\\\Program Files\\\\PowerShell\\\\7\\\\pwsh.exe" -NoProfile -Command '${script}'`, ok, over);
const verifyTool = (output: string, over: Partial<ToolUse> = {}) => tool(TOOL, {}, true, { output, ...over });
const message = (id: string, role: Message['role'], at: number, over: Partial<Message> = {}): Message => ({ id, role, text: '', at, ...over });
const conversation = (tools: ToolUse[]): Conversation => ({
  id: 'c', title: '', area: 'project', createdAt: 0, updatedAt: 0, sessions: {},
  messages: [message('u', 'user', 1, { text: 'Add a blue Save button and keep the phone layout' }), message('r', 'assistant', 2, { tools })],
});
const summary = (requirements: [string, string][], over: Partial<ConclusionSummary> = {}): ConclusionSummary => ({
  did: 'Added the button.', result: 'It is blue.', verified: 'Tests.',
  requirements: requirements.map(([asked, proof]) => ({ asked, proof })), ...over,
});
const assess = (tools: ToolUse[], requirements: [string, string][], root = '/w') => {
  const found = p.assess(conversation(tools), summary(requirements), root);
  assert.ok(found);
  return found;
};
const confirmed = (tools: ToolUse[], requirements: [string, string][]) => assess(tools, requirements).requirements;
const planned = (tools: ToolUse[], steps: PlanStep[]): Conversation => ({ ...conversation(tools), plan: { at: 2, steps } });

test('each requirement needs a receipt after the last edit', () => {
  const a = assess(
    [bash('npm test'), edit('/w/src/Save.tsx'), bash('npm test'), bash('npx playwright screenshot --viewport-size=390,844 page.html')],
    [['blue Save button', 'npm test'], ['keep the phone layout', 'npx playwright screenshot --viewport-size=390,844 page.html'], ['works offline', '']],
  );
  assert.deepEqual(a.requirements, [true, true, false]);
  assert.deepEqual([a.proof.confirmed, a.proof.total], [2, 3]);
  assert.deepEqual(a.proof.missing, ['works offline']);
  assert.deepEqual(a.problems, ['"works offline" names no proof']);
  assert.deepEqual(Object.keys(a.proof).sort(), ['confirmed', 'missing', 'total'], 'what is false or empty is left out');
});

test('a receipt before the last edit or a failed check proves nothing', () => {
  const stale = assess([bash('npm test'), edit('/w/src/Save.tsx')], [['blue Save button', 'npm test passed']]);
  assert.deepEqual(stale.requirements, [false]);
  assert.equal(stale.proof.unchecked, true);
  const failed = assess([edit('/w/src/Save.tsx'), bash('npm test', false)], []);
  assert.equal(failed.proof.failed, true);
  assert.deepEqual(failed.problems, [
    'a check after your last edit failed and has not passed since: npm test',
    'requirements is empty: list each thing the person asked, with the command, verify or look that proves it',
    'nothing ran after your last edit: no check, command or look',
    'your last edit was /w/src/Save.tsx',
  ]);
});

test('verify receipts name only covered commands after the last edit', () => {
  const report = 'Faber ran the fast checks of this folder in 0.2 s: 1 passed.\n\npassed: node --test (0.2 s)\nunchanged since it passed: npm run lint\nleft out: cargo test\n\nThe whole output is in .faber/verify/log.';
  const verify = verifyTool(report);
  const reqs: [string, string][] = [['suite', 'node --test'], ['lint', 'npm run lint'], ['native', 'cargo test']];
  const e = edit('/w/src/a.js');
  assert.deepEqual(confirmed([e, verify], reqs), [true, true, false]);
  assert.deepEqual(confirmed([verify, e], reqs), [false, false, false]);
  assert.deepEqual(confirmed([e, { ...verify, ok: false }], reqs), [false, false, false]);
  for (const [check, met] of [['node --test && npm run lint', true], ['node --test --watch', false], ['node --test && cargo test', false]] as const) {
    const c = planned([e, verify], [{ id: 's', text: 'step', state: 'done', check }]);
    assert.equal(p.assess(c, summary(reqs), '/w')?.problems.some((x) => x.startsWith('plan step')), !met, check);
  }
});

test('a clipped verify preview cannot invent or drop structured commands', () => {
  const prefix = `${RAN}fast checks: 2 passed.\n`;
  const last = '\nunchanged since it passed: node --test';
  const verify = verifyTool(`${prefix}${'x'.repeat(4000 - prefix.length - last.length)}${last}`);
  assert.deepEqual(confirmed([edit('/w/a.js'), verify], [['full', 'node --test']]), [false]);
  const structured = { ...verify, verify_checks: { passed: ['node --test integration.mjs', 'npm run lint'], failed: [] } };
  assert.deepEqual(
    confirmed([edit('/w/a.js'), structured], [['full', 'node --test'], ['specific', 'node --test integration.mjs'], ['lint', 'npm run lint']]),
    [false, true, true],
  );
});

test('skipped checks do not revive stale verify receipts', () => {
  const verify = (rows: string) => verifyTool(`Faber ran the fast checks of this folder in 1.0 s:\n\n${rows}`);
  const suite = verify('passed: node --test (0.2 s)');
  const calls = [edit('/w/a.js'), suite, bash('node --test', false), verify('passed: npm run lint (0.1 s)\nleft out: node --test')];
  const reqs: [string, string][] = [['suite', 'node --test'], ['lint', 'npm run lint']];
  const a = assess(calls, reqs);
  assert.equal(a.proof.failed, true);
  assert.deepEqual(a.requirements, [false, true]);
  const b = assess([...calls, suite], reqs);
  assert.equal(b.proof.failed, undefined);
  assert.deepEqual(b.requirements, [true, true]);
});

test('fast verify settles only the same failed command', () => {
  const check = 'node --test A.mjs';
  const failed = tool(TOOL, {}, false, { verify_checks: { passed: [], failed: [check] }, output: 'Faber ran the fast checks: 1 failed' });
  const pass = (command: string) => verifyTool(`Faber ran the fast checks: 1 passed\n\npassed: ${command} (0.2 s)`);
  for (const failure of [failed, bash(check, false)]) {
    const calls = [edit('/w/a.js'), pass(check), failure, pass('node --test a.mjs')];
    const a = assess(calls, [['suite A', check]]);
    assert.equal(a.proof.failed, true);
    assert.deepEqual(a.requirements, [false]);
    const b = assess([...calls, pass('node  --test   A.mjs')], [['suite A', check]]);
    assert.equal(b.proof.failed, undefined);
    assert.deepEqual(b.requirements, [true]);
  }
});

test('verify and look are named by kind', () => {
  const a = assess(
    [edit('/w/src/a.rs'), verifyTool(`${RAN}fast checks`), tool('Browser', { url: 'http://localhost' })],
    [['saves', 'verify fast'], ['shows', 'look at the page on a phone']],
  );
  assert.deepEqual(a.requirements, [true, true]);
  assert.deepEqual(a.problems, []);
});

test('a headless browser picture or scripted walk proves a look or a check', () => {
  const chrome = '"/c/Program Files/Google/Chrome/Application/chrome.exe"';
  const shot = bash(`${chrome} --headless --disable-gpu --screenshot=.faber/verify/look/phone.png --window-size=390,844 p.html`);
  const walk = bash(`${chrome} --headless --virtual-time-budget=3000 --dump-dom t.html > .faber/verify/look/out.txt`);
  const s: [string, string][] = [
    ['sidebar collapses', 'phone screenshot with the menu opened'],
    ['theme remembered', 'scripted checks: theme saved, read back from storage'],
    ['layout', 'look'],
    ['sorts', 'check'],
    ['both', 'the scripted checks plus desktop and phone screenshots'],
  ];
  const app = edit('/w/src/app.js');
  assert.deepEqual(confirmed([app, shot, walk], s), [true, true, true, true, true]);
  assert.deepEqual(confirmed([app, shot], s), [true, false, true, false, false]);
  assert.deepEqual(confirmed([shot, walk, app, bash('ls')], s), [false, false, false, false, false]);
  assert.deepEqual(confirmed([app, bash('npm run build')], [['menu', 'phone screenshot with the menu opened']]), [false]);
  const script = 'cd .faber/verify/look && C="/c/chrome.exe"; U="file:///$(cygpath -m $PWD)"\n"$C" --headless --screenshot="$PWD/p.png" --window-size=390,844 "$U/p.html" 2>/dev/null';
  assert.deepEqual(confirmed([app, bash(script)], [['phone', 'phone screenshot']]), [true]);
  for (const fake of [
    "echo 'chrome --headless --dump-dom --screenshot=x.png'", 'true || chrome --headless --screenshot=x.png',
    'printf chrome --headless --screenshot=x.png', "echo '/usr/bin/chrome --headless --screenshot=x.png'",
  ]) {
    assert.deepEqual(confirmed([app, bash(fake)], [['look', 'look']]), [false], fake);
  }
  assert.deepEqual(confirmed([app, bash('npm test')], [['payments', 'npm run check:payments'], ['all', 'npm run check']]), [false, false]);
  assert.deepEqual(
    confirmed([app, bash('npm run build')], [['built and seen', 'npm run build plus screenshots'], ['built', 'npm run build']]),
    [false, true],
  );
  assert.deepEqual(confirmed([app, bash(`${chrome} --headless --screenshot=x.png`)], [['checkout', 'pictures and checks confirm checkout']]), [false]);
  assert.deepEqual(confirmed([app, bash('check-layout.sh')], [['layout', 'check-layout.sh']]), [true]);
});

test('no source edit needs no proof and a done after edits names its requirements', () => {
  assert.equal(p.assess(conversation([edit('/w/README.md')]), summary([]), '/w'), null);
  assert.equal(assess([edit('/w/src/a.rs'), bash('cargo test')], []).problems.length, 1);
  const a = assess([edit('/w/src/a.rs'), bash('cargo test')], [['fix a', 'cargo test']]);
  assert.deepEqual(a.problems, []);
  assert.ok(p.worthShowing(a.proof));
});

test('native powershell receipts name the command executed inside the wrapper', () => {
  const reqs: [string, string][] = [['tests the invoice', 'node --test'], ['keeps the README', 'git diff --exit-code HEAD -- README.md']];
  const e = edit('/w/invoice.mjs');
  const a = assess([e, powershell('node --test'), powershell('git diff --exit-code HEAD -- README.md')], reqs);
  assert.deepEqual(a.requirements, [true, true], a.problems.join());
  assert.deepEqual(confirmed([e, powershell('node --test && git diff --exit-code HEAD -- README.md')], reqs), [true, true]);
  const guarded = 'node --test\nif ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }\ngit diff --exit-code HEAD -- README.md';
  assert.deepEqual(confirmed([e, powershell(guarded)], reqs), [true, true]);
  for (const script of [
    'echo node --test && echo git diff --exit-code HEAD -- README.md',
    'node --test; git diff --exit-code HEAD -- README.md; exit 0',
    'node --test && git diff --exit-code HEAD -- README.md || exit 0',
    'exit 0 && node --test && git diff --exit-code HEAD -- README.md',
    'node --test\nif ($LASTEXITCODE -ne 0) { exit 0 }\ngit diff --exit-code HEAD -- README.md',
    'node --test\ngit diff --exit-code HEAD -- README.md',
    '"node --test" && "git diff --exit-code HEAD -- README.md"',
    'cmd /c echo --% && node --test && git diff --exit-code HEAD -- README.md',
  ]) {
    assert.deepEqual(confirmed([e, powershell(script)], reqs), [false, false], script);
  }
  assert.deepEqual(confirmed([e, powershell('node --test && git diff --exit-code HEAD -- README.md', false)], reqs), [false, false]);
  assert.deepEqual(confirmed([e, powershell('npm test')], [['t', 'check']]), [true]);
  assert.deepEqual(confirmed([e, powershell('npm test; exit 0')], [['t', 'check']]), [false]);
  const bypass = tool('commandExecution', "pwsh.exe -NoLogo -ExecutionPolicy Bypass -c 'npm test; exit 0'");
  assert.deepEqual(confirmed([e, bypass], [['t', 'check']]), [false]);
  assert.equal(p.checkVerdict(powershell('cargo test 2>&1', false)), false);
  assert.deepEqual(confirmed([e, powershell('Test-Path absent.mjs')], [['t', 'Test-Path absent.mjs']]), [false]);
});

test('reply checks keep the latest confirmed result per command', () => {
  const reply = message('r', 'assistant', 1, {
    tools: [
      powershell('cargo test', true, { ended: 40 }), powershell('cargo test', false, { ended: 30 }),
      powershell('npm run lint', false), powershell('cargo fmt --check', false, { declined: true }),
    ],
  });
  assert.deepEqual(p.replyChecks(reply), [['cargo test', true], ['npm run lint', false]]);
});

test('reply checks do not guess which command in a chain failed', () => {
  const chain = 'npm run lint && npm test';
  assert.deepEqual(p.replyChecks(message('r', 'assistant', 1, { tools: [bash(chain, false)] })), [[chain, false]]);
  assert.deepEqual(p.replyChecks(message('r', 'assistant', 1, { tools: [bash(chain, false), bash(chain)] })), [
    ['npm run lint', true], ['npm test', true],
  ]);
});

test('a native powershell copy invalidates earlier proof', () => {
  const reqs: [string, string][] = [['tests the invoice', 'node --test']];
  for (const [script, expected] of [
    ['cp b.mjs invoice.mjs', false],
    ['Copy-Item -Force C:/tmp/b.mjs invoice.mjs', false],
    ['Copy-Item -Destination invoice.mjs -Path C:/tmp/b.mjs', false],
    ['Set-Content -Value "new content" -LiteralPath invoice.mjs', false],
    ["Set-Content -Value 'new content' invoice.mjs", false],
    ['(Get-Content source.mjs) -replace "x", "y" | Set-Content -Encoding utf8 invoice.mjs', false],
    ['Remove-Item -Force invoice.mjs', false],
    ['New-Item -ItemType File invoice.mjs', false],
    ['node --test && Copy-Item b.mjs invoice.mjs', false],
    ['Copy-Item b.mjs invoice.mjs && node --test', true],
    ['Copy-Item b.mjs invoice.mjs; node --test; exit 0', false],
  ] as const) {
    assert.deepEqual(confirmed([edit('invoice.mjs'), powershell('node --test'), powershell(script)], reqs), [expected], script);
  }
  const direct = (command: string) => tool('PowerShell', { command });
  for (const [script, expected] of [["Set-Content -Path invoice.mjs -Value 'new content'", false], ['Get-Content invoice.mjs', true]] as const) {
    assert.deepEqual(confirmed([edit('invoice.mjs'), direct('node --test'), direct(script)], reqs), [expected], script);
  }
  assert.deepEqual(deletedByCommand(powershell('Remove-Item tests/invoice.test.mjs')), ['tests/invoice.test.mjs']);
});

test('could not reach and unexplained facts are problems', () => {
  const skip = tool('Edit', { file_path: '/w/src/pay.test.ts', old_string: "it('pays'", new_string: "it.skip('pays'" });
  const c = conversation([skip, bash('npm test')]);
  const a = p.assess(c, summary([['pays', 'npm test']], { couldNotReach: 'the payments key' }), '/w');
  assert.deepEqual(a?.proof.missing, ['the payments key']);
  assert.equal(a?.problems.length, 2);
  assert.ok(a?.problems[1]?.startsWith('a test was turned off in src/pay.test.ts'));
  const explained = summary([['pays', 'npm test']], { notDone: 'pay.test.ts is skipped until the sandbox is back' });
  assert.deepEqual(p.assess(c, explained, '/w')?.problems, []);
});

test('local replies still owe a lead, failed checks or a refused conclusion', () => {
  const c = conversation([edit('a.rs')]);
  const reply = c.messages[1]!;
  reply.vendor = 'local';
  reply.status = 'done';
  assert.equal(needsConclusion(c), false);
  assert.equal(needsConclusion({ ...c, startedBy: 'lead' }), true);
  reply.checks = { state: 'failed', passed: 0, failed: [] };
  assert.equal(needsConclusion(c), true);
  reply.checks.state = 'passed';
  reply.conclusionError = 'refused';
  c.messages.push(message('u2', 'user', 3, { joins: true }), message('r2', 'assistant', 4, { vendor: 'local', status: 'done' }));
  assert.equal(needsConclusion(c), true);
});

test('refusals count only this request', () => {
  const c = conversation([]);
  (c.messages[1] as Message).proofAsks = 1;
  c.messages.push(message('w', 'user', 3, { wake: { why: 'wake.conclusion' } }), message('r2', 'assistant', 4));
  assert.equal(p.refusals(c), 1);
  (c.messages.at(-1) as Message).proofAsks = 1;
  assert.equal(p.refusals(c), 2);
  c.messages.push(message('u2', 'user', 5, { text: 'next' }));
  assert.equal(p.refusals(c), 0);
});

test('what the person adds joins the request and an accepted done restarts the count', () => {
  const c = conversation([]);
  c.messages.push(message('u2', 'user', 3, { text: 'also the footer', joins: true }), message('r2', 'assistant', 4));
  assert.equal(p.asked(c), 'Add a blue Save button and keep the phone layout\n\nalso the footer');
  assert.equal(p.request(c).length, 3);
  const first = c.messages[1] as Message;
  const second = c.messages[3] as Message;
  first.proofAsks = 2;
  assert.equal(p.refusals(c), 2);
  assert.equal(needsConclusion(c), false);
  first.wrapUp = { recap: 'ok', done: true };
  second.proofAsks = 1;
  assert.equal(p.refusals(c), 1);
  second.wrapUp = { recap: 'ok', done: true };
  assert.equal(p.refusals(c), 1);
});

test('shell writes count as edits and chained commands are receipts', () => {
  const write = bash('cd "E:/w" && cat > form.js <<\'EOF\'\nfunction render() {}\nEOF');
  assert.ok(assess([write], []).problems.some((x) => x.startsWith('nothing ran')));
  const ran = bash('cd "E:/w" && node test.js; echo exit $?', true, { output: 'all passed\nexit 0' });
  const reqs: [string, string][] = [['blue button', 'node test.js (exit 0) after the edit']];
  assert.deepEqual(confirmed([write, ran], reqs), [true]);
  const { output: _, ...silent } = ran;
  assert.deepEqual(confirmed([write, silent], reqs), [false]);
  assert.deepEqual(p.written(bash('echo hi > notes.txt && sed -i s/a/b/ src/a.rs'), '/w'), ['src/a.rs']);
  assert.deepEqual(p.written(bash('npm test 2>&1 | tee out.log'), '/w'), []);
  assert.deepEqual(p.written(bash("cd /w\ncat > csv.js <<'EOF'\nconst x = a > b.js\nEOF\nnode test.js"), '/w'), ['csv.js']);
  const failedWrite = bash("cat > cart.js <<'EOF'\nx\nEOF\nfalse", false);
  const a = assess([failedWrite, bash('cd /w && npm test > /w/out.txt 2>&1')], [['discount', 'npm test (exit 0) after the edit']]);
  assert.deepEqual(a.requirements, [true], a.problems.join());
  assert.deepEqual(p.written(bash('git show HEAD:csv.js > /tmp/old.js'), '/w'), []);
  assert.deepEqual(p.written(bash('cp /tmp/new.js /w/form.js'), '/w'), ['/w/form.js']);
  assert.deepEqual(confirmed([bash('cp /tmp/new.js form.js && npm test')], [['blue', 'npm test']]), [true]);
});

test('a script written and run in one call keeps its run', () => {
  for (const [call, proof] of [
    ["cat > check.py <<'E'\nprint(1)\nE\npython check.py", 'python check.py'],
    ["cat > migrate.mjs <<'E'\nx\nE\ncat > check.mjs <<'E'\ny\nE\nnode check.mjs && node migrate.mjs a.json", 'node migrate.mjs a.json'],
    ["sed -i 's/a/b/' calc.js; node calc.js", 'node calc.js'],
  ] as const) {
    const a = assess([edit('/w/a.js'), bash(call)], [['it works', proof]]);
    assert.deepEqual(a.requirements, [true], `${call}: ${a.problems.join()}`);
  }
  for (const call of ['node calc.js && cp new.js calc.js', "node calc.js; sed -i 's/a/b/' calc.js; ls", 'cp new.js calc.js; node calc.js | tail']) {
    assert.deepEqual(confirmed([edit('/w/a.js'), bash(call)], [['it works', 'node calc.js']]), [false], call);
  }
});

/** What the gate does with a done: accepts it, runs the named checks itself, or sends the agent back. */
function gate(tools: ToolUse[], proofs: string[]): 'done' | 'back' | string[] {
  const c = conversation(tools);
  const s = summary(proofs.map((proof) => ['it works', proof]));
  const found = p.assess(c, s, 'F:/w');
  if (!found || found.problems.length === 0) return 'done';
  return p.rerun(c, s, 'F:/w', () => true) ?? 'back';
}
/** A shell call from 10 to 100 whose files last changed at 40. */
const shell = (command: string) => bash(command, true, { started: 10, made: 40, ended: 100 });
const pictureOf = (path: string, made: number) => tool('Read', { file_path: path }, true, { made });

test('the dones the benchmark had refused', () => {
  const page = (rest: string) => shell(`cat > calc.js <<'E'\nx\nE\ncat > calc.test.js <<'E'\ny\nE\ncat > index.html <<'E'\nz\nE\n${rest}`);
  const tests = ['node --test'];
  const own = '"$C" --headless --user-data-dir="$W/profile"';
  const cases: [string, ToolUse[], string[], 'done' | 'back' | string[]][] = [
    ['a page pictured by a script kept outside the project', [
      page('sed -i "s/e && n(e))/e \\&\\& n(e))/" index.html\nnode --test 2>&1 | tail -15\nP="F:/wt/proof"; mkdir -p $P\ncat > $P/drive.mjs <<\'E\'\nx\nE\ntimeout 90 node $P/drive.mjs "$(pwd -W)/index.html"; git status --short'),
      pictureOf('F:/wt/proof/wide.png', 60),
      shell('rm -rf F:/wt/proof; ls -d F:/wt/proof; ls'),
    ], ['look', 'node --test'], tests],
    ['the tests in the background beside the pictures', [
      edit('F:/w/index.html'),
      shell('sed -i \'s|font: 3.5rem/1.1 serif;|font-size: 3.5rem;|\' index.html; grep -n \'#total {\' index.html\nP=/f/wt/proof; rm -rf $P/profile\nnode --test 2>&1 | grep -E \'^. (pass|fail)\' & node $P/proof.mjs "$(cygpath -m $P)" & wait'),
      pictureOf('F:\\wt\\proof\\phone.png', 60),
    ], ['look', 'node --test'], tests],
    ['the tests before and after the fix, both filtered', [
      shell('cat > invoice.test.mjs <<\'E\'\nx\nE\necho BEFORE; node --test 2>&1 | grep -E "^(ok|(pass|fail))"\ncat > invoice.mjs <<\'E\'\ny\nE\necho AFTER; node --test 2>&1 | grep -E "^(ok|(pass|fail))"; git status --short'),
    ], ['node --test', 'node --test'], tests],
    ["a script of the agent's own under a pipe", [
      shell("sed -i 's/a/b/' index.html\nbash .faber/verify/look/run.sh | grep -c PASS; git status --short"),
    ], ['bash .faber/verify/look/run.sh'], 'back'],
    ['a file only read back', [
      shell("cat > todo.js <<'E'\nx\nE\nnode --test 2>&1 | tail -5"),
      shell("cat >> README.md <<'E'\ny\nE\nhead -5 README.md\nnode todo.js list; rm tasks.json"),
    ], ['node --test', 'head -5 README.md'], 'back'],
    ['the tests alone, of the same work', [
      shell("cat > todo.js <<'E'\nx\nE\nnode --test 2>&1 | tail -5"),
      shell("cat >> README.md <<'E'\ny\nE\nhead -5 README.md"),
    ], ['node --test'], tests],
    ["pictures of a page drawn by a script in Faber's own proof folder", [
      shell("cat > rainbow.html <<'E'\nx\nE"),
      shell("L=.faber/verify/look\nsed -i 's/15px/16px/' $L/page.tpl\nsed -i 's/a/b/' $L/build.js\nbash $L/run.sh | grep -cE 'Correct'\nrm -rf $L/profile; git status --short"),
      pictureOf('F:/w/.faber/verify/look/both.png', 120),
    ], ['look'], 'done'],
    ['the migration run before a semicolon', [
      shell('cat > migrate.mjs <<\'E\'\nx\nE\nnode --test 2>&1 | tail -30\nnode migrate.mjs settings.json; echo "exit $?"; sha1sum settings.json\ngit diff; git status --short'),
    ], ['node --test', 'node migrate.mjs settings.json'], 'back'],
    ['one test file, filtered', [
      shell('sed -i "/node:os/d" summarize.test.mjs\nnode --test summarize.test.mjs | grep -E \'^. (tests|pass|fail)\'; git status --short; sha256sum sales.csv'),
    ], ['node --test summarize.test.mjs'], ['node --test summarize.test.mjs']],
    ['a walk, pictures and tests in one call', [
      page(`node --test 2>&1 | tail -12\nL=.faber/verify/look; mkdir -p $L\nW="$(pwd -W)/$L"\ncat > $L/walk.js <<'E'\nx\nE\n${own} --dump-dom "file:///$W/walk.html" > $L/w.txt\n${own} --screenshot="$W/phone.png" "file:///$W/index.html"\nls $L; git status --short`),
      pictureOf('F:/w/.faber/verify/look/phone.png', 60),
      shell('sleep 1; rm -rf .faber/verify/look; rmdir .faber/verify .faber 2>/dev/null; git status --short --ignored'),
    ], ['check', 'look', 'node --test'], tests],
    ['looks told in words, from a scratch folder in the project', [
      page("node --test 2>&1 | tail -15\nmkdir .proof && cat > .proof/run.mjs <<'E'\nx\nE\ntimeout 90 node .proof/run.mjs"),
      pictureOf('F:\\w\\.proof\\wide.png', 60),
      shell('rm -rf .proof; git status --short; node --test 2>&1 | grep -E "^. (pass|fail)"'),
    ], ['look: index.html in headless Chrome, three expenses added by click and Enter', 'node --test'], tests],
    ['a color changed after the first pictures', [
      pictureOf('F:/w/.faber/verify/look/phone.png', 5),
      edit('F:/w/index.html', { ended: 9 }),
      shell('L=.faber/verify/look; mkdir -p $L\nprintf \'<body>\' > $L/phone.html\nnode --test 2>&1 | grep -E ". (pass|fail)"; ls $L'),
      shell("cat > .faber/verify/look/shot.py <<'E'\nx\nE\npython .faber/verify/look/shot.py; ls .faber/verify/look"),
      pictureOf('F:/w/.faber/verify/look/phone.png', 60),
      shell('rm -rf .faber && git status --short'),
    ], ['look: desktop and phone screenshots after the color change', 'node --test'], tests],
    ['a walk script written after the tests', [
      edit('F:/w/index.html', { ended: 9 }),
      bash('node --test'),
      pictureOf('F:/w/.faber/verify/look/desktop.png', 60),
      shell("cat > .faber/verify/look/walk.py <<'E'\nx\nE\npython .faber/verify/look/walk.py"),
    ], ['look', 'python .faber/verify/look/walk.py', 'node --test'], 'done'],
    ['the tests cut to their last lines', [
      edit('F:/w/invoice.test.mjs'),
      shell('node --test 2>&1 | grep -E "^(not ok|ok)"\ncat > invoice.mjs <<\'E\'\nx\nE\necho --- after; node --test 2>&1 | tail -12; git status --short'),
    ], ['node --test'], tests],
    ['a proof only told', [edit('F:/w/todo.js'), shell('node --test 2>&1 | tail -15; git status --short')], ['node --test', 'wrote the Usage section in README.md'], 'back'],
    ['one color changed, walked and tested in one line', [
      shell('sed -i \'s/#f6f4ec/#edf4f0/\' index.html && grep -c \'#edf4f0\' index.html && python .faber/verify/look/walk.py && node --test 2>&1 | grep -E ". (pass|fail)"; rm -rf .faber/verify/look/profile'),
      pictureOf('F:/w/.faber/verify/look/desktop.png', 60),
    ], ['look', 'node --test'], tests],
    ["the browser's flags kept in a variable", [
      shell('cd F:/w; sed -i \'s/a/b/\' index.html; cd .faber/verify/look; W=$(pwd -W)\nF="--headless --user-data-dir=$W/profile"\n"$B" $F --dump-dom "file:///$W/walk.html" > dom.txt 2>/dev/null; grep -c FAIL dom.txt\n"$B" $F --screenshot="$W/phone.png" "file:///$W/phone.html" 2>/dev/null'),
    ], ['check: scripted walk in headless Chrome, 10 of 10 passed', 'look: desktop and phone screenshots'], 'done'],
    ["a check of the agent's own, deleted after it ran", [
      edit('F:/w/migrate.mjs'), shell("cat > check.tmp.mjs <<'E'\nx\nE\nnode check.tmp.mjs; rm -rf check.tmp.mjs t.tmp"),
    ], ['node check.tmp.mjs'], 'back'],
  ];
  for (const [name, tools, proofs, expected] of cases) assert.deepEqual(gate(tools, proofs), expected, name);
});

test('a page the request made is opened before done, and that is asked once', () => {
  const made = tool('Write', { file_path: '/w/index.html', content: 'x' }, true, { output: 'File created successfully at: /w/index.html' });
  const asked = (tools: ToolUse[]): boolean => assess(tools, [['works', 'node check.mjs']]).problems.some((x) => x.includes('nothing opened index.html'));
  const ran = bash('node check.mjs');
  assert.ok(asked([made, ran]));
  assert.ok(!asked([made, bash('chrome --headless --screenshot=a.png index.html'), ran]));
  assert.ok(!asked([made, tool('Read', { file_path: '/w/a.png' }), ran]));
  assert.ok(!asked([edit('/w/a.ts'), made, bash('rm index.html'), ran]));
  assert.ok(!asked([edit('/w/index.html'), ran]), 'a word changed in a page that was there');
  assert.ok(!asked([edit('/w/a.ts'), tool('Write', { file_path: 'E:/Temp/x/a.html', content: 'x' }, true, { output: 'File created successfully' }), ran]));
  const c = conversation([made, ran]);
  (c.messages[1] as Message).proofAsks = 1;
  c.messages.push(message('w', 'user', 3, { wake: { why: 'wake.conclusion' } }), message('r2', 'assistant', 4));
  assert.deepEqual(p.assess(c, summary([['works', 'node check.mjs']]), '/w')?.problems, []);
});

test('a picture from before the last edit is no look', () => {
  const edited = (ended?: number) => edit('F:/w/index.html', ended === undefined ? {} : { ended });
  assert.equal(gate([edited(50), pictureOf('F:/w/a.png', 50)], ['look']), 'done');
  assert.equal(gate([edited(50), pictureOf('F:/w/a.png', 49)], ['look']), 'back');
  assert.equal(gate([edited(), pictureOf('F:/w/a.png', 60)], ['look']), 'back');
  assert.equal(gate([edited(50), tool('Read', { file_path: 'F:/w/a.png' })], ['look']), 'back');
  assert.equal(gate([edited(50), tool('Read', { file_path: 'F:/w/notes.md' })], ['look']), 'back');
  assert.equal(gate([shell('cp new.html index.html'), pictureOf('F:/w/a.png', 60)], ['look']), 'back');
});

test('a call is dated by the files it left', () => {
  const root = resolve('/w');
  const files = new Set([resolve(root, 'a.js'), resolve(root, 'p.png')]);
  const time = (t: ToolUse) => p.made(t, root, (file) => (files.has(file) ? 2_000_000 : null));
  assert.equal(time(tool('Read', { file_path: resolve(root, 'p.png') })), 2_000_000);
  assert.equal(time(tool('Read', { file_path: 'a.js' })), null);
  assert.equal(time(shell("cat > a.js <<'E'\nx\nE\nnode a.js")), 2_000_000);
  assert.equal(time(shell("cat > a.js <<'E'\nx\nE\nP=/tmp/x; cat > $P/b.js <<'E'\ny\nE\nnode $P/b.js")), 2_000_000);
  assert.equal(time(shell('cat > gone.js; rm gone.js')), null);
  assert.equal(time(shell('cat > $X/a.js; ls')), null);
  assert.equal(time(shell('npm test')), null);
});

test('faber repeats only a known check that ran in the project', () => {
  const after = (command: string, proof: string) => gate([edit('F:/w/a.js'), bash(command)], [proof]);
  for (const [command, proof] of [
    ['npm test | tail -5', 'npm test'], ['npm test; git status', 'npm test'], ['cd F:/w && npm test 2>&1 | tail', 'npm test'],
    ['cd web; ls; cd ..; npm test | tail', 'npm test'], ['cargo test --all > out.txt; tail out.txt', 'cargo test --all'],
    ['mvn -q clean verify | tail', 'mvn -q clean verify'], ['npm test -- --watch=false | tail', 'npm test -- --watch=false'],
    ['npm test -- --watchAll=false | tail', 'npm test -- --watchAll=false'],
  ] as const) {
    assert.deepEqual(after(command, proof), [proof], command);
  }
  assert.deepEqual(after('cd /f/w; npm test | tail', 'npm test'), windows ? ['npm test'] : 'back');
  for (const [command, proof] of [
    ['node server.js | tail', 'node server.js'], ['cd web && npm test | tail', 'npm test'], ['cd $D; npm test | tail', 'npm test'],
    ['if true; then cd web; fi; npm test | tail', 'npm test'], ['(cd web; npm test) | tail', 'npm test'],
    ['npm run lint -- --fix | tail', 'npm run lint -- --fix'], ['npm test -- -u | tail', 'npm test -- -u'],
    ['npm test -- --watchAll | tail', 'npm test -- --watchAll'], ['npx tsc -w | tail', 'npx tsc -w'],
    ['go test ./... -update | tail', 'go test ./... -update'], ['node --test --test-update-snapshots | tail', 'node --test --test-update-snapshots'],
    ['mvn clean deploy | tail', 'mvn clean deploy'], ['CI=1 npm test | tail', 'CI=1 npm test'], ["bash -c 'npm test' | tail", 'bash -c npm test'],
    ['echo npm test | tail', 'npm test'], ['npm run build | tail', 'npm test'],
  ] as const) {
    assert.equal(after(command, proof), 'back', command);
  }
  assert.equal(gate([edit('F:/w/a.js'), bash('cd web'), bash('npm test | tail')], ['npm test']), 'back');
  assert.deepEqual(gate([edit('F:/w/a.js'), bash('npm test'), edit('F:/w/.faber/verify/../../a.js')], ['npm test']), ['npm test']);
  assert.equal(gate([edit('F:/w/a.js'), bash('npm test | tail'), bash('npm test', false)], ['npm test']), 'back');
  assert.equal(gate([edit('F:/w/a.js'), bash('npm test | tail')], ['npm test', 'look']), 'back');
  assert.equal(p.rerun(conversation([edit('F:/w/a.js'), bash('npm test | tail')]), summary([['it works', 'npm test']]), 'F:/w', () => false), null);
});

test('a shell moved in an earlier message is still there', () => {
  const run = (earlier: ToolUse[], now: ToolUse[]) => {
    const c = conversation([edit('F:/w/web/a.js'), ...now]);
    c.messages = [...conversation(earlier).messages, ...c.messages];
    return p.rerun(c, summary([['it works', 'npm test']]), 'F:/w', () => true);
  };
  const piped = () => bash('npm test | tail -5');
  const background = bash('cd F:/w && npm run dev');
  background.input = { command: 'cd F:/w && npm run dev', run_in_background: true };
  const helpers = (command: string) => bash(command, true, { parent: 'agent' });
  for (const [earlier, now] of [
    [[bash('cd web')], [piped()]],
    [[bash('cd web && npm run dev')], [piped()]],
    [[bash('cd $D')], [piped()]],
    [[bash('cd web && npm test && cd ..', false)], [piped()]],
    [[bash('cd web'), background], [piped()]],
    [[bash('cd web'), helpers('cd F:/w')], [piped()]],
    [[], [bash('cd web'), helpers('cd F:/w'), piped()]],
  ] as [ToolUse[], ToolUse[]][]) {
    assert.equal(run(earlier, now), null, JSON.stringify(earlier));
  }
  for (const [earlier, now] of [
    [[], [piped()]],
    [[bash('npm test', false)], [piped()]],
    [[bash('cd web && npm test && cd ..')], [piped()]],
    [[bash('cd web')], [bash('cd F:/w && npm test | tail -5')]],
    [[bash('cd web'), bash('cd F:/w && npm test')], [piped()]],
    [[helpers('cd web && npm test')], [piped()]],
  ] as [ToolUse[], ToolUse[]][]) {
    assert.deepEqual(run(earlier, now), ['npm test'], JSON.stringify(earlier));
  }
  assert.equal(run([piped()], []), null);
});

test("faber's own run settles the check and not the project's list", () => {
  const ran = (ok: boolean, passed: string[], failed: string[]) =>
    tool(TOOL, {}, ok, { id: `${p.OWN_RUN}1`, output: `${RAN}checks this conclusion names in 1 s`, verify_checks: { passed, failed } });
  const piped = () => [edit('F:/w/a.js'), bash('npm test | tail')];
  assert.equal(gate([...piped(), ran(true, ['npm test'], [])], ['npm test']), 'done');
  assert.equal(p.hasPassingVerifyAfterLastEdit(conversation([...piped(), ran(true, ['npm test'], [])]), 'F:/w'), false);
  const a = assess([...piped(), ran(false, [], ['npm test'])], [['it works', 'npm test']], 'F:/w');
  assert.equal(a.proof.failed, true);
  assert.ok(a.problems[0]?.includes('npm test'));
  assert.equal(gate([...piped(), ran(false, [], ['npm test'])], ['npm test']), 'back');
});

test('a scratch file named through a variable is no edit and an unknown one still is', () => {
  const writes = (command: string) => p.written(bash(command), 'C:\\w');
  for (const scratch of [
    'T=/f/tmp && cat > $T/a.rs', 'export T="/f/tmp"; sed -n 1p b.rs > ${T}/a.rs', "T='F:\\tmp'\ncp b.rs \"$T/a.rs\"",
    'T=/f/tmp; mkdir -p $T && cp b.rs ${T}/a.rs && node $T/a.rs',
  ]) {
    assert.deepEqual(writes(scratch), [], scratch);
  }
  for (const line of [
    'cat > $T/a.rs', 'T=src && cat > $T/a.rs', 'T=/c/w && cat > $T/a.rs', 'T=C:/w/src && cat > $T/a.rs',
    'T=/f/tmp; T=/c/w; cat > $T/a.rs', 'T=/f/tmp; T+=/x; cat > $T/a.rs', 'T=/f/tmp; for T in src lib; do cat > $T/a.rs; done',
    'T=/f/tmp; read T; cat > $T/a.rs', 'T=$(pwd) && cat > $T/a.rs', 'T="/c/my w" && cat > $T/a.rs', 'T=/f/../c/w && cat > $T/a.rs',
    'T=/c/w;cat > $T/a.rs', 'T=/f/tmp;T=/c/w;cat > $T/a.rs', 'T=/f/tmp; read -r T; cat > $T/a.rs', 'T=/f/tmp; printf -v T /c/w; cat > $T/a.rs',
    'cat > $T/a.rs; T=/f/tmp', 'T=~/w && cat > $T/a.rs', 'T=/f/tmp; true;T=/c/w; cat > $T/a.rs', 'T=/f/tmp; export "T=/c/w"; cat > $T/a.rs',
    'T=/f/tmp true; cat > $T/a.rs', '(T=/f/tmp); cat > $T/a.rs', "T=/f/tmp; cat > '$T/a.rs'", 'T="C:\\\\w"; cat > $T/a.rs',
    'T=/c//w; cat > $T/a.rs', 'T=C:w; cat > $T/a.rs', "T='é' cat > $T/a.rs", "T='; cat > $T/a.rs", 't=/f/tmp; cat > $T/a.rs',
  ]) {
    assert.deepEqual(writes(line), ['$T/a.rs'], line);
  }
  for (const line of [
    'T=/c/w && cat > "$T"/src/a.rs', 'T=/f/tmp && cat > $T/../w/a.rs', 'B=/c; N=w; cat > $B/$N/src/a.rs', 'T=/f/tmp && cat > ${T%tmp}/a.rs',
  ]) {
    assert.equal(writes(line).length, 1, line);
  }
  assert.deepEqual(writes('T=/c/w/a.rs; cat > $T'), ['$T']);
  assert.deepEqual(writes('F=src/form.js && sed -i s/a/b/ $F'), ['$F']);
  const ps = (command: string) => p.written(tool('PowerShell', { command }), 'C:\\w');
  for (const scratch of ["$t = 'F:\\tmp'; Set-Content $T/a.rs x", "$t='F:\\tmp'\nNew-Item $t -ItemType Directory\nSet-Content $t\\a.rs x"]) {
    assert.deepEqual(ps(scratch), [], scratch);
  }
  for (const line of [
    "$t = 'F:\\tmp'; $t='C:\\w'; Set-Content $t/a.rs x", "$t = 'F:\\tmp'; $T = 'C:\\w'; Set-Content $t/a.rs x",
    "$t = 'C:' + '/w'; Set-Content $t/a.rs x", "$t = 'F:\\tmp'; foreach ($t in 'C:\\w') { 'x' > $t/a.rs }", 'T=/f/tmp; Set-Content $T/a.rs x',
    "$t = '\\w\\src'; Set-Content $t\\a.rs x", "$p = 'C:\\w\\a.js'; (Get-Content $p) -replace 'a', 'b' | Set-Content $p",
    "$t = 'F:\\tmp'; ($t) = 'C:\\w'; 'x' > $t/a.rs", "$t = 'F:\\tmp'; function Save($t) { 'x' > $t/a.rs }; Save 'C:\\w'",
    "$t = 'F:\\tmp'; & { param($t) 'x' > $t/a.rs } 'C:\\w'",
  ]) {
    assert.equal(ps(line).length, 1, line);
  }
  assert.deepEqual(writes('cat > /c/w/a.rs'), windows ? ['/c/w/a.rs'] : ['/c/w/a.rs']);
  assert.deepEqual(writes('cat > /c/other/a.rs'), []);
});

test('a proof cannot be named, masked or run before the write', () => {
  const proven = (calls: ToolUse[], proof = 'npm test') => confirmed(calls, [['blue', proof]])[0];
  const e = edit('/w/a.js');
  assert.equal(proven([e, bash('echo npm test')]), false);
  assert.equal(proven([e, bash('npm')]), false);
  const echoed = bash('cd /w && node test.js; echo exit=$?', true, { output: '1 passing\nexit=0\n' });
  const long = 'npm test (node test.js) exit 0, after edits';
  assert.equal(proven([e, echoed], long), true);
  assert.equal(proven([e, { ...echoed, output: '1 failing\nexit=1\n' }], long), false);
  assert.equal(proven([e, bash('npm test || true')]), false);
  assert.equal(proven([e, bash('npm test || true; npm test')]), true);
  assert.equal(proven([bash('npm test && cp /tmp/broken.js a.js')]), false);
  assert.equal(proven([bash('cp /tmp/new.js a.js && npm test')]), true);
  assert.ok(assess([e, bash('npm test')], []).problems.some((x) => x.startsWith('requirements is empty')));
  assert.ok(assess([bash('rm src/pay.test.ts')], []).proof.facts?.length);
});

test('a pipe or separator hides a failed check', () => {
  const e = edit('/w/a.js');
  const proven = (command: string) => confirmed([e, bash(command)], [['blue', 'npm test']])[0];
  for (const command of ['npm test | tail -20', 'npm test; echo ok', 'npm test 2>&1 | head -50', 'true || npm test', 'npm test &', 'echo ready # later && npm test']) {
    assert.equal(proven(command), false, command);
  }
  for (const command of ['cd /w && npm test', 'npm test;', 'npm run lint | tail; npm test']) assert.equal(proven(command), true, command);
  assert.equal(assess([e, bash('npm test | tail -20')], [['blue', 'npm test']]).proof.failed, undefined);
});

test('a later passing check of another kind keeps a failure', () => {
  const e = edit('/w/a.js');
  const failed = (calls: ToolUse[], proof = 'npm test') => assess([e, ...calls], [['blue', proof]]).proof.failed === true;
  const lint = assess([e, bash('npm test', false), bash('npm run lint')], [['blue', 'npm run lint']]);
  assert.equal(lint.proof.failed, true);
  assert.ok(lint.problems[0]?.endsWith('npm test'));
  assert.equal(failed([bash('npm test', false), bash('cd /w && npm test')]), false);
  assert.equal(failed([bash('npm test', false), bash('npm test | tail')]), true);
  assert.equal(failed([bash('cd api && npm test', false), bash('cd web && npm test')]), true);
  assert.equal(failed([bash('npm test', false), bash('npm test && npm run lint')]), false);
  assert.equal(failed([bash('npm test; false', false)], 'npm run lint'), false);
  const newest = assess([e, bash('npm test'), bash('npm test', false)], [['blue', 'npm test']]);
  assert.deepEqual([newest.proof.failed, newest.requirements[0]], [true, false]);
  const running: ToolUse = { id: 't', name: 'Bash', input: { command: 'npm test' } };
  assert.equal(failed([bash('npm test', false), running]), true);
});

test('pages and styles need a proof too', () => {
  for (const file of ['/w/index.html', '/w/src/app.css', '/w/src/App.vue', '/w/src/Card.svelte', '/w/styles/main.scss']) {
    assert.ok(p.assess(conversation([edit(file)]), summary([]), '/w'), file);
  }
});

test('a plan step check blocks done until the exact command and all segments pass', () => {
  const steps: PlanStep[] = [
    { id: 's1', text: 'Fix foo', state: 'done', check: 'cargo test --all-features' },
    { id: 's2', text: 'Lint and test', state: 'done', check: 'npm run lint && npm test' },
  ];
  const calls = [edit('/w/src/a.rs'), bash('cargo test'), bash('npm run lint')];
  const s = summary([['fix foo', 'cargo test']]);
  const a = p.assess(planned(calls, steps), s, '/w');
  assert.ok(a?.problems.some((x) => x.includes('cargo test --all-features')));
  assert.ok(a?.problems.some((x) => x.includes('npm run lint && npm test')));
  assert.deepEqual(p.assess(planned([...calls, bash('cargo test --all-features'), bash('npm test')], steps), s, '/w')?.problems, []);
});

test('a step the person redirected from owes no check once left out names it', () => {
  const c = planned([edit('/w/src/login.rs'), bash('cargo test')], [{ id: 's1', text: 'Build the footer', state: 'active', check: 'npm run footer-check' }]);
  const owed = (leftOut?: string) =>
    p.assess(c, summary([['the login page', 'cargo test']], leftOut === undefined ? {} : { leftOut }), '/w')?.problems.some((x) => x.includes('plan step'));
  assert.equal(owed(), true);
  assert.equal(owed('Build the footer: the person asked for the login page instead'), false);
  assert.equal(owed("S1 dropped at the person's word"), false);
  assert.equal(owed('the header, which nobody asked for'), true);
});

test('a single test file cannot cover the full suite', () => {
  const run = (t: ToolUse, check: string) =>
    p.assess(planned([edit('/w/src/price.js'), t], [{ id: 's1', text: 'Test pricing', state: 'done', check }]), summary([['Test pricing', check]]), '/w') as p.Assessment;
  for (const t of [bash('node --test basic.test.js'), powershell('node --test basic.test.js')]) {
    const a = run(t, 'node --test');
    assert.ok(a.problems.some((x) => x.includes('plan step')));
    assert.deepEqual(a.requirements, [false]);
    assert.deepEqual(run(t, 'node --test basic.test.js').problems, []);
  }
  for (const line of ['node --test > out.log basic.test.js', 'node --test basic.test.js > out.log', "node --test '>basic.test.js'"]) {
    const a = run(bash(line), 'node --test');
    assert.ok(!a.requirements[0] && a.problems.length, line);
  }
  for (const line of ['node --test > "test results.log"', "echo 'a > b' && node --test > out.log"]) {
    assert.deepEqual(run(bash(line), 'node --test').problems, [], line);
  }
  const reported = (level: string) => verifyTool(`${RAN}${level} checks of this folder in 0.2 s: 1 passed.\npassed: node --test (0.2 s)`);
  for (const partial of [bash('node --test basic.test.js'), reported('fast')]) {
    assert.deepEqual(run(partial, 'verify full.').requirements, [false]);
    const a = run(partial, 'verify full');
    assert.deepEqual(a.requirements, [false]);
    assert.ok(a.problems.some((x) => x.includes('plan step')));
  }
  assert.deepEqual(run(reported('full'), 'verify full').problems, []);
  const calls = [edit('/w/src/price.js'), bash('node --test', false), bash('node --test > out.log basic.test.js')];
  assert.equal(assess(calls, [['Test pricing', 'node --test']]).proof.failed, true);
  assert.deepEqual(assess([...calls, bash('node --test > "test results.log"')], [['Test pricing', 'node --test']]).problems, []);
});

test('a test filename prefix does not prove a different file, nor another case', () => {
  const ran = 'node --test cart.test.cjs';
  for (const t of [bash(ran), powershell(ran)]) {
    assert.deepEqual(
      confirmed([edit('/w/src/cart.js'), t], [
        ['original', 'Ran node --test cart.test.cjs (exit 0)'],
        ['archived', 'Ran node --test cart.test.cjs.legacy.cjs (exit 0)'],
        ['other executable', 'anode --test cart.test.cjs'],
        ['punctuation', 'node --test cart.test.cjs!'],
        ['punctuated with output', 'Ran node --test cart.test.cjs! (exit 0)'],
        ['in prose', 'passed (node --test cart.test.cjs), after editing'],
      ]),
      [true, false, false, false, false, true],
    );
  }
  const requested = 'node --test --test-name-pattern Invoice';
  for (const t of [bash(requested.replace('Invoice', 'invoice')), powershell(requested.replace('Invoice', 'invoice'))]) {
    const steps: PlanStep[] = [{ id: 's1', text: 'Test Invoice', state: 'done', check: requested }];
    const s = summary([['Test Invoice', `Ran ${requested} (exit 0)`]]);
    const wrong = p.assess(planned([edit('/w/src/cart.js'), t], steps), s, '/w');
    assert.deepEqual(wrong?.requirements, [false]);
    assert.ok(wrong?.problems.some((x) => x.includes('plan step')));
    assert.deepEqual(p.assess(planned([edit('/w/src/cart.js'), t, bash(requested)], steps), s, '/w')?.problems, []);
  }
});

test('a failing check carries its exit code and error output, cut by characters', () => {
  const failed = bash('cargo test', false, {
    exitCode: 101, output: 'running 2 tests\ntest auth::rejects_expired ... FAILED\nassertion failed: expected 401',
  });
  const a = assess([edit('/w/src/auth.rs'), failed], [['auth', 'cargo test']]);
  assert.ok(a.problems[0]?.includes('cargo test (exit 101)'));
  assert.ok(a.problems[0]?.includes('assertion failed: expected 401'));
  assert.ok(p.refusal(a.problems).includes('needs_you (never done)'));
  const long = assess([edit('/w/a.rs'), bash('cargo test', false, { output: '😀'.repeat(600) })], []);
  assert.ok(long.problems[0]?.endsWith(`: ${'😀'.repeat(500)}`));
});

test('a passing verify and a check receipt reject later failures', () => {
  const verify = verifyTool(`${RAN}fast checks of this folder in 1 s: 1 passed.\n\npassed: npm test (1 s)`);
  const e = edit('/w/src/a.rs');
  const both = (calls: ToolUse[]) => {
    const c = conversation(calls);
    return [p.hasPassingVerifyAfterLastEdit(c, '/w'), p.hasCheckReceiptAfterLastEdit(c, '/w')];
  };
  assert.ok(p.hasSourceEdits(conversation([e, verify]), '/w'));
  assert.deepEqual(both([e, verify]), [true, true]);
  assert.equal(both([verify, e])[0], false);
  assert.deepEqual(both([e, verify, bash('cargo test', false)]), [false, false]);
  // Nothing passed in it: every check was left out, or no file had changed.
  assert.equal(both([e, verifyTool(`${RAN}fast checks of this folder in 1 s: 1 left out.\n\nleft out: npm test`)])[0], false);
  assert.equal(both([e, { ...verifyTool('No file changed in this folder since its base.'), verify_checks: { passed: [], failed: [] } }])[0], false);
});

test('a file receipt names the file the call opened', () => {
  const timed = { started: 1, ended: 2 };
  const read = tool('Read', { file_path: '/w/out/a.pdf' }, true, timed);
  assert.deepEqual(p.fileReceipt(read, '/w', 'out/a.pdf'), { toolId: 't', started: 1, ended: 2, kind: 'inspection' });
  assert.equal(p.fileReceipt(bash('pdfinfo ./out/a.pdf', true, timed), '/w', 'out/a.pdf')?.kind, undefined);
  assert.equal(p.fileReceipt(bash('pdfinfo out/./a.pdf', true, timed), '/w', 'out/a.pdf')?.kind, 'inspection');
  assert.equal(p.fileReceipt(bash('node --test out/a.test.js', true, timed), '/w', 'out/a.test.js')?.kind, 'check');
  assert.equal(p.fileReceipt(bash('cat out/a.pdf', true, timed), '/w', 'out/a.pdf'), null);
  assert.equal(p.fileReceipt({ ...read, started: 3 }, '/w', 'out/a.pdf'), null);
});

test('a PowerShell line that sets its environment first proves its check, as the app-server quotes it', () => {
  const reqs: [string, string][] = [['tests pass', 'npm test -- --base x']];
  const e = edit('/w/src/a.ts');
  const quoted = (script: string, ok = true) => tool('commandExecution', `"C:\\\\pwsh.exe" -Command ${script}`, ok);
  // Quoted runs side by side, as a POSIX shell joins them.
  const joined = String.raw`'$env:RUSTUP_HOME='"'E:\\rust'; "'$env:Path="E:'"\\zig;"'$env:Path"; $env:TMP='"'F:\\Temp'; npm test -- --base x"`;
  assert.deepEqual(confirmed([e, quoted(joined)], reqs), [true]);
  const failed = powershell("$env:A = 'x'; npm test -- --base x", false);
  assert.equal(assess([e, failed, quoted(joined)], reqs).proof.failed, undefined, 'the same check settles the failure, however the line is set up');
  for (const elsewhere of ['cd api && npm test -- --base x', 'Set-Location api; npm test -- --base x; exit 1']) {
    assert.equal(assess([e, powershell(elsewhere, false), powershell('npm test -- --base x')], reqs).proof.failed, true, 'in another folder it is another check');
    assert.equal(assess([e, powershell(elsewhere, false), bash('cd api && npm test -- --base x')], reqs).proof.failed, undefined);
  }
  for (const [script, proven] of [
    ["$env:TMP=$env:TEMP\nnpm test -- --base x", true],
    ["$env:T=Join-Path $env:TEMP 'a'; npm test -- --base x", true],
    ["$env:P='E:\\zig;'+$env:Path; npm test -- --base x", true],
    ["$env:T=$(exit 0); npm test -- --base x", false],
    ["$env:T='x'; npm test -- --base x; git status", false],
    ["$env:T='x'; 'npm' test -- --base x", false],
    ["$env:T='x'; echo \u2018&& npm test -- --base x &&\u2019", false],
    ['Set-Location gone; npm test -- --base x', false],
    ['"npm test -- --base x"', false],
    ["'\"npm test -- --base x\"'", false],
  ] as const) assert.deepEqual(confirmed([e, powershell(script)], reqs), [proven], script);
  assert.deepEqual(confirmed([e, powershell('node --test --test-name-pattern="a b" x.test.ts')], [['t', 'node --test --test-name-pattern=a b x.test.ts']]), [true]);
  const doubled = powershell("npm test -- 'a''b'", false);
  assert.equal(assess([e, doubled, powershell('npm test -- ab')], reqs).proof.failed, true, 'a doubled quote is part of the name');
  const started = performance.now();
  confirmed([e, powershell(`$env:X="${'$env:AA'.repeat(400)}" -replace q; npm test -- --base x`)], reqs);
  assert.ok(performance.now() - started < 1000, 'a long line is read at once');
  // A line Faber cannot read: the check inside it settles it.
  assert.equal(assess([e, powershell('$x = 1; npm test -- --base x', false), bash('npm test -- --base x')], reqs).proof.failed, undefined);
});

test('once the finished work is checked, a proof no check can repeat is shown as not confirmed and not sent back', () => {
  const e = edit('/w/src/a.ts');
  const measured = bash('node scripts/measure.mjs --runs 5');
  const reqs = (proof: string): [string, string][] => [['tests pass', 'npm test'], ['faster', proof]];
  for (const [proof, stands] of [
    ['node scripts/measure.mjs --runs 5', true],
    ['node scripts/measure.mjs --runs 5, 1.5 s down to 1.1 s', true],
    ['read both designs against the written brief', true],
    ['compared both designs with the reference pictures', false],
    ['node scripts/other.mjs', false],
    ['ran the suite in scripts/other.mjs', false],
    ['npm run lint', false],
    ['the linter', false],
    ['node custom-test.mjs', false],
    ['All tests passed on Windows', false],
    ['', false],
  ] as const) {
    const a = assess([bash('npm run lint'), bash('node custom-test.mjs'), measured, e, bash('npm test')], reqs(proof));
    assert.equal(a.problems.length === 0, stands, proof);
    assert.deepEqual([a.proof.confirmed, a.proof.missing], [1, ['faster']], 'the person still reads what was not confirmed');
  }
  assert.notEqual(assess([measured, e, bash('git status --short')], [['faster', 'node scripts/measure.mjs --runs 5']]).problems.length, 0, 'nothing checked the finished work');
  assert.notEqual(assess([measured, e, bash('npm test'), bash('npm run lint', false)], reqs('node scripts/measure.mjs --runs 5')).problems.length, 0);
});

test('a try-out the request made and took away is neither its last edit nor a lost test', () => {
  const done: [string, string][] = [['tests pass', 'npm test']];
  const e = edit('/w/src/a.ts');
  const made = tool('Write', { file_path: '/w/tests/zz.test.ts', content: 'x' }, true, { output: 'File created successfully at: /w/tests/zz.test.ts' });
  const over = tool('Write', { file_path: '/w/tests/zz.test.ts', content: 'x' }, true, { output: 'The file /w/tests/zz.test.ts has been updated.' });
  const problems = (tools: ToolUse[]): number => assess(tools, done).problems.length;
  assert.equal(problems([e, bash('npm test'), made, bash('rm tests/zz.test.ts')]), 0);
  assert.notEqual(problems([e, bash('npm test'), bash('echo x > tests/zz.test.ts; rm tests/zz.test.ts')]), 0, 'a shell line never says whether the file was new');
  assert.notEqual(problems([e, bash('npm test'), over, bash('rm tests/zz.test.ts')]), 0, 'it was there before');
  assert.notEqual(problems([e, bash('npm test'), bash('rm tests/zz.test.ts')]), 0);
  assert.notEqual(problems([e, bash('npm test'), made, bash('rm tests/zz.test.ts'), made]), 0, 'it is back');
  assert.equal(problems([e, bash('npm test'), edit('E:/Temp/claude/x/scratchpad/look.mjs')]), 0);
  assert.notEqual(assess([edit('/tmp/p/a.ts')], done, '/tmp/p').problems.length, 0, 'a project kept in a temporary folder is a project');
});

test('a command is cited without what sets it up, a shell around it or the comma after it', () => {
  const e = edit('/w/src/a.ts');
  for (const [run, cited] of [
    [bash('TMPDIR=. bash all.sh'), 'bash all.sh'],
    [bash("bash -lc 'TMPDIR=. bash all.sh'"), 'bash all.sh'],
    [bash('node check.mjs one'), 'node check.mjs one, all passed'],
    [powershell('$k="$env:APPDATA/x"; node check.mjs one'), 'node check.mjs one'],
    [powershell('[Console]::OutputEncoding=[Text.Encoding]::UTF8;node check.mjs one'), 'node check.mjs one'],
    [powershell('$env:TEMP = $env:TMP = (Get-Location).Path\nbash all.sh'), 'bash all.sh'],
  ] as const) assert.deepEqual(confirmed([e, run], [['works', cited]]), [true], cited);
  for (const [run, cited] of [
    [bash('npm test -- one.test.js'), 'npm test'],
    [bash("bash -lc 'npm test | tail -3'"), 'npm test'],
    [powershell('$function:node = "x"; node check.mjs one'), 'node check.mjs one'],
    [powershell('$x = 1; if ($x) { node check.mjs one }'), 'node check.mjs one'],
    [powershell('$x = 1 #; node check.mjs one'), 'node check.mjs one'],
    [powershell('$x="$(1; exit 0)"; node check.mjs one'), 'node check.mjs one'],
    [powershell('$x=$(1; exit 0); node check.mjs one'), 'node check.mjs one'],
    [powershell('$x=(1; exit 0); node check.mjs one'), 'node check.mjs one'],
    [bash("bash -lc 'true \\; node check.mjs one'"), 'node check.mjs one'],
    [bash("bash -n -c 'node check.mjs one'"), 'node check.mjs one'],
    [bash('node check.mjs one'), 'node check.mjs one; npm run e2e'],
  ] as const) assert.deepEqual(confirmed([e, run], [['works', cited]]), [false], cited);
});

test('a refusal says what the last edit was and which commands passed after it', () => {
  const a = assess([bash('npm test'), edit('/w/src/a.ts'), bash('git status --short'), bash('npm run lint')], [['tests pass', 'npm test'], ['tidy', 'the linter']]);
  assert.deepEqual(a.problems, [
    '"tests pass": "npm test" passed only before the last edit',
    '"tidy": "the linter" matches nothing your tools ran after the last edit',
    'your last edit was /w/src/a.ts',
    'what passed after it, to cite word for word where it proves the thing asked: `npm run lint`, `git status --short`',
  ]);
  const none = assess([edit('/w/src/a.ts')], [['tests pass', 'npm test']]).problems;
  assert.deepEqual(none.slice(-1), ['your last edit was /w/src/a.ts']);
});
