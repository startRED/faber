import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as n from '../../../src/core/nudge.ts';
import { PROFILES, type Profile } from '../../../src/core/route/profiles.ts';
import { candidates } from '../../../src/core/route.ts';
import type { Pick } from '../../../src/core/router.ts';
import type { Area, Effort, Message, ToolUse, Vendor } from '../../../src/shared/model.ts';

const pick = (vendor: Vendor, model: string | null, effort: Effort): Pick => ({ vendor, model, effort, reason: '', pace: null });
const rung = (vendor: Vendor, model: string, effort: Effort, allowed: readonly Profile[] = PROFILES): string | null => {
  const p = n.nextRung(pick(vendor, model, effort), allowed);
  return p && `${p.model} ${p.effort}`;
};

test('antigravity steps up within its own models', () => {
  const now = pick('gemini', 'gemini-4-hydrogen', 'medium');
  const raised = n.nextRung(now, PROFILES);
  assert.deepEqual([raised?.vendor, raised?.effort], ['gemini', 'high']);
  const others = PROFILES.filter((p) => p.vendor !== 'gemini');
  assert.equal(n.nextRung(now, others), null);
  assert.equal(n.strongerModel(now, others), null);
});

test('effort rises first, and from high the cheaper of the next effort and the next model is offered', () => {
  for (const [vendor, model, effort, next] of [
    ['claude', 'claude-sonnet-5-6', 'medium', 'claude-sonnet-5-6 high'],
    ['claude', 'claude-opus-5-6', 'medium', 'claude-opus-5-6 high'],
    ['codex', 'gpt-6.1-sol', 'low', 'gpt-6.1-sol medium'],
    ['codex', 'gpt-6.1-terra', 'medium', 'gpt-6.1-terra high'],
    ['claude', 'claude-sonnet-5-6', 'high', 'claude-opus-5-6 low'],
    ['claude', 'claude-opus-5-6', 'high', 'claude-opus-5-6 xhigh'],
    ['claude', 'claude-fable-5-2', 'medium', 'claude-fable-5-2 high'],
    ['codex', 'gpt-6.1-terra', 'high', 'gpt-6.1-sol medium'],
    ['codex', 'gpt-6.1-sol', 'high', 'gpt-6.2-sol medium'],
    ['codex', 'gpt-6.2-sol', 'high', 'gpt-6.2-sol xhigh'],
    ['claude', 'claude-haiku-5-5', 'high', 'claude-sonnet-5-6 low'],
    ['claude', 'claude-sonnet-5-6', 'xhigh', 'claude-opus-5-6 low'],
    ['claude', 'claude-haiku-5-5', 'xhigh', 'claude-sonnet-5-6 low'],
    ['codex', 'gpt-6-luna', 'medium', 'gpt-6-luna high'],
    ['codex', 'gpt-6-luna', 'high', 'gpt-6.1-terra low'],
    ['codex', 'gpt-6.1-terra', 'xhigh', 'gpt-6.1-sol medium'],
  ] as const) {
    assert.equal(rung(vendor, model, effort), next, `${model} ${effort}`);
  }
  assert.equal(rung('claude', 'claude-opus-5-6', 'xhigh'), null);
  assert.equal(rung('codex', 'gpt-6.3-astra', 'xhigh'), null);
  assert.equal(rung('claude', 'claude-haiku-5-5', 'max' as Effort), null);
  assert.equal(rung('claude', 'sonnet', 'medium'), null);
  assert.equal(n.nextRung(pick('codex', null, 'medium'), PROFILES), null);
});

test('the stronger model is the cheapest at this effort, with its price in single precision', () => {
  const found = n.strongerModel(pick('codex', 'gpt-6.1-terra', 'high'), PROFILES);
  assert.ok(found);
  const [next, times] = found;
  assert.deepEqual([next.model, next.effort], ['gpt-6.2-sol', 'high']);
  assert.equal(times, Math.fround(Math.fround(0.648) / Math.fround(0.312)));
});

