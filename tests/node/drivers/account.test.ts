// What each CLI says of its own account: only a clean, complete answer is a reading, and a run that asked a model is told apart.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import type { Finished, Programs } from '../../../src/contract/ports.ts';
import { accountStatus, antigravityAccount, antigravityQuota, antigravityWindows, claudeLimits, claudeProbe, claudeUsage, limitsArgs, loginArgs, probeWindows, type Talking, usageEvents, usageFrom, verdict } from '../../../src/drivers/account.ts';
import { testClock } from '../../../src/lib/clock.ts';
import { fakeProcess } from '../engine/support/fake_process.ts';

const NOW = 1_791_620_000;
const cli = { command: 'a.exe', prefix: ['cli.js'] };
const ended = (stdout: string, code: number | null = 0, stderr = ''): Finished => ({ code, stdout: new TextEncoder().encode(stdout), stderr: new TextEncoder().encode(stderr), cut: false }) as Finished;
const printing = (print: (args: readonly string[]) => Finished) => {
  const ran: { args: readonly string[]; background: boolean | undefined }[] = [];
  const programs: Programs = {
    async run({ args, background }) {
      ran.push({ args, background });
      return print(args);
    },
  };
  return { ran, asking: { programs, cli, cwd: 'data', withinMs: 1000 } };
};
const talking = (answers: (message: unknown) => readonly unknown[]) => {
  const process = fakeProcess(answers);
  const clock = testClock();
  const started: (readonly string[])[] = [];
  const talk: Talking = { cli, cwd: 'data', withinMs: 1000, clock, launcher: { open: async ({ args }) => (started.push(args), { process, tree: {} as never }) } };
  return { process, clock, started, talk };
};
/** The lines a recorded CLI wrote after each message it got. */
const recorded = (path: string) => {
  const lines = readFileSync(join(import.meta.dirname, '../../fixtures', path), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { dir: string; msg: unknown });
  let at = 0;
  return (): readonly unknown[] => {
    while (lines[at]?.dir !== 'in') at += 1;
    at += 1;
    const said: unknown[] = [];
    for (; at < lines.length && lines[at]?.dir !== 'in'; at += 1) if (['out', 'stdout'].includes(lines[at]?.dir ?? '')) said.push(lines[at]?.msg);
    return said;
  };
};

