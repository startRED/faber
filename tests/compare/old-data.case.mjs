// Data written by earlier versions: read in every way there is, then changed, then opened again.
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

export default [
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