test('high rungs compare price then time and keep working when only one option is allowed', () => {
  const now = pick('claude', 'claude-sonnet-5-6', 'high');
  const same = PROFILES.find((p) => p.model === 'claude-sonnet-5-6' && p.effort === 'xhigh') as Profile;
  const next = PROFILES.find((p) => p.model === 'claude-opus-5-6' && p.effort === 'medium') as Profile;
  assert.equal(n.nextRung(now, [same])?.model, same.model);
  assert.equal(n.nextRung(now, [next])?.model, next.model);
  assert.equal(n.nextRung(now, []), null);
  assert.equal(n.nextRung(now, [same, { ...next, cost: same.cost }])?.model, next.model, 'faster on a tie');
  assert.equal(n.nextRung(now, [same, { ...next, cost: same.cost + 0.01 }])?.model, same.model);
  assert.equal(n.nextRung(now, [{ ...next, agent: 32 }]), null, 'a model change cannot lower either score');
});

test('a rung the account cannot run is not offered', () => {
  const luna = candidates(['codex'], ['gpt-6-luna']);
  assert.equal(n.nextRung(pick('codex', 'gpt-6-luna', 'medium'), luna)?.effort, 'high');
  assert.equal(n.nextRung(pick('codex', 'gpt-6-luna', 'high'), luna), null);
  const sol = candidates(['codex'], ['gpt-6.1-sol']);
  assert.equal(n.nextRung(pick('codex', 'gpt-6.1-sol', 'low'), sol)?.effort, 'medium');
  assert.equal(n.nextRung(pick('claude', 'claude-haiku-5-5', 'medium'), sol), null);
  const noSonnet = PROFILES.filter((p) => p.model !== 'claude-sonnet-5-6');
  assert.equal(rung('claude', 'claude-haiku-5-5', 'xhigh', noSonnet), 'claude-opus-5-6 low');
  const m = turn([bash('cargo test', false)], { vendor: 'codex', model: 'gpt-6-luna', effort: 'high' });
  assert.equal(offer(m, 'project', luna), null);
  assert.ok(offer(m, 'project', PROFILES));
});

const tool = (name: string, input: unknown, ok?: boolean): ToolUse => ({ id: `t${name}`, name, input, ...(ok === undefined ? {} : { ok }) });
const bash = (command: string, ok: boolean): ToolUse => tool('Bash', { command }, ok);
const edit = (file: string): ToolUse => tool('Edit', { file_path: file }, true);
const turn = (tools: ToolUse[], over: Partial<Message> = {}): Message => ({
  id: 'a', role: 'assistant', text: 'done', at: 0, vendor: 'claude', model: 'claude-sonnet-5-6', effort: 'medium', status: 'done', tools, ...over,
});
const offer = (m: Message, area: Area, allowed: readonly Profile[] = PROFILES, asked = false): n.Offer | null =>
  n.of(m, area, allowed, { selfCheck: asked, modelBar: false });
const named = (o: n.Offer | null): string | null => o && (o.kind === 'selfCheck' ? 'selfCheck' : o.nudge.reason);
const why = (m: Message, area: Area): string | null => named(offer(m, area));
const after = (m: Message, area: Area): string | null => named(offer(m, area, PROFILES, true));
const unmet: Message['acts'] = [{ kind: 'route', actor: { who: 'faber' }, what: 'x', params: { modelBar: 'unmet' } }];

test('a model bar offer does not follow a quota handover', () => {
  const m = turn([], { effort: 'high', acts: unmet });
  assert.equal(why(m, 'chat'), 'nudge.modelBar');
  assert.equal(why({ ...m, movedFrom: 'codex' }, 'chat'), null);
});

test('a failed last check offers the next rung, and a passing rerun clears it', () => {
  const m = turn([edit('src/a.rs'), bash('cd engine && cargo test --lib', false)]);
  assert.deepEqual(offer(m, 'project'), {
    kind: 'rung', nudge: { reason: 'nudge.failedCheck', vendor: 'claude', model: 'claude-sonnet-5-6', effort: 'high' },
  });
  assert.equal(why(m, 'chat'), 'nudge.failedCheck');
  assert.equal(why(turn([edit('src/a.rs'), bash('npm run typecheck', false), edit('src/a.rs'), bash('npm run typecheck', true)]), 'project'), null);
  assert.equal(why(turn([bash('cargo t', false), bash('cargo clippy -p faber', true)]), 'project'), null);
  assert.equal(why(turn([bash('cargo test', true), bash('git status', false)]), 'project'), null);
  assert.equal(why(turn([bash('cargo tree', false), bash('ls tsc-notes', false)]), 'project'), null);
  const codex = turn([tool('commandExecution', 'pytest -q tests', false)], { vendor: 'codex', model: 'gpt-6.1-sol' });
  const o = offer(codex, 'project');
  assert.ok(o?.kind === 'rung');
  assert.deepEqual([o.nudge.reason, o.nudge.model, o.nudge.effort], ['nudge.failedCheck', 'gpt-6.1-sol', 'high']);
});

