// What only the person on the screen does: the models of this PC, the screen's own commands, the terminal and the commands
// kept from the command line's list.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exportedCommands, specOf } from '../../../src/contract/info.ts';
import { type Caller, refusalOf } from '../../../src/host/reach.ts';

const AGENT: Caller = { kind: 'agent', conversation: 'saved' };
const PERSON: Caller = { kind: 'person' };
const SCREEN: Caller = { kind: 'screen' };
const OUTSIDE: readonly Caller[] = [AGENT, PERSON];
const EVERY_OUTSIDE: readonly Caller[] = [PERSON, AGENT, { kind: 'agent' }];
const why = (caller: Caller, command: string, args: unknown = {}): string | undefined => {
  const spec = specOf(command);
  assert.ok(spec, `${command} is a command`);
  return refusalOf(caller, command, spec, args, (id) => id);
};

test('only the person adds, changes, downloads, runs or removes the models of this PC', () => {
  const commands: [string, unknown][] = [
    ['local_models', {}], ['add_local_model', { path: 'small.gguf' }], ['save_local_model', { model: { id: 'x', name: 'x', extra: '--mlock' } }],
    ['remove_local_model', { id: 'x' }], ['choose_local_engine', { found: true }], ['stop_local_model', {}], ['local_use', {}], ['test_local_model', { id: 'x' }],
    ['search_local_models', { words: 'x' }], ['local_model_versions', { repo: 'a/b' }], ['download_local_model', { repo: 'a/b', version: 'Q4' }],
    ['install_local_engine', {}], ['local_download', { id: 'x', action: 'cancel' }], ['choose_local_folder', {}],
  ];
  for (const [command, args] of commands) {
    for (const caller of OUTSIDE) assert.equal(why(caller, command, args), 'error.reach.person', `${caller.kind} ${command}`);
    assert.equal(why(SCREEN, command, args), undefined, command);
  }
});

test('an app an agent controls reads the start of the app but gains none of the screen commands', () => {
  assert.equal(why(AGENT, 'app_control_state', { by: 'saved' }), undefined);
  assert.equal(why(AGENT, 'app_control_state', ['other']), 'error.host.badArgs');
  assert.ok(why(AGENT, 'app_control_state', { by: 'other' }) !== undefined, 'in no other name');
  for (const command of ['state', 'answer_ask', 'open_folders', 'screen_ready']) assert.ok(why(AGENT, command) !== undefined, command);
});

test('the run, commit and pull request commands are the person’s and the screen’s own commands are in no list', () => {
  const listed = new Map(exportedCommands().map((command) => [command.name, command]));
  for (const name of ['run_app_start', 'run_app_confirm', 'run_app_status', 'run_app_output', 'run_app_stop', 'commit_files', 'commit_github', 'commit_local', 'commit_message', 'commit_waiting', 'commit_bring', 'pr_view', 'pr_merge']) {
    assert.equal(listed.get(name)?.reach, 'person', name);
  }
  for (const name of ['state', 'open', 'screen_ready', 'site_open', 'media_enter', 'media_grant', 'media_grant_web', 'media_release', 'media_leave', 'read_linked_file', 'page_parts', 'open_linked_file']) {
    assert.ok(specOf(name), `${name} is a command`);
    assert.ok(!listed.has(name), `${name} is the screen's own`);
  }
});

test('nothing but the screen reaches the person’s terminal', () => {
  const listed = new Set(exportedCommands().map((command) => command.name));
  for (const name of ['terminal_open', 'terminal_write', 'terminal_resize', 'terminal_detach', 'terminal_close', 'terminal_status']) {
    assert.ok(!listed.has(name), `${name} is in the command line's list`);
    for (const caller of EVERY_OUTSIDE) assert.equal(why(caller, name, { id: 'c1', cols: 80, rows: 24, data: 'x' }), 'error.reach.screen', `${caller.kind} ${name}`);
    assert.equal(why(SCREEN, name, { id: 'c1' }), undefined);
  }
});
