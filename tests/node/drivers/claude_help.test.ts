import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claudeDriver } from '../../../src/drivers/claude/open.ts';
import { WORDS } from '../../../src/drivers/persona.ts';
import { server } from './agy_support.ts';
import { launcherOf } from './open_support.ts';
import { FakeProcess } from './replay.ts';

test('only a help that ran to its end, and was not cut, declares the flags Claude Code has', async () => {
  const help = new TextEncoder().encode('Options:\n  --plugin-dir <path>   Load a plugin from a folder\n');
  let ran = { code: 0, cut: false };
  const driver = claudeDriver('claude', {
    launcher: launcherOf(() => new FakeProcess()),
    programs: { run: async () => ({ ...ran, stdout: help, stderr: new Uint8Array() }) },
    words: WORDS,
    server,
    shorten: async () => undefined,
    dataRoots: () => [],
    dataDir: 'data',
    originalSkills: [],
    localEnvironment: () => assert.fail('no model of this PC was asked for'),
  });
  for (const bad of [{ code: 1, cut: false }, { code: 0, cut: true }]) {
    ran = bad;
    await driver.probe();
    assert.equal(driver.takesPlugins(), undefined, JSON.stringify(bad));
  }
  ran = { code: 0, cut: false };
  await driver.probe();
  assert.equal(driver.takesPlugins(), true);
});