test('unchecked code asks the same model first, then one step up, in a project only', () => {
  const m = turn([edit('src/a.rs'), bash('git diff', true)]);
  assert.deepEqual(offer(m, 'project'), { kind: 'selfCheck' });
  const still = offer(m, 'project', PROFILES, true);
  assert.ok(still?.kind === 'rung');
  assert.deepEqual([still.nudge.reason, still.nudge.effort], ['nudge.noCheck', 'high']);
  assert.equal(why(m, 'chat'), null);
  assert.equal(after(m, 'chat'), null);
  const top = turn([edit('src/a.rs')], { model: 'claude-opus-5-6', effort: 'xhigh' });
  assert.equal(why(top, 'project'), 'selfCheck');
  assert.equal(after(top, 'project'), null);
  const unknown: Message = { id: 'a', role: 'assistant', text: '', at: 0, status: 'done', tools: [edit('src/a.rs')] };
  assert.equal(why(unknown, 'project'), 'selfCheck');
  assert.equal(after(unknown, 'project'), null);
});

test('a failed check and a model below the bar still offer the rung at once', () => {
  const failed = turn([edit('src/a.rs'), bash('cargo test', false)]);
  assert.equal(after(failed, 'project'), 'nudge.failedCheck');
  const below = turn([edit('src/a.rs')], { acts: unmet });
  assert.equal(why(below, 'project'), 'nudge.modelBar');
  const once = { selfCheck: false, modelBar: true };
  assert.deepEqual(n.of(below, 'project', PROFILES, once), { kind: 'selfCheck' });
  assert.equal(n.of(below, 'chat', PROFILES, once), null);
  assert.equal(n.of({ ...below, tools: [] }, 'project', PROFILES, once), null);
});

test('Faber\'s own verify counts only when it ran its checks', () => {
  const passed = 'Faber ran the fast checks of this folder in 4 s: 2 passed.\n';
  const failed = 'Faber ran the fast checks of this folder in 4 s: 1 failed, 1 passed.\n';
  const verify = (ok: boolean, output: string): ToolUse => ({ ...tool(n.TOOL, { level: 'fast' }, ok), output });
  assert.equal(why(turn([edit('src/a.rs'), verify(true, passed)]), 'project'), null);
  assert.equal(why(turn([verify(true, passed), edit('src/a.rs')]), 'project'), 'selfCheck');
  assert.equal(why(turn([edit('src/a.rs'), verify(false, failed)]), 'project'), 'nudge.failedCheck');
  assert.equal(why(turn([verify(false, failed), edit('src/a.rs'), verify(true, passed)]), 'project'), null);
  for (const [ok, output] of [[false, 'This project declares no checks.'], [true, 'No file changed in this folder since its base.']] as const) {
    assert.equal(why(turn([edit('src/a.rs'), verify(ok, output)]), 'project'), 'selfCheck');
    assert.equal(why(turn([verify(ok, output)]), 'project'), null);
  }
  assert.equal(why(turn([{ ...verify(false, failed), declined: true }]), 'project'), null);
  assert.equal(why(turn([edit('src/a.rs'), { id: 'v', name: n.TOOL, input: {} }]), 'project'), 'selfCheck');
  const other = { ...tool('Read', { file_path: 'log.txt' }, true), output: passed };
  assert.equal(why(turn([edit('src/a.rs'), other]), 'project'), 'selfCheck');
});

