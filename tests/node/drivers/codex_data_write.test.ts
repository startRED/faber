// A write to Faber's own data folder is declined before any card. Ported from `engine/tests/project_security.rs`; the Claude
// side is in `claude_session.test.ts`.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { deniesDataWrite } from '../../../src/store/permissions/request.ts';
import { folder, link, stores } from '../store/permissions_support.ts';
import { rules, threadOf } from './codex-rules.ts';
import { bench, flush, greet, Heard, openAs, turnStarted } from './codex-wire.ts';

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

test('in its own copy Codex is asked about as in any project, and never without the sandbox or once the copy is not verified', async (t) => {
  const root = folder(t);
  const [data, copy] = [path.join(root, 'Faber'), path.join(root, 'Faber/copies/one')];
  mkdirSync(copy, { recursive: true });
  stores(t, { profiles: [data] });
  const opened: unknown[] = [];
  const access = {
    ...rules.access,
    deniesDataWrite: (m: Parameters<typeof deniesDataWrite>[0], tool: string, input: unknown, cwd?: string, own?: readonly string[]) => deniesDataWrite(m, tool, input, cwd ?? null, own),
    dataSandboxConfig: (at: string, writable: boolean, own?: boolean) => (opened.push(own), rules.access.dataSandboxConfig(at, writable)),
  };
  // A release whose Windows sandbox is known, then one nobody checked.
  for (const [release, takes] of [['faber/0.166.0', true], [undefined, false]] as const) {
    const { wire, server } = bench({ rules: { ...rules, access }, windows: true });
    await greet(wire, release);
    let verified = true;
    const heard = new Heard();
    server.openRequest({ thread: { ...threadOf('ask'), cwd: copy }, sink: heard.sink, ownCopy: async () => (verified ? copy : undefined) });
    await openAs(wire, 'thread');
    assert.equal(opened.at(-1), takes, String(release));
    heard.clear();
    wire.emit(turnStarted('thread', 'turn'));
    const asks = async (id: string, more: object): Promise<boolean> => {
      const before = heard.of('permission').length;
      wire.emit({ id, method: 'item/commandExecution/requestApproval', params: { threadId: 'thread', turnId: 'turn', itemId: id, command: 'echo x > notes.txt', cwd: copy, ...more } });
      const declined = (await wire.unread()).some((message) => message['id'] === id);
      await flush();
      assert.notEqual(declined, heard.of('permission').length > before, 'a card or a refusal');
      return !declined;
    };
    assert.equal(await asks('inside', {}), takes);
    assert.equal(await asks('beside', { command: 'echo x > ../two/notes.txt' }), false);
    assert.equal(await asks('unsandboxed', { approvalId: 'sandbox-retry:1' }), false);
    verified = false;
    assert.equal(await asks('changed', {}), false);
    server.openRequest({ thread: { ...threadOf('plan'), cwd: copy }, sink: heard.sink, ownCopy: async () => copy });
    await openAs(wire, 'planning');
    wire.emit(turnStarted('planning', 'turn'));
    assert.equal(await asks('plan', { threadId: 'planning' }), false, 'a plan changes nothing');
  }
});
