// A write to Faber's own data folder is declined before any card. Ported from `engine/tests/project_security.rs`; the Claude
// side is in `claude_session.test.ts`.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { deniesDataWrite } from '../../../src/store/permissions/request.ts';
import { folder, link, stores } from '../store/permissions_support.ts';
import { rules, threadOf } from './codex-rules.ts';
import { bench, greet, openAs, turnStarted } from './codex-wire.ts';

test('Codex asking to write into a Store, by command or by patch, is declined with no card, in every guarded mode', async (t) => {
  const root = folder(t);
  const [data, project] = [path.join(root, 'Faber'), path.join(root, 'project')];
  for (const at of [data, project]) mkdirSync(at);
  const alias = path.join(project, 'data alias');
  link(data, alias);
  stores(t, { profiles: [data] });
  const targets = [data, alias, path.join(alias, 'missing folder')].flatMap((at) => ['settings.json', 'decisions-kept.json', 'faber-trust/learning-kept.json'].map((name) => path.join(at, name)));
  for (const mode of ['ask', 'acceptEdits', 'auto', 'plan'] as const) {
    const { wire, open } = bench({ rules: { ...rules, access: { ...rules.access, deniesDataWrite: (m, tool, input, cwd) => deniesDataWrite(m, tool, input, cwd ?? null) } } });
    await greet(wire);
    const { heard } = open({ ...threadOf(mode), cwd: project });
    await openAs(wire, 'thread');
    heard.clear();
    wire.emit(turnStarted('thread', 'turn'));
    let n = 0;
    for (const target of targets) {
      for (const [method, params] of [
        ['item/commandExecution/requestApproval', { command: `echo x > '${target}'`, cwd: project }],
        ['item/fileChange/requestApproval', { changes: [{ path: target, diff: '+x' }] }],
      ] as const) {
        const id = `data-${(n += 1)}`;
        wire.emit({ id, method, params: { threadId: 'thread', turnId: 'turn', itemId: id, ...params } });
        const answers = (await wire.unread()).filter((message) => message['id'] === id);
        assert.deepEqual(answers.map(({ result }) => result), [{ decision: 'decline' }], `${mode} ${method} ${target}`);
      }
    }
    assert.deepEqual(heard.of('permission'), [], mode);
  }
});