test('only an edit of source after the last check asks for one', () => {
  assert.equal(why(turn([edit('src/a.rs'), bash('cargo build', true)]), 'project'), null);
  const m = turn([bash('cargo build', true), edit('src/a.rs')]);
  assert.equal(why(m, 'project'), 'selfCheck');
  assert.equal(after(m, 'project'), 'nudge.noCheck');
  assert.equal(why(turn([edit('src/a.rs'), bash('cargo build', true), edit('docs/notes.md')]), 'project'), null);
  for (const file of ['README.md', 'notes.txt', 'package.json', 'config.toml', 'Makefile']) assert.equal(why(turn([edit(file)]), 'project'), null, file);
  assert.equal(why(turn([tool('Edit', { file_path: 'src/a.rs' }, false)]), 'project'), null);
  const change = turn([tool('fileChange', [{ path: 'src/main.py' }], true)], { vendor: 'codex', model: 'gpt-6.1-sol', effort: 'low' });
  assert.deepEqual(offer(change, 'project'), { kind: 'selfCheck' });
  assert.equal(after(change, 'project'), 'nudge.noCheck');
  assert.equal(offer({ ...change, tools: [tool('fileChange', [{ path: 'docs/a.md' }], true)] }, 'project'), null);
  assert.equal(why(turn([bash('cargo test', false)], { status: 'stopped' }), 'project'), null);
  assert.equal(why(turn([bash('cargo test', false)], { model: 'claude-opus-5-6', effort: 'xhigh' }), 'project'), null);
  assert.equal(why(turn([bash('rg "cargo test" README.md', false)]), 'project'), null);
  assert.equal(why(turn([edit('src/a.rs'), bash('echo "cargo test"', true)]), 'project'), 'selfCheck');
  const declined = { ...bash('cargo test', false), declined: true };
  assert.equal(why(turn([declined]), 'project'), null);
  assert.equal(why(turn([edit('src/a.rs'), declined]), 'project'), 'selfCheck');
  assert.equal(why(turn([bash('cargo test', false), declined]), 'project'), 'nudge.failedCheck');
});

test('a check is the program of a command, never a quoted word or an argument', () => {
  for (const line of [
    'echo "cargo test"', 'rg "cargo test" README.md', "grep -rn 'npm run lint' docs", 'cat tsc.log', "git commit -m 'cargo build passes'",
    'cargo tree && ls pytest-notes', 'bash -c "echo \'cargo test\'"', 'echo $(cargo test)', 'echo `cargo test`', 'cat <<EOF\ncargo test\nEOF',
    "echo 'cargo test", '(cargo test)', 'echo "$(cargo test)"', 'echo "`x`"',
  ]) {
    assert.equal(n.endsByItself(line), false, line);
  }
});

test('a check is found behind env assignments and launchers', () => {
  for (const line of [
    'cargo test --lib', 'cd engine && cargo clippy -- -D warnings', 'false || cargo build; echo done', 'cargo t 2>&1 | tail -5',
    'RUST_BACKTRACE=1 CI=true cargo test', 'npx tsc --noEmit', 'npx --yes tsc', 'pnpm run lint', 'yarn test', 'npm run typecheck -- --pretty',
    'uv run pytest -q', 'python -m pytest tests', 'C:\\tools\\Cargo.EXE check', './gradlew test', 'bash -lc "cd app && cargo test"',
    '"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command "npm run build"', 'NÃO=1 cargo test', 'cargo\u0085test',
  ]) {
    assert.equal(n.endsByItself(line), true, line);
  }
  assert.equal(n.endsByItself('cargo\uFEFFtest'), false, 'not a space to the Rust reader');
});

test('a heredoc body is text and the commands around it are read', () => {
  assert.ok(n.endsByItself("cat > notes.md <<'EOF'\nIt's done, don't (worry).\nEOF\ncargo test"));
  assert.ok(n.endsByItself('cat <<-EOF > a.txt\n\tline\n\tEOF\ncargo build'));
  assert.ok(n.endsByItself('cat > b.md <<"END"\r\nx\r\nEND\r\nnpm run lint'));
  assert.ok(n.endsByItself('cat <<EOF>out.md\nx\nEOF\ncargo test'));
  assert.equal(n.segments('cat <<A <<B\na\nA\nb\nB\nls')?.length, 2);
  for (const line of ['cat <<EOF\ncargo test', 'cat <<EOF', "cat <<'EOF\nx", 'cat <<<word', 'cat << ;', "cat <<'E'OF\nE\ngh pr create\nEOF", "cat <<E'OF'\nx\nEOF"]) {
    assert.equal(n.segments(line), null, line);
  }
});

