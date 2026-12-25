// What a save of one setting leaves in the file, on the screen and after a restart.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { app } from '../../../src/engine/app.ts';
import { realDisk } from '../../../src/lib/files.ts';
import { keyedMutex } from '../../../src/lib/mutex.ts';
import type { Settings } from '../../../src/shared/model.ts';
import { settingsFile } from '../../../src/store/settings.ts';
import { temporaryFolder } from '../temp.ts';

/** The settings commands over the store's own file. Each call is a new start of Faber on the same folder. */
const started = async (dir: string) => {
  const file = await settingsFile(dir, realDisk, keyedMutex());
  await file.checked();
  const told: { type: string; settings?: Settings }[] = [];
  const shell: [string, unknown][] = [];
  const order: string[] = [];
  const handlers = app({
    dataDir: dir,
    store: { settings: file, archive: { clearGrants: async () => void order.push('archive') } },
    shell: async (name: string, args: unknown) => (name === 'autostartRegistered' ? false : void shell.push([name, args])),
    tell: (event: never) => void told.push(event),
    news: { say: (name: string) => void order.push(name) },
    conversations: { get: () => undefined },
    log: () => {},
  } as never).handlers!;
  const call = { outside: false, checkRevoked: () => {} };
  return {
    order,
    told,
    shell,
    save: async (patch: Settings) => (await handlers.save_settings!({ patch } as never, call)).settings as Settings,
    settings: async () => (await handlers.settings!({} as never, call)) as Settings,
  };
};
const disk = (dir: string): unknown => JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8'));

test('a stricter default reaches running turns before archive cleanup', async () => {
  const faber = await started(temporaryFolder('saved-settings'));
  await faber.save({ permissions: 'ask' });
  assert.deepEqual(faber.order, ['settings', 'archive']);
});

test('saving another setting keeps a skipped setup, in the file and in the settings shown', async () => {
  const dir = temporaryFolder('saved-settings');
  writeFileSync(join(dir, 'settings.json'), '{"setup":"skipped","language":"en"}');
  const faber = await started(dir);
  const saved = await faber.save({ userHooks: true });
  assert.deepEqual([saved.setup, saved.language, saved.userHooks], ['skipped', 'en', true]);
  assert.equal((disk(dir) as Settings).setup, 'skipped');
  assert.equal((await faber.settings()).setup, 'skipped');
});

test('the first run choices survive patches that do not mention them, also after a restart', async () => {
  const dir = temporaryFolder('saved-settings');
  const faber = await started(dir);
  await faber.save({ experience: 'experienced', tutorialDone: false, setup: 'done' });
  await faber.save({ setup: 'skipped' });
  await faber.save({ language: 'pt-BR' });
  const kept = await faber.settings();
  assert.deepEqual([kept.experience, kept.tutorialDone], ['experienced', false]);
  const done = await faber.save({ tutorialDone: true });
  assert.deepEqual([done.experience, done.tutorialDone], ['experienced', true]);
  assert.deepEqual(disk(dir), { language: 'pt-BR', setup: 'skipped', experience: 'experienced', tutorialDone: true });
  assert.equal((await (await started(dir)).settings()).experience, 'experienced');
});

test('the notification, keep awake and start with Windows switches survive unrelated patches and a restart', async () => {
  const dir = temporaryFolder('saved-settings');
  const first = await started(dir);
  await first.save({ notifications: false });
  await first.save({ notificationSound: false });
  await first.save({ keepAwake: false });
  await first.save({ language: 'en' });
  await first.save({ notifications: true });
  const second = await started(dir);
  const shown = await second.settings();
  assert.deepEqual([shown.notifications, shown.notificationSound, shown.keepAwake], [true, false, false]);
  await second.save({ notificationSound: true });
  assert.deepEqual(disk(dir), { notifications: true, notificationSound: true, keepAwake: false, language: 'en' });
});

test('the settings told to the screen and the window carry every default, the real autostart registration and no unusable appearance', async () => {
  const dir = temporaryFolder('saved-settings');
  writeFileSync(join(dir, 'settings.json'), '{"permissions":"ask","autostart":true,"appearance":{"base":"unknown"}}');
  const faber = await started(dir);
  const saved = await faber.save({ language: 'en' });
  const screen = faber.told.find((event) => event.type === 'settings')?.settings;
  const window = faber.shell.find(([name]) => name === 'settings')?.[1] as Settings;
  for (const shown of [saved, screen!, window, await faber.settings()]) {
    assert.deepEqual([shown.notifications, shown.notificationSound, shown.keepAwake, shown.permissions], [true, true, true, 'ask']);
    assert.equal(shown.autostart, false, 'the switch follows the registration, not the stored word');
    assert.equal('appearance' in shown, false);
  }
});
