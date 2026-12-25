// Claude Code and Antigravity behind the engine's one driver shape: what a launch becomes, and the conversation's token, which
// goes to its own process alone and never shows.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { antigravityDriver, type AntigravityParts, toolsOf } from '../../../src/drivers/agy/open.ts';
import { claudeDriver } from '../../../src/drivers/claude/open.ts';
import type { Launch, SessionOpen } from '../../../src/drivers/contract.ts';
import { drivers, type DriverParts } from '../../../src/drivers/index.ts';
import { WORDS } from '../../../src/drivers/persona.ts';
import type { EnvChanges } from '../../../src/native/types.ts';
import { home } from '../../../src/projects/project/copy.ts';
import { Fail } from '../../../src/shared/failure.ts';
import { agentEnvironment, modelOf } from '../../../src/store/local_models.ts';
import { claudeRulePath, connectStoreRoots, deniesDataWrite, editsOwnCopy } from '../../../src/store/permissions.ts';
import { temporaryFolder } from '../temp.ts';
import { folder, recording, server } from './agy_support.ts';
import { identityOf, launcherOf, launchOf, NOTHING, type PlayedLauncher, TOKEN, toolServer } from './open_support.ts';
import { FakeProcess, Heard, heldClock, type Loose, settle } from './replay.ts';

/** What a deny rule of Claude Code's settings closes, by the CLI's own meaning of its signs (checked with 2.1.335). */
const closes = (rules: readonly string[], file: string): boolean =>
  rules.some((rule) => {
    const [, place] = /^Edit\((.*)\)$/.exec(rule) ?? [];
    if (place === undefined) return false;
    const pattern = place.replace(/\*\*\/|\*\*|\*|\?|\[[^\]]+\]|[^*?[]/g, (part) =>
      part === '**/' ? '(?:.*/)?' : part === '**' ? '.*' : part === '*' ? '[^/]*' : part === '?' ? '[^/]' : part.length > 1 ? part : part.replace(/[.+^${}()|\\]/, '\\$&'));
    return new RegExp(`^${pattern}(?:/|$)`, 'i').test(claudeRulePath(file));
  });

const claudeParts = (process: FakeProcess): DriverParts & { readonly launcher: ReturnType<typeof launcherOf> } => ({
  launcher: launcherOf(() => process),
  programs: { run: async () => ({ code: 0, stdout: new Uint8Array(), stderr: new Uint8Array(), cut: false }) },
  words: WORDS,
  server,
  shorten: async () => undefined,
  dataRoots: () => [],
  dataDir: 'data',
  originalSkills: [],
  localEnvironment: () => assert.fail('no model of this PC was asked for'),
});

for (const odd of process.env.ODD_A === undefined ? [] : [[process.env.ODD_A!, process.env.ODD_B!], [process.env.ODD_B!, process.env.ODD_A!]]) test('Claude Code starts with the rules that open its own copy and nothing else of the data, whoever asks and in every guarded mode', { skip: process.platform !== 'win32' }, async (t) => {
  // The second holds the copies when the person chose another drive for them.
  const [data, chosen] = odd.map((base) => mkdtempSync(join(base, 'faber-odd-'))) as [string, string];
  console.log('roots', data, chosen, 'real', realpathSync.native(data), realpathSync.native(chosen));
  connectStoreRoots({ dataRoots: () => [data, chosen], profileDataRoots: () => [data], externalDataRoots: () => [chosen] });
  t.after(() => connectStoreRoots({ dataRoots: () => [], profileDataRoots: () => [], externalDataRoots: () => [] }));
  const [id, other] = ['5f1d0000-0000-4000-8000-000000000001', '5f1d0000-0000-4000-8000-000000000002'];
  for (const root of [data, chosen]) {
    const own = join(home(root), id);
    for (const path of [join(own, 'src'), join(home(root), other)]) mkdirSync(path, { recursive: true });
    const rulesOf = async (launch: Partial<Launch>, copy: SessionOpen['copy'] | null = { dataDir: root, conversation: id, copy: { path: own, branch: 'faber/one', root: join(data, 'source') } }): Promise<string[]> => {
      const parts = claudeParts(new FakeProcess());
      const session = claudeDriver('claude', { ...parts, dataRoots: () => [data, chosen] }).open({ launch: launchOf({ cwd: own, ...launch }), sink: () => {}, ...(copy ? { copy } : {}) });
      for (const until = performance.now() + 5000; parts.launcher.starts.length === 0 && performance.now() < until; ) await new Promise((done) => setTimeout(done, 2));
      session.close();
      const args = parts.launcher.starts[0]?.args ?? assert.fail('nothing started');
      return JSON.parse(args[args.indexOf('--settings') + 1] ?? '').permissions.deny;
    };
    for (const permissions of ['ask', 'acceptEdits', 'plan', 'auto'] as const) {
      for (const [who, launch] of [['lead', {}], ['helper', { helper: 'is' }], ['resumed', { resume: 'session' }]] as const) {
        const rules = await rulesOf({ permissions, ...launch });
        const at = `${who} ${permissions} ${root === data ? 'beside the data' : 'on a chosen drive'}`;
        assert.ok(!rules.includes(`Edit(${claudeRulePath(root)}/**)`), `${at}: the whole store is not closed`);
        for (const file of [join(own, 'a.txt'), join(own, 'src', 'deep', 'b.ts')]) assert.ok(!closes(rules, file), `${at}: ${file}`);
        const long = join(realpathSync.native(own), 'a.txt');
        const beside = join(realpathSync.native(home(root)), other, 'a.txt');
        if (who === 'lead') console.log(at, 'own by its long name open:', !closes(rules, long), '| another copy by its long name closed by a rule:', closes(rules, beside), '| own by the long name passes the driver:', editsOwnCopy(own, own, 'Write', { file_path: long }), '| another refused by the driver:', deniesDataWrite(permissions, 'Write', { file_path: beside }, own) && !editsOwnCopy(own, own, 'Write', { file_path: beside }), rules.length);
        assert.ok(!closes(rules, long), `${at}: by its long name`);
        const others = [join(own, '.git'), join(own, 'src', '.git'), join(home(root), other, 'a.txt'), join(home(root), `${id}2`, 'a.txt'), join(root, 'settings.json'), join(root, 'conversations', 'x.json'), join(root === data ? chosen : data, 'copies', id, 'a.txt')];
        for (const file of others) assert.ok(closes(rules, file), `${at}: ${file}`);
      }
    }
    // Nothing says which copy it works in, or the folder is not that one.
    for (const [launch, copy] of [[{}, null], [{ cwd: join(home(root), other) }, undefined]] as const) {
      const rules = await rulesOf({ permissions: 'ask', ...launch }, copy);
      assert.ok(closes(rules, join(own, 'a.txt')) && closes(rules, join(home(root), other, 'a.txt')));
    }
  }
});

