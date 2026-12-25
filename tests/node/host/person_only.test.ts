// Settings that no AI and no command line ever changes, named one by one: a loop over the list itself would not see one
// dropped from it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { specOf } from '../../../src/contract/info.ts';
import { type Caller, refusalOf } from '../../../src/host/reach.ts';

const callers: Caller[] = [{ kind: 'person' }, { kind: 'agent', conversation: 'c1' }, { kind: 'agent' }];
const save = (caller: Caller, patch: Record<string, unknown>): unknown => refusalOf(caller, 'save_settings', specOf('save_settings')!, { patch }, () => undefined);

test('no AI and no command line turns on the key to other windows, the apps of MCP, the programs out of reach, the voice or the terminal', () => {
  const patches: Record<string, unknown>[] = [
    { seeOtherWindows: true },
    { seeOtherWindows: false },
    { mcpApps: true },
    { programsOutOfReach: [] },
    { language: 'de', programsOutOfReach: ['keepass.exe'] },
    { dictation: { words: ['steer'] } },
    { language: 'de', dictation: null },
    { language: 'de', terminalShell: 'cmd' },
    { terminalFontSize: 18 },
    { terminalScrollback: 18 },
  ];
  for (const patch of patches) {
    for (const caller of callers) assert.equal(save(caller, patch), 'error.reach.person', `${caller.kind} ${JSON.stringify(patch)}`);
    assert.equal(save({ kind: 'screen' }, patch), undefined, 'the person on the screen');
  }
});
