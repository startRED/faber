// What a profile of the browser lets through while it changes hands, on an Electron of this file whose clearing ends when the
// test says. The real one is in profiles.proof.mjs, where a fast PC closes the gap too soon to see it.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import type { PaneProfile } from '../../../src/contract/pane.ts';

type Answer = (said: { cancel: boolean }) => void;
/** A session that says which answers it let in, what runs in it, and holds each clearing until `clearings` is told. */
class FakeSession {
  static made: FakeSession[] = [];
  clearings: (() => void)[] = [];
  loaded = new Set<string>();
  ask: (request: { id: number; url: string; resourceType: string }, answer: Answer) => void = () => {};
  receive: (response: { id: number }, answer: Answer) => void = () => {};
  webRequest = {
    onBeforeRequest: (heard: FakeSession['ask']) => void (this.ask = heard),
    onHeadersReceived: (heard: FakeSession['receive']) => void (this.receive = heard),
  };
  extensions = { getAllExtensions: () => [...this.loaded].map((id) => ({ id })), removeExtension: (id: string) => void this.loaded.delete(id) };
  constructor() {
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
  sent(id: number): void {
    this.ask({ id, url: 'https://shop.example/late', resourceType: 'ping' }, () => {});
  }
  letsIn(id: number): boolean {
    let cancelled = true;
    this.receive({ id }, ({ cancel }) => (cancelled = cancel));
    return !cancelled;
  }
}
Object.assign(globalThis, { FakeSession });
const electron = `const make = () => new FakeSession(); export const session = { fromPath: make, fromPartition: make }; export const app = { userAgentFallback: 'x' };`;
registerHooks({
  resolve: (specifier, context, next) => (specifier === 'electron' ? { url: `data:text/javascript,${encodeURIComponent(electron)}`, shortCircuit: true } : next(specifier, context)),
});
const { createProfiles } = await import('../../../src/desktop/pane/profiles.ts');
const { PROFILE_DIR } = await import('../../../src/host/pane/extensions.ts');
const turn = () => new Promise((done) => setImmediate(done));
const dataDir = path.resolve('nowhere');
const developer: PaneProfile = { kind: 'developer', folder: path.join(dataDir, PROFILE_DIR), extensions: [] };

/** Profiles whose first view is open, and the session it is on. */
async function opened(profile: PaneProfile) {
  const profiles = createProfiles(dataDir, () => true, () => {}, { ask: async () => false, has: () => false });
  const taking = profiles.take(profile, null);
  await turn();
  const made = FakeSession.made.at(-1)!;
  made.clearings.shift()!();
  return { profiles, made, held: await taking };
}

for (const profile of [developer, { kind: 'private', name: 'faber-pane-1' }] satisfies PaneProfile[]) {
  test(`an answer that comes while the ${profile.kind} profile is cleared leaves nothing for the next page`, async () => {
    const { profiles, made, held } = await opened(profile);
    made.sent(7);
    assert.ok(made.letsIn(7), 'a page hears its own answers');
    profiles.leave(held, Promise.resolve());
    await turn();
    assert.equal(made.clearings.length, 1, 'being cleared');
    assert.ok(!made.letsIn(7), 'during the first clearing');
    // One more leaves before the next page asks for the profile.
    made.sent(8);
    made.clearings.shift()!();
    await turn();
    const next = profiles.take(profile, null);
    await turn();
    assert.equal(FakeSession.made.at(-1), made, 'the same session, used again');
    assert.ok(!made.letsIn(8), 'during the second clearing');
    made.sent(9);
    made.clearings.shift()!();
    await next;
    assert.ok(!made.letsIn(9), 'what was sent while it was cleared');
    made.sent(10);
    assert.ok(made.letsIn(10), 'the next page hears its own');
  });
}

test('no extension runs on in the developer profile once its page closed, nor is one there when it opens', async () => {
  const { profiles, made, held } = await opened(developer);
  made.loaded.add('picked');
  profiles.leave(held, Promise.resolve());
  await turn();
  assert.equal(made.loaded.size, 0, 'the page closed');
  made.clearings.shift()!();
  made.loaded.add('late');
  const next = profiles.take(developer, null);
  await turn();
  assert.equal(made.loaded.size, 0, 'the page opens');
  made.clearings.shift()!();
  await next;
});
