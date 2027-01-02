// What the newer flags of the installed CLI change in a launch, what they never touch, and what a launch does before they
// are known.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claudeArgs } from '../../../src/drivers/claude/args.ts';
import { claudeDriver } from '../../../src/drivers/claude/open.ts';
import { OUTSIDE, WORDS } from '../../../src/drivers/persona.ts';
import { decode } from '../../../src/shared/codec/json.ts';
import { permissionMode as savedPermission } from '../../../src/shared/codec/model.ts';
import { connectStoreRoots } from '../../../src/store/permissions.ts';
import { server } from './agy_support.ts';
import { launch, NEWER, world } from './claude_support.ts';
import { launcherOf, launchOf } from './open_support.ts';
import { FakeProcess, settle } from './replay.ts';

connectStoreRoots({ dataRoots: () => [], profileDataRoots: () => [], externalDataRoots: () => [] });

const AREAS = ['chat', 'project'] as const;
const promptsOverStdio = (args: readonly string[]): boolean => args.join(' ').includes('--permission-prompt-tool stdio') && !args.includes('--permission-prompts');

test('Full access starts with the same arguments whether or not the CLI has the newer flags', () => {
  for (const area of AREAS) {
    const [newer, none] = [{ autocompact: true }, {}].map((flags) => claudeArgs(launch(area, { permissions: 'dontAsk', flags }), world));
    assert.ok(promptsOverStdio(newer!), newer!.join(' '));
    assert.deepEqual(newer, none, area);
  }
});

test('Ask, the isolated mode and side questions never change with the newer flags', () => {
  for (const area of AREAS) {
    for (const permissions of ['ask', 'isolated'] as const) {
      const [before, after] = [{}, NEWER].map((flags) => claudeArgs(launch(area, { permissions, flags }), world));
      assert.deepEqual(before, after, `${area} ${permissions}`);
      assert.ok(promptsOverStdio(after!));
    }
    assert.ok(promptsOverStdio(claudeArgs(launch(area, { permissions: 'dontAsk', flags: NEWER, instructions: 'Route.' }), world)), `${area} side`);
  }
});

test('the isolated mode is never what Full access starts, and no person can save or send it', () => {
  for (const area of AREAS) {
    const [full, isolated] = (['dontAsk', 'isolated'] as const).map((permissions) => claudeArgs(launch(area, { permissions }), world));
    assert.notDeepEqual(full, isolated);
    assert.ok(isolated!.includes('--safe-mode') && isolated!.includes('--strict-mcp-config'));
    assert.ok(!full!.includes('--safe-mode'));
  }
  assert.equal(decode(savedPermission, '"dontAsk"'), 'dontAsk');
  assert.throws(() => decode(savedPermission, '"isolated"'));
});

test('a launch while the help is still being read uses exactly the arguments of a CLI that has none of the newer flags', async (t) => {
  const started = async (probing: boolean): Promise<readonly string[]> => {
    const process = new FakeProcess();
    const launcher = launcherOf(() => process);
    const driver = claudeDriver('claude', {
      launcher, server, words: WORDS, programs: { run: () => new Promise<never>(() => {}) }, shorten: async () => undefined, dataRoots: () => [], dataDir: 'data', originalSkills: [],
      localEnvironment: () => assert.fail('not a local session'),
    });
    if (probing) void driver.probe();
    const session = driver.open({ launch: launchOf({ permissions: 'auto', model: 'claude-opus-5-6' }), sink: () => {} });
    t.after(() => session.close());
    for (let i = 0; i < 100 && launcher.starts.length === 0; i += 1) await settle();
    assert.equal(driver.runs('auto'), 'acceptEdits', 'Auto is not known to exist yet');
    return launcher.starts[0]!.args;
  };
  const withHelpPending = await started(true);
  assert.deepEqual(withHelpPending, await started(false));
  assert.ok(!withHelpPending.includes('--autocompact') && !withHelpPending.includes('--plugin-dir'), withHelpPending.join(' '));
});

// Measured 2026-11-13, after the rules of one kind of work moved into guides, and on 2026-12-31 for the way of working of R642:
// 2 KB more, for 14 of 16 lead cases passed against 10 (Sonnet, four samples). Room is left for one short sentence.
test('the largest prompt Faber appends, a lead\'s and a chat\'s, stays within its byte budget', () => {
  const tuning = { replyStyle: 'own', replyStyleText: 'x'.repeat(400), assumptions: true } as const;
  const appended = (changes: Parameters<typeof launch>[1], area: 'chat' | 'project') => {
    const args = claudeArgs(launch(area, { userName: 'Erick', tuning, ...changes }), { ...world, words: WORDS });
    const words = args[args.indexOf('--append-system-prompt') + 1]!;
    assert.ok(words.includes(OUTSIDE) && Buffer.byteLength(OUTSIDE) <= 420, 'what is outside Faber has a budget of its own');
    return words.replace(OUTSIDE, '');
  };
  const [lead, chat] = [appended({ helper: 'offers', progress: true, leads: true }, 'project'), appended({}, 'chat')];
  assert.ok(Buffer.byteLength(lead) <= 11500 && Buffer.byteLength(chat) <= 3900, `lead ${Buffer.byteLength(lead)}, chat ${Buffer.byteLength(chat)}`);
  assert.ok(lead.includes('xxxx') && chat.includes('xxxx'), `the prompt is the whole one: lead ${lead.length}, chat ${chat.length}`);
});
