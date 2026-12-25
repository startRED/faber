// Data written by earlier versions: read in every way there is, then changed, then opened again.
import { readFileSync } from 'node:fs';
import { OLD_DATA, SITE } from './seeds.mjs';

const seed = { files: { ...OLD_DATA, ...SITE }, repos: ['site'] };
const ids = ['first', 'work', 'child', 'cut', 'failed', 'old-done', 'broken'];
const reads = [
  { cmd: 'state' }, { cmd: 'settings' }, { cmd: 'projects' }, { cmd: 'recents' }, { cmd: 'notes_seen' }, { cmd: 'quota' }, { cmd: 'conversations' },
  { cmd: 'conversations', args: { archived: true } }, { cmd: 'conversations', args: { archived: false, state: ['concluded', 'failed', 'interrupted'], limit: 2 } },
  { cmd: 'conversations', args: { family: 'child' } }, { cmd: 'conversations', args: { projectId: 'bakery', query: 'price' } },
  ...ids.map((id) => ({ cmd: 'open', args: { id } })),
  ...ids.slice(0, 6).flatMap((id) => [{ cmd: 'conversation', args: { id } }, { cmd: 'conversation_headers', args: { id } }, { cmd: 'results', args: { id } }]),
  { cmd: 'conversation', args: { id: 'broken' }, bad: true },
  { cmd: 'conversation', args: { id: 'first', from: 2, limit: 2 } }, { cmd: 'conversation', args: { id: 'first', last: 1 } }, { cmd: 'conversation', args: { id: 'first', last: 1, from: 1 }, bad: true },
  { cmd: 'conversation_headers', args: { id: 'first', role: 'assistant', from: 2 } }, { cmd: 'conversation_headers', args: { id: 'first', limit: 0 }, bad: true },
  { cmd: 'messages_before', args: { id: 'first', messageId: 'a2' } },
  { cmd: 'start_card', args: { id: 'first' } },
  { cmd: 'conversation_markdown', args: { id: 'first' } }, { cmd: 'conversation_markdown', args: { id: 'work' } },
  { cmd: 'export_conversation', args: { id: 'first', words: { you: 'Você', auto: 'Auto', attachments: 'Anexos', files: 'Arquivos', view: 'Ver' } } },
  { cmd: 'search_messages', args: { query: 'rayleigh', area: 'chat' }, until: (ok) => ok?.ready },
  { cmd: 'search_messages', args: { query: 'price', area: 'project' } }, { cmd: 'search_messages', args: { query: 'nowhere to be found', area: 'chat' } },
  { cmd: 'prompt_history', args: { requestId: 'one', area: 'chat' } }, { cmd: 'prompt_history', args: { requestId: 'two', area: 'project', projectId: 'bakery', conversationId: 'work' } }, { cmd: 'prompt_history', args: { requestId: 'two', cancel: true, area: 'chat' } },
  { cmd: 'versions', args: { id: 'first' } }, { cmd: 'visual_answers', args: { id: 'first' } }, { cmd: 'visual_pieces', args: { id: 'first', messageId: 'a1' } },
  { cmd: 'tool_detail', args: { id: 'work', callId: 't1' } }, { cmd: 'tool_detail', args: { id: 'work', callId: 'none' }, either: true },
  { cmd: 'conversation_steps', by: 'work', args: { from: 2 } }, { cmd: 'conversation_steps', by: 'work', args: { from: 2, tool: 't1' } }, { cmd: 'conversation_steps', by: 'work', args: { from: 2, failedOnly: true, limit: 1 } },
  { cmd: 'conversation_steps', by: 'work', args: { id: 'child', from: 2 } }, { cmd: 'conversation_steps', by: 'work', args: { from: 0 }, bad: true }, { cmd: 'conversation_steps', args: { from: 2 }, bad: true },
  { cmd: 'conversation_command_results', by: 'work', args: {} }, { cmd: 'conversation_command_results', by: 'work', args: { id: 'child', runningOnly: true } },
  { cmd: 'request_deliveries', args: { id: 'work', request: 'w1' } }, { cmd: 'project_results', args: { projectId: 'bakery' } },
  { cmd: 'child_words', args: { id: 'work', callId: 't1' } }, { cmd: 'child_transcript', args: { id: 'work', callId: 't1', page: 0 }, either: true },
  { cmd: 'asides', args: { id: 'first' } }, { cmd: 'site_tabs', args: { id: 'first' } }, { cmd: 'site_pictures', args: { id: 'first' } }, { cmd: 'answer_pictures', args: { id: 'work' } }, { cmd: 'project_rooms', args: { id: 'work' } },
  { cmd: 'app_control_state', by: 'work' }, { cmd: 'app_control_open', by: 'work', args: { id: 'child' } }, { cmd: 'app_control_open', by: 'work', args: { id: 'first' }, bad: true },
  { cmd: 'background_commands' }, { cmd: 'background_commands', by: 'work' }, { cmd: 'commands', args: { id: 'first' } }, { cmd: 'commands', args: { vendor: 'claude' } },
  { cmd: 'storage_usage' }, { cmd: 'storage_choice' }, { cmd: 'storage_move' },
];

