// Projects, without an AI at work.
import { OLD_DATA, PROJECT, SITE } from './seeds.mjs';

const old = (...names) => Object.fromEntries(names.map((name) => [`data/conversations/${name}.json`, OLD_DATA[`data/conversations/${name}.json`]]));
const SKILL = '---\nname: loaves\ndescription: How this bakery counts loaves.\n---\n\nCount them twice.\n';
const known = { files: { ...SITE, 'data/projects.json': [PROJECT] }, repos: ['site'] };
const COPY = 'data/copies/copied';
const PRICE = 'export const price = (loaves) => loaves * 5;\n';
const p = (cmd, args = {}, more = {}) => ({ cmd, args: { projectId: 'bakery', ...args }, ...more });
const either = { either: true };
const bad = { bad: true };
const lesson = (id, state, more = {}) => ({ id, topic: 'tests', when: `changing ${id}`, how: ['run node --test'], say: `Faber will test ${id}.`, state, checked: { kind: 'command', value: 'node --test' }, conversation: 'work', at: 1700000000000, ...more });

export default [
  {
    name: 'open-and-remove', seed: { files: { ...SITE, 'plain/a.txt': 'a', 'other/README.md': '# Other' }, repos: ['site', 'other'] },
    steps: [
      { cmd: 'open_folders', args: { paths: ['$world\\site'] }, save: { p: (all) => [all].flat()[0]?.id ?? all?.projects?.[0]?.id ?? '' } }, { cmd: 'projects', save: { p: '0.id' } }, { cmd: 'open_folders', args: { paths: ['$world\\plain', '$world\\nothing'] }, ...either },
      { cmd: 'open_folders', args: { paths: [] }, ...either }, { cmd: 'open_folders', args: { paths: ['$world\\other'] } }, { cmd: 'projects' }, { cmd: 'recents' },
      { cmd: 'forget_recent', args: { path: '$world\\plain' } }, { cmd: 'save_environment', args: { name: 'Both', folders: ['$world\\site', '$world\\other'] }, save: { e: (made) => made?.id ?? made?.environments?.[0]?.id ?? '' } }, { cmd: 'save_environment', args: { name: '', folders: [] }, ...either },
      { cmd: 'recents', save: { e: 'environments.0.id' } }, { cmd: 'start_environment', args: { id: '$e' } }, { cmd: 'show_project', args: { id: '$p' } }, { cmd: 'repoint_project', args: { id: '$p', path: '$world\\plain' }, ...bad }, { git: ['clone', '-q', '$world\\site', '$world\\moved'] }, { cmd: 'repoint_project', args: { id: '$p', path: '$world\\moved' }, ...either }, { cmd: 'repoint_project', args: { id: '$p', path: '$world\\none' }, ...bad },
      { cmd: 'add_project' }, { cmd: 'state' }, { restart: true, engine: 'other' }, { cmd: 'state' }, { cmd: 'forget_environment', args: { id: '$e' } }, { cmd: 'remove_project', args: { id: '$p' } }, { cmd: 'projects' }, { cmd: 'recents' },
    ],
  },
  {
    name: 'choices', seed: known,
    steps: [
      p('project_copies', { on: true }), p('project_copies', { on: false }), p('project_starts', { starts: { choice: { vendor: 'claude', model: 'opus' }, access: 'plan' } }), p('project_starts'),
      p('project_pause', { paused: true }), p('project_pause', { paused: false }), p('project_limits', { limits: { maxConcurrent: 2, proposeBeforeStart: true, maxPendingReviews: 3, requirePublishApproval: true } }), p('project_limits', { limits: { maxConcurrent: 0 } }, either),
      p('project_limits', { rules: 'Propose before starting.\nRun at most 2 threads at a time\nhold at 4 pending reviews\nAsk before publishing' }), p('project_limits', { rules: 'Be kind.' }, bad), p('project_limits', {}, bad),
      p('project_proof_confirm', { commands: ['npm test'], setup: [], declared: ['npm test'] }), p('project_proof'),
      p('project_goals'), p('project_goal_add', { words: 'The tests pass', check: 'npm test' }, { save: { goal: 'goals.0.id' } }), p('project_goal_add', { words: '', check: '' }, bad), p('project_goal_add_crashes', { words: 'No crashes' }, either),
      p('project_goals_auto', { on: true }, either), p('project_goals_auto', { on: false }), p('project_goal_resume', { goalId: '$goal' }, either), p('project_goals'), { restart: true, engine: 'other' }, p('project_goals'), p('project_goal_remove', { goalId: '$goal' }), p('project_goal_remove', { goalId: 'none' }, either),
      p('project_proof_confirm', { commands: ['node --test'], setup: [], declared: [] }, bad), p('project_proof_confirm', { commands: ['node --test test'], setup: [], declared: ['npm test'] }), { write: { 'site/package.json': '{"scripts":{"test":"node --test","lint":"node -e 0"}}' } }, p('project_proof'), p('project_proof_confirm', { commands: [], setup: [], declared: [] }, either),
      p('project_results'), { cmd: 'project_rooms', args: { id: '$missing' } }, { cmd: 'state' },
    ],
  },
  {
    name: 'what-the-ai-is-told', slow: 2,
    seed: {
      files: {
        ...known.files, 'site/CLAUDE.md': '# Rules\n\n- Run the tests.\n- Keep paths local.\n', 'site/AGENTS.md': 'Use grams.\n', 'site/.faber/taste.md': '# Taste\n\n- Warm colours.\n',
        'site/.claude/skills/loaves/SKILL.md': SKILL, 'site/.agents/skills/ovens/SKILL.md': SKILL.replaceAll('loaves', 'ovens'), 'site/.claude/settings.json': { permissions: { allow: ['Bash(npm test)'], deny: ['Read(.env)'] }, hooks: {} },
        'site/.mcp.json': { mcpServers: { docs: { command: 'node', args: ['docs.js'] }, web: { type: 'http', url: 'http://127.0.0.1:9/mcp' } } },
        ...old('work'), 'data/faber-trust/lessons.json': { bakery: [lesson('prices', 'kept'), lesson('signs', 'asked'), lesson('doors', 'off')] },
      },
      repos: ['site'],
    },
    steps: [
      p('project_memory', {}, { save: { file: 'files.0' } }),
      p('edit_project_memory', { edit: (saved) => ({ path: saved.file.path, revision: saved.file.revision, start: saved.file.entries?.[0]?.start ?? 0, end: saved.file.entries?.[0]?.end ?? 0, text: '- Run every test.' }) }, either),
      p('edit_project_memory', { edit: (saved) => ({ path: saved.file.path, revision: 'old', start: 0, end: 1, text: null }) }, bad), p('project_memory'),
      p('project_skills'), p('set_project_skill', { name: 'loaves', on: false }, either), p('set_project_skill', { name: 'loaves', on: true }, either), p('set_project_skill', { name: 'none', on: true }, either), p('remove_project_skill', { name: 'ovens' }, either), p('remove_project_skill', { name: '../..' }, either), p('project_skills'),
      p('project_settings', {}, { save: { rev: (view) => view?.revision ?? view?.rules?.revision ?? 'none' } }), p('trust_project_rules', { revision: '$rev' }, either), p('trust_project_rules', { revision: 'nope' }, either), p('project_settings', { conversationId: 'work' }),
      p('project_lessons'), p('change_lesson', { id: 'signs', change: { state: 'kept' } }), p('change_lesson', { id: 'prices', change: { state: 'off' } }), p('change_lesson', { id: 'doors', change: { when: 'opening doors', how: ['knock'], say: 'Faber knocks.' } }), p('change_lesson', { id: 'none', change: { state: 'gone' } }, bad),
      { cmd: 'answer_lesson', args: { id: 'work', lessonId: 'signs', keep: false }, ...either }, { cmd: 'learn_from_answer', args: { id: 'work', messageId: 'w2' }, ...either }, p('project_lessons'),
      p('mcp_servers'), p('set_mcp_server', { name: 'docs', enabled: false }, bad), p('set_mcp_server', { name: 'faber-chrome-devtools', enabled: false }, either), p('mcp_servers'), p('set_mcp_server', { name: 'none', enabled: false }, either), p('tools_inventory'), { cmd: 'commands', args: { vendor: 'claude' } }, { cmd: 'commands', args: { id: 'work' } },
      p('mentions', { query: 'pri' }), p('mentions', { query: 'src/' }), p('mentions', { query: '' }), { cmd: 'context_parts', args: { id: 'work' } }, p('cli_sessions'), { cmd: 'project_rooms', args: { id: 'work' } },
      { restart: true, engine: 'other' }, p('project_lessons'), p('project_skills'), p('mcp_servers'), { cmd: 'state' },
    ],
  },
  {
    name: 'files-changed', slow: 3,
    seed: { files: { ...known.files, ...old('work'), 'data/conversations/copied.json': { ...OLD_DATA['data/conversations/work.json'], id: 'copied', title: 'Dearer bread', copy: { path: '$world\\data\\copies\\copied', branch: 'faber/dearer', root: '$world\\site', base: 'refs/heads/main' } } }, repos: ['site'] },
    steps: [
      { git: ['worktree', 'add', '-q', '-b', 'faber/dearer', '$world\\data\\copies\\copied'] }, { cmd: 'changes', args: { id: 'work' } }, { cmd: 'changes', args: { id: 'copied' } }, { cmd: 'commit_files', args: { id: 'work' }, ...bad },
      { write: { [`${COPY}/src/price.js`]: PRICE, [`${COPY}/new file.txt`]: 'new\n', [`${COPY}/pão.txt`]: 'pão\n', [`${COPY}/logo.png`]: 'PNG\u0000\u0001', 'site/index.html': 'the person’s own change\n' } }, { remove: `${COPY}/README.md` },
      { cmd: 'changes', args: { id: 'copied' } }, ...['src/price.js', 'new file.txt', 'pão.txt', 'README.md', 'logo.png', '..\\x', '.env'].map((path) => ({ cmd: 'change_patch', args: { id: 'copied', path } })),
      { cmd: 'answer_changes', args: { id: 'copied', messageId: 'w2', offset: 0 }, ...either }, { cmd: 'answer_change_patch', args: { id: 'copied', messageId: 'w2', path: 'src/price.js', offset: 0 }, ...either },
      { cmd: 'commit_files', args: { id: 'copied' } }, { cmd: 'commit_local', args: { id: 'copied', paths: [], message: 'nothing' }, ...bad }, { cmd: 'commit_local', args: { id: 'copied', paths: ['src/price.js'], message: '' }, ...bad }, { cmd: 'commit_local', args: { id: 'copied', paths: ['src/price.js', 'README.md'], message: 'feat: dearer bread' } }, { cmd: 'commit_local', args: { id: 'copied', paths: ['none.txt'], message: 'x' }, ...bad },
      { cmd: 'commit_files', args: { id: 'copied' } }, { git: ['commit', '-q', '-am', 'the person commits'] }, { cmd: 'changes', args: { id: 'copied' } }, { cmd: 'open', args: { id: 'copied' } },
      { cmd: 'rewind_points', args: { id: 'work' } }, { cmd: 'rewind_redos', args: { id: 'work' } }, { cmd: 'rewind_recover', args: { id: 'work' }, ...either }, { cmd: 'read_file_at', args: { id: 'copied', path: 'src/price.js:1' } }, { cmd: 'read_file_at', args: { id: 'work', path: '.env' } }, { cmd: 'pr_view', args: { id: 'copied', fresh: false }, ...either }, { cmd: 'pr_merge', args: { id: 'copied', head: 'x', method: 'squash' }, ...bad },
      { cmd: 'project_rooms', args: { id: 'copied' } }, { cmd: 'mentions', args: { id: 'copied', query: 'pri' } }, { cmd: 'remove', args: { id: 'copied' }, ...either }, { cmd: 'remove', args: { id: 'copied', discard: true } }, { gone: 'data/copies/copied' }, { gone: 'data/copies/.removing-copied' }, { cmd: 'state' },
    ],
  },
  {
    name: 'reading', seed: { files: { ...SITE, ...OLD_DATA }, repos: ['site'] },
    steps: [
      { cmd: 'start_card', args: { id: 'work' } }, { cmd: 'messages_before', args: { id: 'first', messageId: 'a2' } }, { cmd: 'conversations', args: {} }, { cmd: 'conversations', args: { projectId: 'bakery', limit: 1 } }, { cmd: 'conversations', args: { family: 'work', archived: true } }, { cmd: 'conversations', args: { query: 'sky' } },
      { cmd: 'conversation', args: { id: 'work', last: 1 } }, { cmd: 'conversation', args: { id: 'first', from: 1, limit: 2 } }, { cmd: 'conversation_headers', args: { id: 'first', role: 'assistant' } }, { cmd: 'conversation_steps', args: { id: 'work', from: 0 }, ...bad }, { cmd: 'conversation_steps', by: 'work', args: { from: 0 }, ...bad }, ...[{ from: 1 }, { from: 1, offset: 1 }, { from: 1, failedOnly: true }, { from: 2, tool: 't2' }, { from: 2, offset: 1, limit: 1 }, { id: 'child', from: 1 }].map((args) => ({ cmd: 'conversation_steps', by: 'work', args })),
      { cmd: 'conversation_command_results', args: { id: 'work', limit: 3 }, ...bad }, { cmd: 'conversation_command_results', by: 'work', args: { limit: 3 } }, { cmd: 'tool_detail', args: { id: 'work', callId: 't1' } }, { cmd: 'tool_detail', args: { id: 'work', callId: 'zz' }, ...either }, { cmd: 'results', args: { id: 'work' } }, { cmd: 'search_messages', args: { query: 'rayleigh', area: 'chat' }, until: (ok) => ok?.ready }, { cmd: 'search_messages', args: { query: 'preco price', area: 'project' } }, { cmd: 'search_messages', args: { query: '', area: 'chat' } },
      { cmd: 'prompt_history', args: { requestId: 'r1', area: 'chat' } }, { cmd: 'prompt_history', args: { requestId: 'r2', area: 'project', projectId: 'bakery' } }, { cmd: 'prompt_history', args: { requestId: 'r3', cancel: true, area: 'chat' } },
      { cmd: 'conversation_markdown', args: { id: 'work' } }, { cmd: 'export_conversation', args: { id: 'first', words: { you: 'You', auto: 'Auto', attachments: 'Attachments', files: 'Files', view: 'View' } } }, { cmd: 'visual_pieces', args: { id: 'first', messageId: 'a1' } }, { cmd: 'visual_answers', args: { id: 'first' } }, { cmd: 'answer_pictures', args: { id: 'work' } }, { cmd: 'site_pictures', args: { id: 'work' } }, { cmd: 'site_tabs', args: { id: 'work' } },
      { cmd: 'child_words', args: { id: 'work', callId: 't1' }, ...either }, { cmd: 'child_transcript', args: { id: 'work', callId: 't1', page: 0 }, ...either }, { cmd: 'mcp_app', args: { id: 'work', callId: 't1' }, ...either }, { cmd: 'mcp_app_check', args: { id: 'work', callId: 't1' }, ...either }, { cmd: 'background_commands' }, { cmd: 'asides', args: { id: 'work' } }, { cmd: 'request_deliveries', args: { id: 'work', request: 'w1' } }, p('project_results'), { cmd: 'versions', args: { id: 'first' } }, { cmd: 'app_control_open', args: { id: 'work' }, ...either }, { cmd: 'app_control_state', args: {}, ...either },
      { cmd: 'show_damaged_conversation', args: { id: 'broken' } }, { cmd: 'remove_damaged_conversation', args: { id: 'broken' } }, { cmd: 'remove_damaged_conversation', args: { id: 'first' }, ...either }, { cmd: 'open', args: { id: 'first' } }, { cmd: 'move_to_project', args: { id: 'first', projectId: 'bakery' }, ...either }, { cmd: 'move_to_project', args: { id: 'cut', projectId: '$missing' }, ...bad }, { cmd: 'storage_usage', until: (usage) => !usage?.counting },
    ],
  },
  {
    name: 'tools', seed: { files: { ...known.files, ...old('work'), 'models/tiny.gguf': 'GGUF not a model' }, repos: ['site'] },
    steps: [
      { cmd: 'tools_list' }, { cmd: 'tools_search', args: { query: 'playwright' }, ...bad }, { cmd: 'tools_inventory', args: {} }, { cmd: 'tools_in_use', args: { id: 'playwright' }, ...either }, { cmd: 'tools_clear_removed' }, { cmd: 'tools_restore', args: { id: 'playwright' }, ...either }, { cmd: 'tools_set_enabled', args: { id: 'playwright', enabled: false }, ...either }, { cmd: 'tools_remove', args: { id: 'playwright' }, ...either }, { cmd: 'tools_prepare_replacement', args: { id: 'playwright' }, ...either },
      { cmd: 'save_own_mcp_server', args: { server: { name: 'notes', command: 'node', args: ['notes.js'], env: { TOKEN: 'abc' } }, edit: false } }, { cmd: 'save_own_mcp_server', args: { server: { name: 'web', url: 'https://example.com/mcp', headers: { Authorization: 'x' } }, edit: false } }, { cmd: 'save_own_mcp_server', args: { server: { name: 'notes', command: 'node' }, edit: false }, ...bad }, { cmd: 'save_own_mcp_server', args: { server: { name: 'bad name!', command: '' }, edit: false }, ...bad }, { cmd: 'save_own_mcp_server', args: { server: { name: 'odd', url: 'ftp://x' }, edit: false }, ...bad },
      { cmd: 'own_mcp_servers', args: {} }, { cmd: 'own_mcp_servers', args: { projectId: 'bakery' } }, p('set_mcp_server', { name: 'own-notes', enabled: false }), { cmd: 'own_mcp_servers', args: { projectId: 'bakery' } }, { restart: true, engine: 'other' }, { cmd: 'own_mcp_servers', args: {} }, { cmd: 'remove_own_mcp_server', args: { name: 'web' } }, { cmd: 'remove_own_mcp_server', args: { name: 'none' }, ...either },
      { cmd: 'local_models' }, { cmd: 'add_local_model', args: { path: '$world\\models\\tiny.gguf' }, ...either }, { cmd: 'add_local_model', args: { path: '$world\\none.gguf' }, ...bad }, { cmd: 'add_local_model', args: {} , ...either }, { cmd: 'save_local_model', args: { model: { id: 'none', name: 'x', file: '$world\\models\\tiny.gguf', context: 65536, parallel: 1 } }, ...either }, { cmd: 'remove_local_model', args: { id: 'none' }, ...either }, { cmd: 'local_use', skip: 'the memory in use on this PC' }, { cmd: 'stop_local_model' }, { cmd: 'choose_local_folder', ...either }, { cmd: 'choose_local_engine', args: { found: true }, ...either }, { cmd: 'local_download', args: { id: 'none', action: 'cancel' }, ...either }, { cmd: 'local_models' },
      { cmd: 'dictation_status', args: { appLanguage: 'en' } }, { cmd: 'dictation_start', args: { appLanguage: 'en', hints: [] }, ...either }, { cmd: 'dictation_piece', args: { session: 'x', seq: 0, pcm: '' }, ...either }, { cmd: 'dictation_end', args: { session: 'x', release: false }, ...either }, { cmd: 'dictation_model_remove', args: { id: 'none' }, ...either },
    ],
  },
];
