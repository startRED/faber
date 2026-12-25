// The sign-in a CLI reports is read from what it prints as its answer, never from what it says beside it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accountStatus, type Asking } from '../../../src/drivers/account.ts';

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

test("Claude's sign-in is read from its complete status object, whatever diagnostics it prints beside it", async () => {
  for (const [loggedIn, expected] of [[true, 'signedIn'], [false, 'signedOut']] as const) {
    const stdout = bytes(`{\n  "loggedIn": ${loggedIn},\n  "authMethod": "claude.ai",\n  "apiProvider": "firstParty"\n}\n`);
    const asking = { cli: { command: 'claude', prefix: [] }, cwd: '.', withinMs: 100, programs: { run: async () => ({ code: 0, stdout, stderr: bytes('Diagnostic on stderr\n'), cut: false }) } } as unknown as Asking;
    assert.equal(await accountStatus('claude', asking), expected);
  }
});
