import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { merged } from '../../../src/engine/app.ts';
import { keepFamily } from '../../../src/engine/app/family.ts';
import { buildReport, prepareReport } from '../../../src/host/report.ts';
import { temporaryFolder } from '../temp.ts';
import type { AppState } from '../../../src/shared/host.ts';

test('problem reports use the newest valid crash time', async () => {
  const dir = temporaryFolder('report');
  await writeFile(join(dir, 'crashes.jsonl'), '{"at":9,"kind":"panic"}\n{"at":1,"kind":"unclean-exit"}\n{"kind":"unclean-exit"}\n{"at":9000000000000,"kind":"unclean-exit"}');
  assert.match((await prepareReport(dir, '1', 'abc', 'en', true)).environment, /Crash kind: panic/);
});

test('a stricter mode voids the grants, and plan remembers the mode before it', () => {
  const plan = merged({ permissions: 'dontAsk' }, { permissions: 'plan' });
  assert.equal(plan.beforePlan, 'dontAsk');
  assert.ok(plan.grantsEpoch && plan.permissionsRevision);
  const same = merged(plan, { permissions: 'plan' });
  assert.equal(same.beforePlan, undefined, 'a later pick replaces the history');
  assert.notEqual(same.permissionsRevision, plan.permissionsRevision);
  assert.equal(same.grantsEpoch, plan.grantsEpoch);
  const looser = merged(plan, { permissions: 'dontAsk' });
  assert.equal(looser.grantsEpoch, plan.grantsEpoch);
});

test('a patch never writes what only Faber writes, and each value is cleaned', () => {
  const out = merged({ grantsEpoch: 'mine', terminalShell: 'cmd', userName: 'Ana' }, { grantsEpoch: 'theirs', permissionsRevision: 'theirs', beforePlan: 'ask', browserExtensions: [], terminalShell: 'nope', terminalFontSize: 200, terminalScrollback: 1, userName: '  ' });
  assert.deepEqual(out, { grantsEpoch: 'mine', terminalShell: 'cmd', terminalFontSize: 24, terminalScrollback: 200 });
  assert.throws(() => merged({}, { blockedHosts: ['not a host'] }), /error\./);
});

test('an own view is told of its own family only', () => {
  const state = { running: { revision: 1, items: [{ conversationId: 'a' }, { conversationId: 'b' }] }, background: { revision: 0, items: [{ conversationId: 'b' }] } } as unknown as AppState;
  const family = (id: string): string | undefined => ({ a: 'a', child: 'a', b: 'b' })[id];
  const seen = keepFamily(state, 'child', family);
  assert.deepEqual([seen.running.items.map((i) => i.conversationId), seen.background!.items], [['a'], []]);
  assert.deepEqual(keepFamily(state, undefined, family).running.items, []);
});

test('a problem report holds only bounded allowed fields, never a path or a message', () => {
  const report = buildReport({ version: '1.2.3-preview.1', commit: 'abc123', os: 'windows', osVersion: '10.0', arch: 'x86_64', shell: 'Electron', language: 'pt-BR', crash: { kind: 'panic', location: 'C:\\Users\\Alice\\src\\app.rs:23:5' } });
  assert.equal(report.environment, 'Build commit: abc123\nRelease channel: preview\nOperating system: windows 10.0\nCPU architecture: x86_64\nShell: Electron\nInterface language: pt-BR\nCrash kind: panic\nCrash source file: app.rs\nCrash line: 23');
  assert.ok(!report.url.includes('Alice') && report.url.includes('%0A') && report.url.includes('template=bug_report.yml'));
  const long = 'é&/x'.repeat(3000);
  assert.ok(buildReport({ version: long, commit: long, os: long, osVersion: long, arch: long, shell: long, language: long }).url.length <= 2048);
});
