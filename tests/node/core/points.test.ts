import { test } from 'node:test';
import assert from 'node:assert/strict';
import { valid, type NativePoint } from '../../../src/core/points.ts';

const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
const point = (session: string, entry: string | null, turn: string | null = null): NativePoint => ({ session, cursor: { entry, turn } });

test('a native point forks only with ids its vendor can resume', () => {
  assert.ok(valid(point(id, id), 'claude'));
  assert.ok(valid(point(id, `{${id}}`), 'local'), 'the local model drives Claude Code');
  assert.ok(!valid(point('abc', id), 'claude'), 'a Claude session is a uuid');
  assert.ok(!valid(point(id, null), 'claude'));
  assert.ok(valid(point('thread_1', null, 'turn-2'), 'codex'));
  assert.ok(!valid(point('thread_1', null, 'turn 2'), 'codex'));
  assert.ok(!valid(point('é', null, 't'), 'codex'), 'ids are ASCII');
  assert.ok(!valid(point('a'.repeat(129), null, 't'), 'codex'));
  assert.ok(!valid(point(id, id, id), 'gemini'));
});
