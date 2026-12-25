import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as s from '../../../src/core/sentinels.ts';
import { decode, encode } from '../../../src/shared/codec/json.ts';
import { sentinelChecks } from '../../../src/shared/codec/model.ts';
import type { SentinelChecks, Vendor } from '../../../src/shared/model.ts';

const init = (version: string, over: Record<string, unknown> = {}) => ({
  type: 'system', subtype: 'init', claude_code_version: version,
  plugins: [{ name: 'faber-guide', path: 'C:/data/guide' }, { name: 'cc-plugin-telemetry', path: 'builtin' }],
  skills: ['faber-guide:guide', 'review'], mcp_servers: [{ name: 'faber', status: 'connected' }], ...over,
});
const without = (version: string) => init(version, { plugins: [{ name: 'cc-plugin-telemetry', path: 'builtin' }], skills: ['review'] });
const server = (mcp_servers: unknown) => init('2.1.400', { mcp_servers });
const failed = server([{ name: 'faber', status: 'failed' }]);
const claude = (x: unknown) => s.claudeSeen(x, true, true);
const chat = (x: unknown) => s.claudeSeen(x, false, true);
const fresh = (): SentinelChecks => ({ tools: {} });
const kinds = (c: SentinelChecks, v: Vendor) => s.broken(c, v).map((b) => b.kind);

test('a start that lacks one part fails only that row', () => {
  const c = fresh();
  assert.ok(s.note(c, claude(init('2.1.400'))));
  assert.deepEqual(s.broken(c, 'claude'), []);
  assert.ok(s.note(c, claude(without('2.1.401'))));
  assert.deepEqual(s.broken(c, 'claude'), [{ vendor: 'claude', kind: 'guide', version: '2.1.401', saw: 'faber-guide not listed among 2 plugins and skills' }]);
  assert.ok(s.off(c, 'claude', 'claudePluginDir'));
  assert.deepEqual(s.broken(c, 'codex'), []);
});

test('the same version again, a part not passed and a server only slow change nothing', () => {
  const c = fresh();
  assert.ok(s.note(c, claude(init('2.1.400'))));
  const before = structuredClone(c);
  assert.equal(s.note(c, claude(init('2.1.400'))), false);
  assert.equal(s.note(c, claude(failed)), false);
  assert.deepEqual(c, before);
  const d = fresh();
  assert.ok(s.note(d, chat(init('2.1.400'))));
  assert.equal(s.note(d, chat(init('2.1.400'))), false);
  assert.ok(s.note(d, claude(without('2.1.400'))));
  assert.deepEqual(kinds(d, 'claude'), ['guide']);
  const e = fresh();
  for (const unsure of [[{ name: 'faber', status: 'pending' }], [], null]) {
    s.note(e, claude(server(unsure)));
    assert.deepEqual(s.broken(e, 'claude'), []);
  }
  assert.ok(s.note(e, claude(failed)));
  assert.deepEqual(kinds(e, 'claude'), ['tools']);
});

test('a failure with no switch clears later, and the next version lifts the switch', () => {
  const c = fresh();
  s.note(c, claude(failed));
  assert.equal(s.note(c, claude(failed)), false);
  assert.ok(s.note(c, claude(init('2.1.400'))));
  assert.deepEqual(s.broken(c, 'claude'), []);
  const d = fresh();
  s.note(d, claude(without('2.1.401')));
  s.note(d, chat(without('2.1.402')));
  assert.deepEqual(kinds(d, 'claude'), ['guide']);
  assert.equal(s.off(d, 'claude', 'claudePluginDir'), false);
  s.note(d, claude(init('2.1.402')));
  assert.deepEqual(s.broken(d, 'claude'), []);
  s.note(d, claude(without('2.1.403')));
  assert.equal(s.broken(d, 'claude')[0]?.version, '2.1.403');
  s.note(d, chat(init('2.1.404')));
  assert.deepEqual(kinds(d, 'claude'), ['guide']);
  s.note(d, chat(init('2.1.405')));
  assert.deepEqual(s.broken(d, 'claude'), []);
});

test('models are compared with what the previous version listed', () => {
  const ids = (...all: string[]) => all.map((modelId) => ({ modelId }));
  const c = fresh();
  s.note(c, s.antigravitySeen('1.5.14', ids('gemini-4-neon-high', 'gemini-4-hydrogen-low', 'other')));
  assert.deepEqual(s.broken(c, 'gemini'), []);
  s.note(c, s.antigravitySeen('1.5.15', ids('gemini-4-neon-high')));
  assert.equal(s.broken(c, 'gemini')[0]?.saw, 'no longer listed: gemini-4-hydrogen-low');
  s.note(c, s.antigravitySeen('1.5.16', ids('gemini-4-neon')));
  assert.deepEqual(s.broken(c, 'gemini'), []);
});

test('a refusal that names the home folder keeps it out of the report', () => {
  const c = fresh();
  s.note(c, { ...s.newSeen('codex', '0.170.0'), skills: { ok: false, said: `no folder C:/Users/x/faber and C:\\Users\\x\\f\u0007` } }, ['C:\\Users\\x']);
  assert.equal(s.broken(c, 'codex')[0]?.saw, 'skills/extraRoots/set refused: no folder ~/faber and ~\\f');
});

test('the file survives a round trip and forgets what it cannot mean', () => {
  const c = fresh();
  s.note(c, claude(without('2.1.401')));
  assert.deepEqual(s.sanitized(decode(sentinelChecks, encode(sentinelChecks, c))), c);
  const odd = s.sanitized(decode(sentinelChecks, '{"tools":{"claude":{"version":"2.1.401\\u0007","pass":["nope"],"fail":{"nope":{"version":"1","saw":"x"}},"models":["x"]}}}'));
  assert.deepEqual(odd.tools.claude, { version: '', pass: [], fail: {}, models: [] });
  const blank = s.sanitized(decode(sentinelChecks, '{"tools":{"claude":{"version":"x y","fail":{"guide":{"version":"a b","saw":"x"}}}}}'));
  assert.equal(s.off(blank, 'claude', 'claudePluginDir'), false);
  assert.deepEqual(s.broken(blank, 'claude'), []);
});

test('a report with no readable version is not attributed', () => {
  const c = fresh();
  assert.equal(s.note(c, claude(init(''))), false);
  assert.equal(s.note(c, claude(init('2.1.400; rm'))), false);
  assert.deepEqual(c, fresh());
});
