import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { defaultModel, EFFORT, pickModel, resolved, sameModel, type Pick } from '../../../src/core/router.ts';
import type { Vendor } from '../../../src/shared/model.ts';
import { decode } from '../../../src/shared/codec/json.ts';
import { choice } from '../../../src/shared/codec/model.ts';
import { PROFILES } from '../../../src/core/route/profiles.ts';

const bare = (vendor: Vendor) => ({ vendor, model: null, effort: '' as const, reason: '', pace: null });

test('an Antigravity pick resolves to a supported model', () => {
  const pick = resolved(bare('gemini'), null, []);
  assert.equal(pick.model, 'gemini-helium');
  assert.ok(PROFILES.some((p) => p.vendor === pick.vendor && p.model === pick.model));
});

test('a start that named no model or effort gets the default ones', () => {
  const claude = resolved(bare('claude'), null, []);
  assert.deepEqual([claude.model, claude.effort], ['claude-sonnet-5-6', 'medium']);
  assert.equal(resolved(bare('codex'), 'gpt-6-luna', ['gpt-6.1-sol']).model, 'gpt-6-luna');
  assert.equal(defaultModel('codex', null, ['some-new-model', 'gpt-6-luna', 'gpt-6.1-sol']), 'gpt-6-luna');
  assert.equal(defaultModel('codex', null, ['some-new-model', 'another']), 'some-new-model');
  assert.equal(defaultModel('codex', null, []), 'gpt-6.1-sol');
  const chosen: Pick = { ...bare('claude'), model: 'claude-opus-5-6', effort: 'high' };
  assert.deepEqual(resolved(chosen, null, []), chosen);
});

test('the screen starts a model at the level the engine does', () => {
  const api = readFileSync(new URL('../../../ui/api.ts', import.meta.url), 'utf8');
  assert.ok(api.includes(`export const DEFAULT_EFFORT: Effort = '${EFFORT}';`));
});

test('a hand pick keeps its model and reads an Antigravity effort off its id', () => {
  assert.equal(pickModel({ vendor: 'claude', model: 'opus', effort: 'high' }, ['claude'], null)!.model, 'claude-opus-5-6');
  assert.equal(pickModel({ vendor: 'gemini', model: 'gemini-4-neon-high' }, ['gemini'], null)!.effort, 'high');
  assert.equal(pickModel({ vendor: 'codex' }, ['codex'], 'gpt-6-luna')!.model, 'gpt-6-luna');
  assert.equal(pickModel({ vendor: 'codex' }, ['claude'], null), null);
  assert.equal(pickModel(decode(choice, '{"vendor":"nobody"}'), ['claude'], null), null);
  assert.equal(pickModel({ vendor: 'auto' }, ['codex', 'claude'], null)!.reason, 'reason.autoDefault');
  assert.equal(pickModel({ vendor: 'auto' }, ['gemini'], 'x')!.model, null);
  assert.ok(sameModel('Claude-Opus-5-6', 'claude-opus-5-6[1m]'));
  assert.ok(!sameModel('claude-opus-5-6', 'claude-opus-5-5'));
});
