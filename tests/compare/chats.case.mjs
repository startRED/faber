// Conversations and their groups, without an AI at work.
import { OLD_DATA } from './seeds.mjs';

const seed = { files: { 'data/conversations/first.json': OLD_DATA['data/conversations/first.json'], 'data/conversations/cut.json': OLD_DATA['data/conversations/cut.json'] } };
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

export default [
  {
    name: 'groups', seed,
    steps: [
      { cmd: 'create_chat_group', args: { name: 'Recipes' }, save: { g: 'id' } }, { cmd: 'create_chat_group', args: { name: '   ' }, bad: true }, { cmd: 'create_chat_group', args: { name: 'x'.repeat(400) }, either: true },
      { cmd: 'save_chat_group', args: { id: '$g', name: 'Breads', instructions: 'Answer with grams.' } }, { cmd: 'save_chat_group', args: { id: '$missing', name: 'x' }, bad: true },
      { cmd: 'add_chat_group_files', args: { id: '$g', files: [{ name: 'flour.txt', base64: Buffer.from('500 g').toString('base64') }, { name: '..\\evil.txt', base64: 'eA==' }] }, either: true },
      { cmd: 'add_chat_group_files', args: { id: '$g', files: [{ name: 'salt.txt', base64: Buffer.from('10 g').toString('base64') }] }, save: { file: 'files.0.id' } },
      { cmd: 'add_chat_group_files', args: { id: '$g', files: [{ name: 'bad.txt', base64: '***' }] }, bad: true },
      { cmd: 'move_chat_to_group', args: { conversationId: 'first', groupId: '$g' } }, { cmd: 'move_chat_to_group', args: { conversationId: '$missing', groupId: '$g' }, bad: true },
      { cmd: 'new_group_chat', args: { groupId: '$g' }, save: { n: 'id' } }, { cmd: 'open', args: { id: '$n' } }, { cmd: 'state' },
      { restart: true, engine: 'other' }, { cmd: 'state' },
      { cmd: 'remove_chat_group_file', args: { id: '$g', fileId: '$file' } }, { cmd: 'move_chat_to_group', args: { conversationId: 'first' } }, { cmd: 'remove_chat_group', args: { id: '$g' } }, { cmd: 'state' },
    ],
  },
  {
    name: 'keeping', seed,
    steps: [
      { cmd: 'open', args: { id: 'first' } },
      { cmd: 'rename', args: { id: 'first', title: '  A new\nname  ' } }, { cmd: 'rename', args: { id: 'first', title: '' } }, { cmd: 'pin', args: { id: 'first', on: true } }, { cmd: 'archive', args: { id: 'first', on: true } }, { cmd: 'state' },
      { cmd: 'archive', args: { id: 'first', on: false } }, { cmd: 'pin', args: { id: 'first', on: false } }, { cmd: 'archive', args: { id: '$missing', on: true }, either: true },
      { cmd: 'set_choice', args: { id: 'first', choice: { vendor: 'codex', effort: 'low' } } }, { cmd: 'set_choice', args: { id: 'first', choice: { vendor: 'nobody' } }, either: true },
      { cmd: 'set_access', args: { id: 'first', level: 'plan' } }, { cmd: 'set_access', args: { id: 'first', level: 'dontAsk' } }, { cmd: 'forget_grant', args: { id: 'first', tool: 'Bash' }, either: true },
      { cmd: 'keep_going', args: { id: 'first', on: true }, bad: true }, { cmd: 'keep_going', args: { id: 'first', on: false } }, { cmd: 'interrupt', args: { id: 'first' } }, { cmd: 'seen', args: { id: 'first' } },
      { cmd: 'sent_text', args: { id: 'first', text: '0'.repeat(64) }, either: true }, { cmd: 'parked_seen', args: { id: 'first', turnId: 'a2' }, either: true }, { cmd: 'clear_asides', args: { id: 'first' } }, { cmd: 'stop_aside', args: { asideId: 'x' } },
      { cmd: 'unfollow_pr', args: { id: 'first' } }, { cmd: 'context_parts', args: { id: 'first' } }, { cmd: 'remove_queued', args: { id: 'first', turnId: 'x' } }, { cmd: 'close_chat', args: { id: 'first' } },
      { cmd: 'save_piece_value', args: { id: 'first', messageId: 'a1', block: 0, value: { a: 1 } }, either: true }, { cmd: 'pr_view', args: { id: 'first', fresh: false }, either: true },
      { cmd: 'branch_here', args: { conversationId: 'first', messageId: 'a1' }, save: { b: '' } }, { cmd: 'open', args: { id: '$b' } }, { cmd: 'versions', args: { id: 'first' } },
      { cmd: 'wait_turn', args: { id: 'cut', turnId: 'x2' }, either: true }, { cmd: 'move_turn', args: { id: 'cut', turnId: 'x2' }, either: true }, { cmd: 'open', args: { id: 'cut' } },
      { cmd: 'remove', args: { id: '$b' } }, { cmd: 'remove', args: { id: '$missing' }, either: true }, { cmd: 'state' },
    ],
  },
  {
    name: 'folders-and-files', seed: { files: { ...seed.files, 'work/note.txt': 'one\ntwo\nthree\n', 'work/pic.png': 'not a picture', 'work/deep/a.md': '# A' } },
    steps: [
      { cmd: 'chat_folder', args: { id: 'first', scratch: true }, bad: true }, { cmd: 'chat_folder', args: { scratch: true } }, { cmd: 'chat_folder', args: { scratch: false, path: '$world\\work' }, save: { c: 'id' } }, { cmd: 'chat_folder', args: { scratch: false }, bad: true },
      { cmd: 'chat_folder', args: { scratch: false, path: '$world\\nothing' }, bad: true }, { cmd: 'chat_folder', args: { scratch: false, path: '$home' }, either: true },
      { cmd: 'read_file_at', args: { id: '$c', path: 'note.txt:2' } }, { cmd: 'read_file_at', args: { id: '$c', path: '..\\data\\settings.json' } }, { cmd: 'read_file_at', args: { id: '$c', path: 'none.txt' } },
      { cmd: 'read_image', args: { id: '$c', path: 'pic.png' } }, { cmd: 'read_image', args: { id: '$c', path: 'note.txt' } }, { cmd: 'show_file', args: { id: '$c', path: 'note.txt' } }, { cmd: 'show_file', args: { id: '$c', path: 'none.txt' } },
      { cmd: 'save_file', args: { id: '$c', path: 'note.txt' }, either: true }, { cmd: 'save_file', args: { id: 'first', path: 'none.txt' } },
      { cmd: 'mentions', args: { id: '$c', query: 'a' } }, { cmd: 'mentions', args: { id: '$c', query: '' } }, { cmd: 'mentions', args: { query: 'x' } },
      { cmd: 'media_enter', args: { id: '$c' }, save: { lease: '' }, skip: 'a random token' }, { cmd: 'media_grant', args: { id: '$c', path: 'pic.png' }, either: true, skip: 'a random token' }, { cmd: 'media_grant', args: { id: '$c', path: 'note.txt' }, bad: true },
      { cmd: 'media_grant_web', args: { id: '$c', url: 'http://example.com/a.png' }, bad: true }, { cmd: 'media_release', args: { lease: '$lease', url: 'x' } }, { cmd: 'media_leave', args: { lease: '$lease' } },
      { cmd: 'site_picture', args: { id: '$c', call: 'x' } }, { cmd: 'tool_image', args: { id: '$c', call: 'x', n: 0, pages: 1, bytes: 3, hash: 'x' } }, { cmd: 'recents' }, { cmd: 'open', args: { id: '$c' } },
    ],
  },
  {
    name: 'temporary',
    steps: [{ cmd: 'start_temporary_chat', save: { t: '' } }, { cmd: 'open', args: { id: '$t' } }, { cmd: 'state' }, { cmd: 'close_chat', args: { id: '$t' } }, { cmd: 'open', args: { id: '$t' } }, { cmd: 'state' }],
  },
  {
    name: 'no-account',
    steps: [
      { cmd: 'send', args: { req: { area: 'chat', text: 'Hi', choice: { vendor: 'claude' } } }, bad: true }, { cmd: 'send', args: { req: { area: 'chat', text: 'Hi', choice: { vendor: 'auto' } } }, bad: true }, { cmd: 'send', args: { req: { area: 'chat', text: '', choice: { vendor: 'claude' } } }, bad: true },
      { cmd: 'warm', args: { req: { area: 'chat', choice: { vendor: 'claude' } } } }, { cmd: 'route_draft', args: { req: { area: 'chat', choice: { vendor: 'auto' } }, text: 'Hello there, how are you today?' } },
      { cmd: 'send', args: { req: { area: 'chat', text: 'With a picture', images: [{ mediaType: 'image/png', base64: PNG }], choice: { vendor: 'claude' } } }, bad: true },
      ...['claude', 'codex', 'antigravity', 'nobody'].map((vendor) => ({ cmd: 'setup_check', args: { vendor }, either: true })), { cmd: 'setup_sign_in', args: { vendor: 'claude' }, bad: true }, { cmd: 'setup_install', args: { vendor: 'nobody' }, bad: true }, { cmd: 'state' },
    ],
  },
];
