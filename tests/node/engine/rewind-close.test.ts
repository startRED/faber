import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const SCRIPT = `
  const { openHistory } = await import(process.argv[2]);
  const history = await openHistory({ data: process.argv[3], at: 0, names: async () => new Uint8Array(), lost() {} });
  history.call('nothing').catch(() => {});
  await history.close();
  process.exit(7);
`;

// Only a process of its own shows it: the answer of the last call used to let go of the thread that was closing, and Node ended there.
test('closing the history with a call under way holds the process until its thread has ended', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'faber-history-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const script = join(folder, 'close.mjs');
  writeFileSync(script, SCRIPT);
  for (let time = 0; time < 8; time += 1) {
    const { status } = spawnSync(process.execPath, [script, new URL('../../../src/engine/rewind/history.ts', import.meta.url).href, folder], { windowsHide: true, stdio: 'ignore' });
    assert.equal(status, 7);
  }
});