/** What 2.0 left after ordinary work, every small file of the data folder, and a chat with every field it has. */
const fixture = (name) => readFileSync(new URL(`../node/store/fixtures/${name}`, import.meta.url), 'utf8');
const left = Object.fromEntries(Object.entries(JSON.parse(fixture('folder-of-2.0.json'))).map(([name, text]) => {
  const here = text.replaceAll('C:\\\\world', '$world').replaceAll('C:/world', '$world');
  // The runner puts its own folder in the values, which in a text would be no JSON any more.
  return [`data/${name}`, name.endsWith('.json') ? JSON.parse(here) : here];
}));
const full = JSON.parse(fixture('chat-of-a-later-faber.json'));
const known = JSON.parse(JSON.stringify(full, (key, value) => (key === 'laterField' ? undefined : value)));
// What sends a message by itself as Faber opens would leave a turn at work: cases of their own play that.
for (const key of ['queued', 'followUps', 'keepGoing', 'waitingOn', 'pendingParentReport', 'projectStartPending', 'codexGoalIntent', 'goalFix']) delete known[key];
for (const message of known.messages) {
  // Worked out as a chat is shown, and never saved by either of them.
  delete message.needsYou;
  // No reply but the last is cut, and one that ended has no card open: 2.0 tidies those as it starts, the new engine as the chat
  // is opened. What a cut leaves is played by `break.mjs`.
  delete message.permissions;
  if (message.status === 'streaming') message.status = 'stopped';
  // Read again from its steps as the chat is loaded, by both of them: these made ones are in no step.
  delete message.commits;
}
const whole = { files: { ...left, ...SITE, [`data/conversations/${full.id}.json`]: known }, repos: ['site'] };
const everything = [
  // The folders of the projects are looked at after the start: the answer that has them is the one compared.
  { cmd: 'state', until: (ok) => ok?.projects?.every((project) => project.state) },
  ...['settings', 'projects', 'recents', 'notes_seen', 'conversations', 'local_models', 'global_memory_list'].map((cmd) => ({ cmd })),
  { cmd: 'open', args: { id: full.id } }, { cmd: 'results', args: { id: full.id } }, { cmd: 'site_tabs', args: { id: full.id } }, { cmd: 'rewind_points', args: { id: full.id }, either: true },
];
/** One day with one of them: something of every kind is changed. */
const day = (n) => [
  ...everything,
  { cmd: 'rename', args: { id: full.id, title: `Day ${n}` } },
  { cmd: 'pin', args: { id: full.id, on: n % 2 === 1 } },
  { cmd: 'save_settings', args: { patch: { userName: `Bia ${n}` } } },
  { cmd: 'save_environment', args: { name: `Day ${n}`, folders: ['$site'] }, either: true },
  { cmd: 'global_memory_add', args: { category: 'style', text: `Short answers on day ${n}.` }, either: true },
  { cmd: 'save_notes_seen', args: { id: 20 + n } },
];

export default [
  { name: 'days-in-turn', seed: whole, steps: [...day(1), { restart: true, engine: 'other' }, ...day(2), { restart: true, engine: 'other' }, ...day(3), { restart: true, engine: 'other' }, ...everything] },
  { name: 'read', seed, steps: reads },
  {
    name: 'change-and-reopen', seed,
    steps: [
      { cmd: 'open', args: { id: 'first' } },
      { cmd: 'rename', args: { id: 'first', title: 'The sky' } },
      { cmd: 'pin', args: { id: 'first', on: true } },
      { cmd: 'pin', args: { id: 'work', on: false } },
      { cmd: 'archive', args: { id: 'work', on: true } },
      { cmd: 'archive', args: { id: 'failed', on: false } },
      { cmd: 'save_settings', args: { patch: { userName: 'Bia' } } },
      { cmd: 'seen', args: { id: 'old-done' } },
      { cmd: 'show_damaged_conversation', args: { id: 'broken' }, either: true },
      { restart: true, engine: 'other' },
      { cmd: 'state' },
      ...ids.map((id) => ({ cmd: 'open', args: { id } })),
      { cmd: 'remove_damaged_conversation', args: { id: 'broken' }, either: true },
      { cmd: 'remove', args: { id: 'cut' } },
      { cmd: 'remove', args: { id: 'old-done' } },
      { restart: true, engine: 'other' },
      { cmd: 'state' },
      { cmd: 'conversations' },
    ],
  },
];
