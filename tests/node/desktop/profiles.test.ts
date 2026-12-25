// What a profile of the browser lets through while it changes hands, on an Electron of this file whose clearing ends when the
// test says. The real one is in profiles.proof.mjs, where a fast PC closes the gap too soon to see it.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import type { PaneProfile } from '../../../src/contract/pane.ts';
import { temporaryFolder } from '../temp.ts';

type Answer = (said: { cancel: boolean }) => void;
/** A session that says which answers it let in, what runs in it, and holds each clearing until `clearings` is told. */
class FakeSession {
  static made: FakeSession[] = [];
  clearings: (() => void)[] = [];
  loaded = new Set<string>();
  workers = 0;
  load: () => void = () => {};
  serviceWorkers = { getAllRunning: () => Object.fromEntries(Array.from({ length: this.workers }, (_, i) => [i, {}])) };
  ask: (request: { id: number; url: string; resourceType: string }, answer: Answer) => void = () => {};
  receive: (response: { id: number }, answer: Answer) => void = () => {};
  webRequest = {
    onBeforeRequest: (heard: FakeSession['ask']) => void (this.ask = heard),
    onHeadersReceived: (heard: FakeSession['receive']) => void (this.receive = heard),
  };
  extensions = {
    getAllExtensions: () => [...this.loaded].map((id) => ({ id })),
    removeExtension: (id: string) => void this.loaded.delete(id),
    loadExtension: (id: string) => new Promise((done) => (this.load = () => done((this.loaded.add(id), { id })))),
  };
  readonly place: string;
  constructor(place: string) {
    this.place = place;
    FakeSession.made.push(this);
  }
  clearData = () => new Promise<void>((done) => void this.clearings.push(done));
  clearAuthCache = async () => {};
  clearHostResolverCache = async () => {};
  closeAllConnections = async () => {};
  setPermissionRequestHandler(): void {}
  setPermissionCheckHandler(): void {}
  setDevicePermissionHandler(): void {}
  setSpellCheckerEnabled(): void {}
  setUserAgent(): void {}
  setSSLConfig(): void {}
  on(): void {}
  /** Whether the request left. */
  sent(id: number): boolean {
    let left = false;
    this.ask({ id, url: 'https://shop.example/late', resourceType: 'ping' }, ({ cancel }) => (left = !cancel));
    return left;
  }
  letsIn(id: number): boolean {
    let cancelled = true;
    this.receive({ id }, ({ cancel }) => (cancelled = cancel));
    return !cancelled;
  }
}
Object.assign(globalThis, { FakeSession });
const electron = `const make = (place) => new FakeSession(place); export const session = { fromPath: make, fromPartition: make }; export const app = { userAgentFallback: 'x' };`;
registerHooks({
  resolve: (specifier, context, next) => (specifier === 'electron' ? { url: `data:text/javascript,${encodeURIComponent(electron)}`, shortCircuit: true } : next(specifier, context)),
});
const { createProfiles } = await import('../../../src/desktop/pane/profiles.ts');
const { PROFILE_DIR } = await import('../../../src/host/pane/extensions.ts');
const turn = () => new Promise((done) => setImmediate(done));
const until = async (look: () => boolean | Promise<boolean>) => {
  for (const over = performance.now() + 5000; !(await look()); await turn()) assert.ok(performance.now() < over, 'it never came');
};
const dataDir = path.resolve('nowhere');
const developer: PaneProfile = { kind: 'developer', folder: path.join(dataDir, PROFILE_DIR), extensions: [] };

/** Profiles whose first view is open, and the session it is on. */
async function opened(profile: PaneProfile, data = dataDir) {
  const profiles = createProfiles(data, () => true, () => {}, { ask: async () => false, has: () => false });
  const taking = profiles.take(profile, null);
  const made = FakeSession.made.at(-1)!;
  made.clearings.shift()!();
  return { profiles, made, held: await taking };
}
/** Its page closes and it is cleared twice: another page may have it. */
async function rested(made: FakeSession): Promise<void> {
  for (let i = 0; i < 2; i += 1) {
    await until(() => made.clearings.length > 0);
    made.clearings.shift()!();
  }
  await turn();
}