const TEXT = 'Current session: 10% used · resets Oct 14, 11:29pm (X/Y)\nCurrent week (all models): 36% used · resets Oct 20, 4:59am (X/Y)';
const usage = (more: object = {}): Record<string, unknown> => ({
  is_error: false, num_turns: 0, total_cost_usd: 0, usage: { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, result: TEXT, ...more,
});
const read = (said: unknown, code: number | null = 0) => usageFrom(JSON.stringify(said), code, NOW, -10_800);

test('signed in or not: the CLI\'s words first, then the code it ended with', async () => {
  assert.equal(verdict('codex', '', 0), 'signedIn');
  assert.equal(verdict('claude', '', 1), 'signedOut');
  assert.equal(verdict('codex', '', 1), 'unknown');
  assert.equal(verdict('claude', '{"loggedIn":false}', 0), 'signedOut');
  assert.equal(verdict('codex', 'Not logged in', 1), 'signedOut');
  const { ran, asking } = printing(() => ended('', 0, 'Logged in using an account'));
  assert.equal(await accountStatus('codex', asking), 'signedIn');
  assert.deepEqual(ran, [{ args: ['cli.js', 'login', 'status'], background: true }]);
  assert.equal(await accountStatus('gemini', asking), 'unknown');
  assert.equal(await accountStatus('claude', { ...asking, programs: { run: async () => { throw new Error('gone'); } } }), 'unknown');
  assert.equal(await accountStatus('claude', { ...asking, programs: { run: async () => ({ ...ended('{"loggedIn":true}'), cut: true }) } }), 'unknown', 'more output than a status has');
  assert.deepEqual(loginArgs('gemini'), ['acp', '--login']);
});

test('a usage reading needs every number there and zero', () => {
  assert.equal(read(usage()).length, 2);
  assert.equal(read(usage(), 1), 'failed');
  assert.equal(read(usage({ is_error: true })), 'failed');
  assert.equal(read(usage({ num_turns: undefined })), 'failed');
  assert.equal(read(usage({ total_cost_usd: '0' })), 'failed');
  assert.equal(read(usage({ usage: { input_tokens: 0 } })), 'failed');
  assert.equal(usageFrom('not json', 0, NOW, 0), 'failed');
});

test('any sign of model work ends the use of the command, also in a damaged answer', () => {
  assert.equal(read(usage({ num_turns: 1 })), 'spent');
  assert.equal(read(usage({ total_cost_usd: 0.001 })), 'spent');
  assert.equal(read({ usage: { output_tokens: 3 } }, 1), 'spent');
});

test('a clean answer with no percentage may be asked further, only on a subscription', () => {
  const why = 'What\'s contributing to your limits usage?\nLast 24h · 655 requests';
  assert.equal(read(usage({ result: `You are currently using your subscription to power your Claude Code usage\n\n${why}` })), 'noWindows');
  assert.equal(read(usage({ result: why })), 'failed');
});

test('the usage command brings nothing of the person\'s and picks no model', async () => {
  const { ran, asking } = printing(() => ended(JSON.stringify(usage())));
  await claudeUsage(asking, NOW, -10_800);
  const args = ran[0]?.args ?? [];
  assert.deepEqual(args.slice(0, 3), ['cli.js', '-p', '/usage']);
  for (const flag of ['--model', '--input-format', '--system-prompt', '--effort', '--resume']) assert.ok(!args.includes(flag), flag);
  for (const flag of ['--no-session-persistence', '--strict-mcp-config', '--safe-mode']) assert.ok(args.includes(flag), flag);
  assert.equal(ran[0]?.background, true);
});

/** A copy with one value changed, or taken out when none is given. */
const changed = (from: object, path: string, value?: unknown): object => {
  const copy = structuredClone(from);
  const names = path.split('.');
  const last = names.pop() as string;
  const holder = names.reduce<unknown>((v, name) => (v as Record<string, unknown>)[name], copy) as Record<string, unknown>;
  if (value === undefined) delete holder[last];
  else holder[last] = value;
  return copy;
};
const report = {
  session: { total_cost_usd: 0, model_usage: {} }, rate_limits_available: true,
  rate_limits: { model_scoped: [], extra_usage: { is_enabled: false }, five_hour: { utilization: 22, resets_at: '2026-10-14T21:30:00Z' }, seven_day: { utilization: 31, resets_at: '2026-10-20T08:00:00.296594+00:00' } },
};
test('the control answer is a reading only with no work in it and real windows', () => {
  assert.deepEqual(usageEvents(report, 0), [
    { type: 'quota', window: 'five_hour', used: 0.22, resetsAt: 1_792_013_400 },
    { type: 'quota', window: 'seven_day', used: 0.31, resetsAt: 1_792_483_200 },
    { type: 'signals', signals: { paidFallback: false } },
  ]);
  const wrong: readonly (readonly [path: string, value?: unknown])[] = [
    ['rate_limits_available', false], ['rate_limits', null], ['rate_limits.model_scoped'],
    ['session.total_cost_usd', 0.01], ['session.total_cost_usd', null], ['session.model_usage', { m: { outputTokens: 1 } }], ['session.model_usage', null],
    ['rate_limits.seven_day.utilization', 101], ['rate_limits.seven_day.utilization', '31'],
    ...['invalid', '2026-02-29T00:00:00Z', '2026-13-01T00:00:00Z', '2026-01-00T00:00:00Z', '2026-01-01T24:00:00Z', '2026-01-01T00:60:00Z', '2026-01-01T00:00:60Z', '2026-01-01T00:00:00+03:00'].map(
      (when) => ['rate_limits.seven_day.resets_at', when] as const,
    ),
  ];
  for (const [path, value] of wrong) assert.equal(usageEvents(changed(report, path, value), 0), null, `${path}: ${String(value)}`);
  for (const name of ['five_hour', 'seven_day']) {
    const one = usageEvents(changed(report, `rate_limits.${name}.resets_at`, null), 0);
    assert.equal(one?.filter((e) => e.type === 'quota').length, 1, 'a window without a reset hides nothing');
  }
});

test('a PC that keeps the CLI from extra traffic still gets its quota read, and stays silent otherwise', async (t) => {
  // With this variable on, Claude Code answers from a copy other sessions left, or names no window at all.
  const name = 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC';
  const before = process.env[name];
  t.after(() => void (before === undefined ? delete process.env[name] : (process.env[name] = before)));
  const seen = async (): Promise<(Readonly<Record<string, string | null | undefined>> | undefined)[]> => {
    const envs: (Readonly<Record<string, string | null | undefined>> | undefined)[] = [];
    const { asking } = printing(() => ended(JSON.stringify(usage())));
    await claudeUsage({ ...asking, programs: { run: (start) => (envs.push(start.env), asking.programs.run(start)) } }, NOW, 0);
    const { talk } = talking(() => ['exit']);
    await claudeLimits({ ...talk, launcher: { open: (start) => (envs.push(start.env), talk.launcher.open(start)) } });
    return envs;
  };
  process.env[name] = '1';
  const on = await seen();
  assert.equal(on.length, 2);
  for (const env of on) assert.deepEqual([env?.[name], env?.DISABLE_TELEMETRY, env?.DISABLE_ERROR_REPORTING, env?.DISABLE_AUTOUPDATER], [null, '1', '1', '1']);
  delete process.env[name];
  for (const env of await seen()) assert.ok(env && !(name in env) && !('DISABLE_TELEMETRY' in env), 'nobody else is changed');
});

test('a copy the CLI kept from an earlier reading is not a new one', () => {
  // What Claude Code 2.1.357 answers from its own file, when it may not or cannot ask: the old time, and no `limits`.
  const asOf = (when: string, more: object = {}): object => ({ ...report, rate_limits: { ...report.rate_limits, seven_day_breakdown: { as_of: when }, ...more } });
  const now = Date.UTC(2026, 9, 14, 20, 0, 0);
  assert.equal(usageEvents(asOf('2026-10-14T19:50:00.705841+00:00'), now), null);
  assert.equal(usageEvents(asOf('2026-10-14T19:58:00Z'), now)?.length, 3, 'as recent as any reading');
  assert.equal(usageEvents(asOf('2026-10-14T19:50:00Z', { limits: [] }), now)?.length, 3, 'just asked: this PC\u2019s clock is wrong');
  assert.equal(usageEvents(report, now)?.length, 3, 'a CLI that tells no time is believed');
});

test('account checks start below normal priority', async () => {
  const { talk } = talking(() => ['exit']);
  let lowered = false;
  await claudeLimits({ ...talk, launcher: { open: (start) => {
    lowered = start.belowNormal === true;
    return talk.launcher.open(start);
  } } });
  assert.ok(lowered);
});

test('the control session sends two requests and no message, and ends', async () => {
  const { process, started, talk } = talking(recorded('claude/usage-control.jsonl'));
  const events = await claudeLimits(talk);
  assert.ok(typeof events !== 'string');
  assert.equal(events.filter((e) => e.type === 'quota').length, 2);
  assert.deepEqual(process.wrote.map((m) => (m as { type: string }).type), ['control_request', 'control_request']);
  assert.equal(process.killed(), true);
  assert.equal(started[0]?.[0], '-p', 'what goes before its arguments is the launcher’s to add');
});

test('a control session that begins to answer, ends, is late or prints without end is no reading', async () => {
  for (const said of [[{ type: 'assistant' }], ['not json'], ['exit'], ['x'.repeat(70_000)], [{ type: 'control_response', response: { subtype: 'error', request_id: 'limits-init' } }]]) {
    const { process, talk } = talking(() => said);
    assert.deepEqual(await claudeLimits(talk), []);
    assert.equal(process.killed(), true);
  }
  const { process, clock, talk } = talking(() => []);
  const late = claudeLimits(talk);
  await new Promise((done) => setImmediate(done));
  clock.tick(1000);
  assert.deepEqual(await late, []);
  assert.equal(process.killed(), true);
});

test('the control session starts with no tool, no server and the sign-in folders denied', () => {
  const args = limitsArgs(() => undefined);
  const after = (flag: string): string | undefined => args[args.indexOf(flag) + 1];
  assert.deepEqual([after('--tools'), after('--mcp-config'), after('--max-turns'), after('--max-budget-usd'), after('--permission-mode'), after('--setting-sources')], ['', '{"mcpServers":{}}', '1', '0.005', 'dontAsk', '']);
  const settings = JSON.parse(after('--settings') ?? '') as { disableAllHooks: boolean; permissions: { deny: string[] }; env: Record<string, string> };
  assert.equal(settings.disableAllHooks, true);
  for (const rule of ['Read(~/.claude/**)', 'Read(~/.codex/**)', 'Read(~/.gemini/**)', 'Read(~/.ssh/**)', 'Edit(//**/faber-trust/**)', 'Read(//**/faber-trust/own-mcp/**)']) assert.ok(settings.permissions.deny.includes(rule), rule);
  assert.equal(settings.env.CLAUDE_CODE_MAX_RETRIES, '0');
});

const EVENT = { type: 'rate_limit_event', rate_limit_info: { overageStatus: 'rejected', isUsingOverage: false, unifiedWindows: { five_hour: { utilization: 0, resetsAt: 1_793_233_200 }, seven_day: { utilization: 0.15, resetsAt: 1_793_692_800 } } } };
const RESULT = { type: 'result', is_error: false, total_cost_usd: 0.0001 };
const stream = (event: object, result: object): string => `{"type":"system"}\n${JSON.stringify(event)}\nnot json\n${JSON.stringify(result)}\n`;
test('a probe gives both windows, and what it says of extra usage counts either way', () => {
  const good = probeWindows(stream(EVENT, RESULT), 0);
  assert.deepEqual(good.windows, [['five_hour', 0, 1_793_233_200], ['seven_day', 0.15, 1_793_692_800]]);
  assert.deepEqual([good.signals?.paidFallback, good.signals?.overageActive], [false, false]);
  for (const bad of [{ ...RESULT, is_error: true }, { ...RESULT, total_cost_usd: 0.5 }, { type: 'result', is_error: false }]) {
    const said = probeWindows(stream(EVENT, bad), 0);
    assert.deepEqual(said.windows, []);
    assert.deepEqual(said.signals, good.signals);
  }
  assert.deepEqual(probeWindows(stream(EVENT, RESULT), 1).windows, []);
  assert.deepEqual(probeWindows(stream(EVENT, RESULT), null).windows, [], 'killed');
  assert.deepEqual(probeWindows(JSON.stringify(RESULT), 0), { windows: [], signals: null });
  const on = { ...EVENT, rate_limit_info: { ...EVENT.rate_limit_info, overageStatus: 'allowed' } };
  assert.equal(probeWindows(`${JSON.stringify(on)}\n${stream({ type: 'rate_limit_event', rate_limit_info: {} }, RESULT)}`, 0).signals?.paidFallback, true, 'a later event that says less keeps it');
  const odd = { type: 'rate_limit_event', rate_limit_info: { unifiedWindows: { five_hour: { utilization: 7, resetsAt: 1 }, seven_day: { utilization: 0.1 } } } };
  assert.deepEqual(probeWindows(stream(odd, RESULT), 0).windows, []);
});

test('the probe is the smallest request there is', async () => {
  const { ran, asking } = printing(() => ended(stream(EVENT, RESULT)));
  assert.equal((await claudeProbe(asking)).windows.length, 2);
  const args = ran[0]?.args ?? [];
  for (const [flag, value] of [['--max-turns', '1'], ['--max-budget-usd', '0.005'], ['--model', 'claude-haiku-5-5'], ['--tools', ''], ['--setting-sources', '']] as const) assert.equal(args[args.indexOf(flag) + 1], value, flag);
  for (const flag of ['--disable-slash-commands', '--no-session-persistence', '--strict-mcp-config']) assert.ok(args.includes(flag), flag);
});

test('Antigravity is signed in when it gives a session, and nothing else is asked', async () => {
  const signedIn = talking(recorded('agy/acct-signed-in.jsonl'));
  const found = await antigravityAccount(signedIn.talk, '1.0.0');
  assert.equal(found.status, 'signedIn');
  assert.ok((found.models?.length ?? 0) > 3);
  assert.deepEqual(signedIn.process.wrote.map((m) => (m as { method: string }).method), ['initialize', 'session/new']);
  assert.deepEqual((signedIn.process.wrote[1] as { params: unknown }).params, { cwd: 'data', mcpServers: [] });
  assert.equal(signedIn.process.killed(), true);
  assert.equal((await antigravityAccount(talking(recorded('agy/acct-signed-out.jsonl')).talk, '1')).status, 'signedOut');
  assert.equal((await antigravityAccount(talking(() => ['exit']).talk, '1')).status, 'unknown');
  assert.equal((await antigravityAccount(talking((m) => [{ id: (m as { id: number }).id, error: { code: -32000, message: 'busy' } }]).talk, '1')).status, 'unknown');
});

const agyUsage = {
  status: 'SUCCESS', conversation_id: '', num_turns: 0, usage: { input_tokens: 0, output_tokens: 0, thinking_tokens: 0, cache_read_tokens: 0, total_tokens: 0 },
  command: { name: 'usage', data: { groups: [{ buckets: [
    { id: 'gemini-5h', window: '5h', remaining_fraction: 0.25, reset_time: '2026-10-20T08:00:00Z' },
    { id: '3p-5h', window: '5h', disabled: true, remaining_fraction: 0, reset_time: '2026-10-20T08:00:00Z' },
    { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 1.5, reset_time: '2026-10-20T08:00:00Z' },
  ] }] } },
};
test('Antigravity\'s own usage is asked only of a version that answers it by itself', async () => {
  const print = JSON.stringify(agyUsage);
  for (const [version, asked] of [['1.4.10', 1], ['1.5.13', 1], ['1.5.14-preview.1', 1], ['2.0.0', 1], ['unknown', 1], ['1.5.14\n', 2], ['1.6.0', 2]] as const) {
    const { ran, asking } = printing((args) => ended(args.includes('--version') ? version : print));
    assert.equal((await antigravityQuota(asking)) !== null, asked === 2, version);
    assert.equal(ran.length, asked, version);
  }
  assert.deepEqual(antigravityWindows(print), [['five_hour_agy_gemini', 0.75, 1_792_483_200]]);
  assert.equal(antigravityWindows(JSON.stringify(changed(agyUsage, 'num_turns', 1))), null);
  assert.equal(antigravityWindows(JSON.stringify(changed(agyUsage, 'usage.total_tokens'))), null);
});