test('a clean exit proves only the last chain', () => {
  const words = (line: string, output: string | null = null) => n.provenSegments(line, output)?.map((w) => w.join(' '));
  assert.deepEqual(words('cd /w && npm test'), ['cd /w', 'npm test']);
  assert.deepEqual(words('npm test | tail -20'), ['tail -20']);
  assert.deepEqual(words('npm test; echo done'), ['echo done']);
  assert.deepEqual(words('npm test 2>&1'), ['npm test 2>&1']);
  assert.deepEqual(words('npm test &> out.txt'), ['npm test &> out.txt']);
  assert.deepEqual(words('true || npm test'), []);
  assert.deepEqual(words('npm ci || npm i && npm test'), ['npm test']);
  assert.deepEqual(words('npm test &'), []);
  assert.deepEqual(words('npm test & echo exit=$?', 'exit=0'), ['echo exit=$?']);
  assert.deepEqual(words('echo ready # later && npm test'), ['echo ready']);
  assert.deepEqual(words('npm test&>out.log'), ['npm test &>out.log']);
  assert.deepEqual(words('node t.js; echo exit=$?', `${'x'.repeat(4000)}\nexit=0`), ['echo exit=$?']);
  // Characters, not UTF-16 units: 3000 astral characters are a whole output.
  assert.deepEqual(words('node t.js; echo exit=$?', `${'😀'.repeat(3000)}\nexit=0`), ['node t.js', 'echo exit=$?']);
  assert.deepEqual(words('npm test;\n'), ['npm test']);
  assert.deepEqual(words('node t.js; echo exit=$?', 'ok\r\nexit=0\r\n'), ['node t.js', 'echo exit=$?']);
  assert.deepEqual(words('node t.js; echo exit=$?', 'exit=0\nexit=1'), ['echo exit=$?']);
  assert.equal(n.segments('npm test 2>&1 | tee out.log')?.length, 2);
  assert.equal(n.successfulSegments('a; b'), null);
  assert.equal(n.successfulSegments('a # b'), null);
  assert.deepEqual(n.successfulSegments('  a && b \n'), [['a'], ['b']]);
});

test('only redirects read outside quotes leave a command scope', () => {
  const scope = (source: string) => n.commandScope(n.segments(source)?.[0] ?? [], source);
  assert.equal(scope('npm test > out.log'), 'npm test');
  assert.equal(scope('npm test 2>&1'), 'npm test');
  assert.equal(scope('npm test&>out.log'), 'npm test');
  assert.equal(scope("npm test -t '>x'"), 'npm test -t >x');
  assert.equal(scope('npm test >'), 'npm test >', 'a redirect with no destination is ambiguous');
  assert.equal(n.commandScope(['a', '>x'], "a >x; a '>x'"), 'a >x', 'the same words with two meanings stay whole');
});

test('receipts and file tools are read from each shape', () => {
  const native = (input: unknown) => n.nativePowershell({ name: 'commandExecution', input });
  assert.equal(native('"C:\\x\\powershell.exe" -NoProfile -Command \'npm test "a b"\''), 'npm test "a b"');
  assert.equal(native({ command: 'pwsh -ExecutionPolicy Bypass -c "cargo test"' }), 'cargo test');
  assert.equal(native('pwsh -File x.ps1'), null);
  assert.equal(native('pwsh'), null);
  assert.deepEqual(n.edited({ name: 'fileChange', input: { 'b.rs': {}, 'a.rs': {} } }), ['a.rs', 'b.rs']);
  assert.deepEqual(n.edited({ name: 'Write', input: { file_path: 'F:\\app\\.faber\\verify\\plans\\a-plan.md' } }), [], 'the draft of a plan changes nothing');
  const around = '/app/.faber/verify/plans/../../../src/a.ts';
  assert.deepEqual(n.edited({ name: 'Write', input: { file_path: around } }), [around], 'a path that only passes by there counts');
  assert.ok(n.isSource('A.RS'));
  assert.equal(n.isSource('a.\u212At'), false, 'only ASCII case is ignored');
  assert.ok(n.provesCheck({ name: 'Bash', input: { command: 'cd x && npm test' } }));
  assert.equal(n.provesCheck({ name: 'Bash', input: { command: 'bash -lc "npm test | tail"' } }), false);
  assert.equal(n.isCheck({ name: 'Read', input: { command: 'npm test' } }), false);
});
