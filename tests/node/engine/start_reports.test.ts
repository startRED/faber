// What a CLI's update broke, heard at its start: from `a_tool_update_that_drops_a_part_says_so_until_a_newer_version_passes`
// of `engine/src/engine.rs`. The table of the parts is proven in tests/node/core/sentinels.test.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Services } from '../../../src/contract/ports.ts';
import { broken } from '../../../src/core/sentinels.ts';
import { heardStart, pluginsOff } from '../../../src/engine/tools/start_reports.ts';
import { takesPlugins } from '../../../src/engine/tools/plugins.ts';
import type { SentinelChecks } from '../../../src/shared/model.ts';

test("a version that does not load the guide turns off Claude Code's plugin folders until the next one", async () => {
  let kept: SentinelChecks = { tools: {} };
  let [writes, full] = [0, false];
  const said: string[] = [];
  const toolChecks = {
    now: () => kept,
    async change(change: (now: SentinelChecks) => SentinelChecks | Promise<SentinelChecks>) {
      if (full) throw new Error('no room');
      writes++;
      return (kept = await change(kept));
    },
  };
  const s = { store: { toolChecks }, drivers: { claude: { takesPlugins: () => true } }, log: (line: string) => void said.push(line) } as unknown as Services;
  const starts = (version: string, guide?: string[]) => heardStart(s, 'claude', { vendor: 'claude', version, ...(guide && { guide }) });
  const lines = () => broken(kept, 'claude').map(({ kind }) => kind);

  await starts('2.1.400', ['faber-guide']);
  assert.deepEqual([lines(), pluginsOff(toolChecks), takesPlugins(s, 'claude')], [[], false, true]);
  await starts('2.1.401', ['review']);
  assert.deepEqual([lines(), pluginsOff(toolChecks), takesPlugins(s, 'claude')], [['guide'], true, false]);
  assert.equal(writes, 2);
  await starts('2.1.401');
  await heardStart(s, 'local', { vendor: 'claude', version: '9.9.9' });
  assert.equal(writes, 2, 'a known version, and the short list of a model on this PC, write nothing');
  await starts('2.1.402');
  assert.deepEqual([lines(), pluginsOff(toolChecks)], [['guide'], false], 'the next version is judged again');
  await starts('2.1.402', ['faber-guide']);
  assert.deepEqual(lines(), []);
  await heardStart(s, 'codex', { vendor: 'codex', version: '0.161.0', skills: 'unknown method' });
  assert.deepEqual(broken(kept, 'codex').map(({ kind, saw }) => [kind, saw]), [['skills', 'skills/extraRoots/set refused: unknown method']]);
  await heardStart(s, 'codex', { vendor: 'codex', version: '0.161.0', skills: true });
  assert.deepEqual(broken(kept, 'codex'), [], 'one with no switch is read again on the same version');
  full = true;
  await starts('2.1.403');
  assert.deepEqual(said, ['the tool checks could not be saved']);
});