test('only the pending Leave check can reach its private address', async () => {
  const { made, held } = await opened({ kind: 'private', name: 'leave' });
  const url = 'faber-leave://check/one';
  held.leaveUrl = url;
  const answers: boolean[] = [];
  for (const address of [url, url + 'more']) {
    made.ask({ id: 1, url: address, resourceType: 'mainFrame' }, ({ cancel }) => answers.push(cancel));
  }
  delete held.leaveUrl;
  made.ask({ id: 2, url, resourceType: 'mainFrame' }, ({ cancel }) => answers.push(cancel));
  assert.deepEqual(answers, [false, true, true]);
});

for (const profile of [developer, { kind: 'private', name: 'faber-pane-1' }] satisfies PaneProfile[]) {
  test(`nothing asked for before reaches the next page of a ${profile.kind} profile`, async () => {
    const { profiles, made, held } = await opened(profile);
    made.sent(7);
    assert.ok(made.letsIn(7), 'a page hears its own answers');
    profiles.leave(held, Promise.resolve());
    await turn();
    assert.equal(made.clearings.length, 1, 'being cleared');
    assert.ok(!made.letsIn(7), 'during the first clearing');
    assert.ok(!made.sent(8), 'nothing in it asks for more');
    await rested(made);
    const next = profiles.take(profile, null);
    assert.equal(FakeSession.made.at(-1), made, 'the same session, used again');
    assert.ok(!made.letsIn(8), 'during the last clearing');
    made.sent(9);
    made.clearings.shift()!();
    await next;
    assert.ok(!made.letsIn(9), 'what was asked while it was cleared');
    assert.ok(made.sent(10) && made.letsIn(10), 'the next page asks and hears');
  });

  test(`a ${profile.kind} profile waits for the last worker in it, and is cleared after it; a page meanwhile gets another`, async () => {
    const { profiles, made, held } = await opened(profile);
    made.workers = 1;
    profiles.leave(held, Promise.resolve());
    await until(() => made.clearings.length > 0);
    made.clearings.shift()!();
    const meanwhile = profiles.take(profile, null);
    const other = FakeSession.made.at(-1)!;
    assert.notEqual(other, made, 'its worker is still there');
    other.clearings.shift()!();
    const second = await meanwhile;
    assert.equal(made.clearings.length, 0, 'not before the worker ended');
    made.workers = 0;
    await until(() => made.clearings.length > 0);
    made.clearings.shift()!();
    await turn();
    profiles.leave(second, Promise.resolve());
    void profiles.take(profile, null).catch(() => {});
    assert.equal(made.clearings.length, 1, 'given out again, and cleared once more');
  });
}

test('no extension runs on in a developer profile once its page closed, not even one that was still loading', async () => {
  const { profiles, made, held } = await opened(developer);
  made.loaded.add('picked');
  const loading = profiles.loadExtension(held, 'late');
  profiles.leave(held, Promise.resolve());
  await turn();
  assert.equal(made.loaded.size, 0, 'the page closed');
  assert.equal(made.clearings.length, 0, 'one is still on its way');
  made.load();
  assert.equal(await loading, 'late');
  await until(() => made.clearings.length > 0);
  assert.equal(made.loaded.size, 0, 'it came in, and went');
});

test('the developer profiles of an earlier run go from the disk, and none is made elsewhere', async () => {
  const data = temporaryFolder('profiles');
  const folder = path.join(data, PROFILE_DIR);
  await mkdir(path.join(folder, 'Network'), { recursive: true });
  await writeFile(path.join(folder, 'Network', 'Cookies'), 'old');
  const { profiles, made, held } = await opened({ kind: 'developer', folder, extensions: [] }, data);
  assert.equal(path.dirname(made.place), folder);
  await until(async () => (await readdir(folder)).length === 0);
  profiles.leave(held, Promise.resolve());
  await assert.rejects(profiles.take({ kind: 'developer', folder: data, extensions: [] }, null), /not the developer profile/);
});
