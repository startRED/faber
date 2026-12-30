import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { liveScreen } from '../../../src/desktop/live.ts';

test('the live screen follows the named folder and falls back to its own', async (t) => {
  const home = mkdtempSync(path.join(tmpdir(), 'faber-live-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const slot = path.join(home, 'a');
  const named = path.join(home, 'screen');
  mkdirSync(slot);

  writeFileSync(named, slot);
  assert.equal(liveScreen(home, 'own').folder(), 'own', 'a folder with no built screen is not shown');
  assert.equal(readFileSync(path.join(home, 'app.pid'), 'utf8'), String(process.pid));

  writeFileSync(path.join(slot, 'index.html'), '');
  rmSync(named);
  const live = liveScreen(home, 'own');
  let heard = Promise.withResolvers<string>();
  live.watch((folder) => heard.resolve(folder));
  writeFileSync(named, slot);
  assert.equal(await heard.promise, slot);
  assert.equal(live.folder(), slot);
  heard = Promise.withResolvers();
  rmSync(named);
  assert.equal(await heard.promise, 'own');
});
