// The isolated first-user walkthrough: nothing leaves its folder.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AllHandlers } from '../../../src/contract/handlers.ts';
import { askBook } from '../../../src/host/asks.ts';
import { dispatcher } from '../../../src/host/dispatch.ts';

test('only the commands that open something outside or change the tools are refused, and each is told', async () => {
  const blocked: string[] = [];
  const handlers = new Proxy({}, { get: () => () => null }) as AllHandlers;
  const send = dispatcher({
    handlers,
    asks: askBook(() => 0, () => 'a'),
    access: { familyOf: () => undefined, fullAccess: () => false, backgroundOwner: () => undefined, whyNoOthers: () => undefined, looser: () => false, noteRanUnasked: () => {} },
    announce: () => {},
    crashed: () => {},
    firstUser: { blocked: (command) => void blocked.push(command) },
  });
  const outcome = (command: string): Promise<string> => send({ kind: 'screen' }, command, {}).then(() => 'ran', (e: unknown) => (e as { key: string }).key);
  const external = (
    'open_link open_terminal show_file open_linked_file show_damaged_conversation show_project add_project open_folders open_theme save_theme export_conversation save_file ' +
    'setup_install setup_sign_in tools_install tools_replace tools_remove tools_set_enabled tools_restore skill_bring skill_ask dictation_model_install site_open site_go site_step site_tab'
  ).split(' ');
  for (const command of external) assert.equal(await outcome(command), 'error.host.firstUserBlocked', command);
  assert.deepEqual(blocked, external);
  for (const command of ['state', 'setup_check', 'tools_list', 'tools_clear_removed', 'save_settings']) assert.notEqual(await outcome(command), 'error.host.firstUserBlocked', command);
});
