// What is left: the app command, the terminal, waits, helpers, moves between projects and answers with values.
import { createHash } from 'node:crypto';
import { OLD_DATA, PROJECT, SITE } from './seeds.mjs';

const SKY = 'In one sentence: why is the sky blue?';
const both = ['claude', 'codex'];
const old = (...names) => Object.fromEntries(names.map((name) => [`data/conversations/${name}.json`, OLD_DATA[`data/conversations/${name}.json`]]));
const SHOP = { id: 'shop', name: 'Shop', path: '$world\\shop', separateCopies: false };
const known = { files: { ...SITE, 'shop/README.md': '# Shop\n', 'data/projects.json': [PROJECT, SHOP], ...old('first', 'cut', 'work', 'child', 'failed') }, repos: ['site', 'shop'] };
/** The same, without the conversation that goes on by itself when Faber opens and takes a recording and quota with it. */
const calm = { ...known, files: Object.fromEntries(Object.entries(known.files).filter(([name]) => !name.endsWith('/cut.json'))) };
const paid = both.map((vendor) => ({ cmd: 'setup_check', args: { vendor } }));
const any = { use: { claude: { file: 'claude/chat.jsonl', any: true }, codex: { file: 'codex/chat.jsonl', any: true } } };
const either = { either: true };
const ended = (view) => view.messages.at(-1).status === 'done';
const bad = { bad: true };
const work = (cmd, args = {}, more = {}) => ({ cmd, args: { id: 'work', ...args }, ...more });
const HELP = 'Call the helper tool once with title "Check" and brief "What is the answer?". Then tell me in one line what it said.';
const helped = (view) => view.messages.flatMap((message) => message.tools ?? []).find((tool) => /helper/i.test(tool.name))?.id;
/** A turn that stopped because the subscription had nothing left, saved by an earlier run. */
const OUT = (id) => ({ id, title: 'Out of quota', area: 'chat', createdAt: 1700000000000, updatedAt: 1700000001000, choice: { vendor: 'claude' }, messages: [{ id: `${id}-q`, role: 'user', text: SKY, at: 1700000000000 }, { id: `${id}-a`, role: 'assistant', text: '', at: 1700000001000, status: 'error', error: 'error.quotaOut', vendor: 'claude', model: 'claude-haiku-5-5' }] });
/** A task the AI left for later, with the mark of the file Faber wrote it to. */
const LEFT = '# Say the price in the page\n\nDepends: none\n\nThe page shows the price.\n';
const left = (title, file, text = LEFT) => ({ title, file: `.faber/tasks/${file}`, revision: createHash('sha256').update(text).digest('hex') });
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const HEAD = 'c'.repeat(40);
const check = (name, conclusion) => ({ __typename: 'CheckRun', name, status: conclusion ? 'COMPLETED' : 'IN_PROGRESS', conclusion: conclusion ?? '', startedAt: '2026-01-02T03:04:05Z', completedAt: conclusion ? '2026-01-02T03:05:35Z' : '0001-01-01T00:00:00Z', detailsUrl: 'https://github.com/ana/bakery/actions/runs/1' });
/** A pull request as GitHub's command line gives it. */
const pull = (more = {}) => ({
  number: 7, url: 'https://github.com/ana/bakery/pull/7', isDraft: false, state: 'OPEN', headRefName: 'faber/price', headRefOid: HEAD, baseRefName: 'main', isCrossRepository: false, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN',
  title: 'Say  the\tprice', body: 'The page **shows** it.\r\n\u0007\nMore.', commits: [{ oid: HEAD }], changedFiles: 2, additions: 5, deletions: 1,
  statusCheckRollup: [check('build', 'SUCCESS'), { __typename: 'StatusContext', context: 'lint', state: 'SUCCESS', targetUrl: 'http://not.safe/1' }],
  comments: [{ author: { login: 'bia' }, body: 'Looks good.', createdAt: '2026-01-02T04:00:00Z' }, { author: null, body: '  ', createdAt: '2026-01-02T04:01:00Z' }], reviews: [{ author: { login: 'caio' }, body: 'One doubt.', submittedAt: '2026-01-02T03:30:00Z', state: 'COMMENTED' }], ...more,
});
const REPOSITORY = { mergeCommitAllowed: false, squashMergeAllowed: true, rebaseMergeAllowed: true };
const view = (fresh, more) => work('pr_view', { fresh }, more);
const merge = (head, method, more) => work('pr_merge', { head, method }, more);
const SERVER = "require('node:http').createServer((_, answer) => answer.end('ok')).listen(0, '127.0.0.1', function () { console.log('http://127.0.0.1:' + this.address().port); });\n";

export default [
  {
    name: 'moves-and-waits', clis: both, seed: known,
    // The cut reply goes on by itself first: a conversation at work is not moved.
    steps: [...paid, any, { idle: true }, { cmd: 'move_to_project', args: { id: 'cut', projectId: 'shop' } }, { idle: true }, { cmd: 'open', args: { id: 'cut' } }, { cmd: 'move_to_project', args: { id: 'first', projectId: 'shop' }, ...bad },
      { cmd: 'continue_project_summary', args: { sourceId: 'work', sourceMessage: 'w2', projectId: 'shop', summary: 'The price was wrong and is now right.', choice: { vendor: 'claude' } }, save: { c: '' } }, { titled: '$c' },
      { cmd: 'pick_up', args: { projectId: 'shop', session: { vendor: 'claude', id: 'c5b9834c-dfc7-4086-beed-2212be93b723', title: 'From a terminal', updatedAt: 1700000000000 } }, ...either }, { idle: true },
      work('follow_up', { file: 'src/price.js', dismiss: true }, either), work('wake_wait', { since: 1, until: 2 }, either), work('approve_credits', { turnId: 'w2', vendor: 'claude' }, either), work('parked_seen', { turnId: 'w2' }, either),
      { cmd: 'archive', by: 'work', args: { id: 'child', on: true }, ...either }, { cmd: 'pin', by: 'work', args: { id: 'child', on: true }, ...either }, { cmd: 'message_conversation', by: 'work', args: { id: 'child', message: 'Look again.' }, ...either }, { idle: true }, { cmd: 'open', args: { id: 'child' } }, { cmd: 'state' }],
  },
  {
    name: 'pull-request',
    seed: {
      files: {
        ...calm.files, 'github/pull.json': pull(), 'github/repository.json': REPOSITORY,
        // Only a chat of the past week goes on being followed at the start.
        'data/conversations/work.json': { ...OLD_DATA['data/conversations/work.json'], updatedAt: 4102444800000, messages: OLD_DATA['data/conversations/work.json'].messages.map((message) => (message.id === 'w2' ? { ...message, follow: { repo: 'ana/bakery', number: 7, url: 'https://github.com/ana/bakery/pull/7', state: 'pending', since: 1700000101000 } } : message)) },
      },
      programs: { 'fake/bin/gh.exe': 'tests/compare/programs/gh.mjs' }, repos: ['site', 'shop'],
    },
    // Read, refused for each reason it may be, refused by GitHub, then merged: the line in the chat ends and the chat is put away.
    steps: [view(false), { cmd: 'pr_view', args: { id: 'child', fresh: true }, ...bad },
      ...[{ statusCheckRollup: [check('build', 'FAILURE'), check('lint')] }, { statusCheckRollup: [check('lint')] }, { statusCheckRollup: [] }, { isDraft: true }, { mergeable: 'CONFLICTING' }, { mergeable: 'UNKNOWN' }, { mergeStateStatus: 'BEHIND' }, { mergeStateStatus: 'BLOCKED' }, { state: 'CLOSED' }].flatMap((more) => [{ write: { 'github/pull.json': pull(more) } }, view(true)]),
      merge(HEAD, 'squash', bad), { write: { 'github/pull.json': pull({ number: 8 }) } }, view(true, bad), { write: { 'github/pull.json': 'not what it says' } }, view(true, bad),
      { write: { 'github/pull.json': pull(), 'github/repository.json': {} } }, view(true), { write: { 'github/repository.json': 'no' } }, view(true), { write: { 'github/repository.json': REPOSITORY } }, view(true),
      merge('d'.repeat(40), 'squash', bad), merge(HEAD, 'merge', bad), { write: { 'github/refusal.txt': 'GraphQL: Base branch\nwas modified.\n' } }, merge(HEAD, 'squash', bad), { remove: 'github/refusal.txt' }, merge(HEAD, 'squash'),
      work('open', {}, { until: (view) => view.messages.some((message) => message.follow?.state === 'merged') }), view(false), view(true), { cmd: 'conversations', args: { archived: true } }],
  },
  {
    name: 'app-command', seed: { ...calm, files: { ...calm.files, 'site/serve.cjs': SERVER, 'site/package.json': '{"name":"bakery","scripts":{"dev":"node serve.cjs"}}\n' } },
    steps: [work('run_app_status'), work('run_app_start', {}, { save: { seen: 'seen' } }), work('run_app_confirm', { seen: 'something else' }, either), work('run_app_confirm', { seen: '$seen' }, either), work('run_app_status', {}, { until: (view) => view.phase !== 'starting' }), work('run_app_output', {}, either), work('run_app_stop', {}, either), work('run_app_status', {}, { until: (view) => view.phase !== 'stopping' }), { cmd: 'project_proof', args: { projectId: 'bakery' } }],
  },
  {
    name: 'terminal', seed: known,
    steps: [work('terminal_status'), work('terminal_resize', { cols: 80, rows: 24 }, either), work('terminal_open', { cols: 80, rows: 24 }, { either: true, skip: 'what the shell printed so far' }), work('terminal_status'), work('terminal_write', { data: 'exit\r' }), work('terminal_resize', { cols: 100, rows: 30 }, either), work('terminal_detach'), work('terminal_close'), work('terminal_status'), work('open_terminal', {}, either)],
  },
  ...['tell', 'stop'].map((what) => ({
    name: `helper-${what}`, slow: 2, clis: both, seed: calm,
    steps: [...paid, { use: { claude: 'claude/helper-call.jsonl', codex: { file: 'codex/helper-told.jsonl', any: true, hold: what === 'stop' } } }, { cmd: 'send', args: { req: { area: 'project', projectId: 'bakery', text: HELP, choice: { vendor: 'claude' } } }, save: { c: '' } },
      { cmd: 'open', args: { id: '$c' }, until: helped, save: { call: helped }, skip: 'read while the helper works' }, { cmd: 'child_words', args: { id: '$c', callId: '$call' }, skip: 'read while the helper works' }, { cmd: 'tell_helper', args: { id: '$c', callId: '$call', text: '' }, ...bad },
      ...(what === 'stop' ? [{ held: true }, { cmd: 'stop_helper', args: { id: '$c', callId: '$call' } }, { release: true }] : [{ cmd: 'tell_helper', args: { id: '$c', callId: '$call', text: 'Also say whether retries above 5 would be risky.' }, ...either }]),
      { titled: '$c' }, { cmd: 'open', args: { id: '$c' } }, { cmd: 'child_transcript', args: { id: '$c', callId: '$call', page: 0 }, ...either }, { cmd: 'stop_helper', args: { id: '$c', callId: '$call' }, ...bad }, work('stop_helper', { callId: 't1' }, bad)],
  })),
  {
    name: 'background', clis: both, seed: calm,
    steps: [{ use: { claude: 'claude/background-command-own-turn.jsonl' } }, { cmd: 'send', args: { req: { area: 'project', projectId: 'bakery', text: 'Use the Bash tool with run_in_background true to run exactly: sleep 8 && echo finished. Then answer only "started" and end your turn. Do not wait for it.', choice: { vendor: 'claude' } } }, save: { c: '' } }, { held: true },
      { cmd: 'background_commands', until: (list) => list.items.length, save: { job: 'items.0.id' } }, { cmd: 'conversation_command_results', by: '$c', args: { runningOnly: true }, ...either }, { cmd: 'stop_background', args: { id: '$job' }, ...either }, { release: true }, { titled: '$c' }, { cmd: 'background_commands' }, { cmd: 'open', args: { id: '$c' } }],
  },
  {
    name: 'quota-out', clis: both, seed: { files: { ...calm.files, 'fake/use.json': { claude: { file: 'claude/chat.jsonl', any: true, credits: true }, codex: any.use.codex }, ...Object.fromEntries(['wait', 'move', 'pay'].map((id) => [`data/conversations/${id}.json`, OUT(id)])) }, repos: ['site', 'shop'] },
    steps: [...paid, { cmd: 'open', args: { id: 'pay' } }, { cmd: 'approve_credits', args: { id: 'pay', turnId: 'pay-a', vendor: 'codex' }, ...bad }, { cmd: 'approve_credits', args: { id: 'pay', turnId: 'pay-a', vendor: 'claude' } }, { cmd: 'open', args: { id: 'pay' }, until: ended, skip: 'its turn ended' }, { idle: true }, { cmd: 'open', args: { id: 'pay' } },
      ...['wait', 'move'].flatMap((id) => [{ cmd: 'open', args: { id } }, { cmd: `${id}_turn`, args: { id, turnId: 'none' }, ...bad }, { cmd: `${id}_turn`, args: { id, turnId: `${id}-a` } }, ...(id === 'move' ? [{ cmd: 'open', args: { id }, until: ended, skip: 'its turn ended' }] : []), { idle: true }, { cmd: 'open', args: { id } }]), { cmd: 'state' }],
  },
  {
    name: 'follow-ups', clis: both,
    seed: {
      files: {
        ...calm.files, 'site/.faber/tasks/001-say-the-price.md': LEFT, 'site/.faber/tasks/002-not-now.md': LEFT, 'site/.faber/tasks/003-changed.md': `${LEFT}More.\n`,
        'data/conversations/work.json': { ...OLD_DATA['data/conversations/work.json'], choice: { vendor: 'claude' }, followUps: [left('Say the price in the page', '001-say-the-price.md'), left('Not now', '002-not-now.md'), left('Changed', '003-changed.md')] },
      },
      repos: ['site', 'shop'],
    },
    steps: [...paid, any, work('open'), work('follow_up', { file: '.faber/tasks/009-none.md', dismiss: true }, bad), work('follow_up', { file: '.faber/tasks/003-changed.md', dismiss: true }, bad), work('follow_up', { file: '.faber/tasks/003-changed.md', dismiss: false }, bad),
      work('follow_up', { file: '.faber/tasks/002-not-now.md', dismiss: true }), work('follow_up', { file: '.faber/tasks/001-say-the-price.md', dismiss: false }, either), { idle: true }, work('open'), { restart: true, engine: 'other' }, work('open')],
  },
  {
    name: 'mcp-app', clis: both,
    seed: { files: { ...calm.files, 'data/conversations/map.json': { ...OLD_DATA['data/conversations/work.json'], id: 'map', title: 'A map', choice: { vendor: 'claude' }, messages: [{ id: 'm1', role: 'user', text: 'Show the map', at: 1700000000000 }, { id: 'm2', role: 'assistant', text: 'Here.', at: 1700000001000, status: 'done', vendor: 'claude', model: 'claude-haiku-5-5', tools: [{ id: 'c1', name: 'mcp__maps__show', input: { city: 'Lisbon' }, ok: true, app: { server: 'maps', tool: 'show', uri: 'ui://maps/view' } }] }] } }, repos: ['site', 'shop'] },
    steps: [...paid, any, ...['mcp_app', 'mcp_app_check'].map((cmd) => ({ cmd, args: { id: 'map', callId: 'c1' }, ...bad })), { cmd: 'set_access', args: { id: 'map', level: 'dontAsk' } },
      { cmd: 'send', args: { req: { conversationId: 'map', area: 'project', projectId: 'bakery', text: SKY, choice: { vendor: 'claude' } } } }, { idle: true }, { cmd: 'mcp_app', args: { id: 'map', callId: 'c1' }, ...either }, { cmd: 'mcp_app_check', args: { id: 'map', callId: 'c1' }, ...either },
      ...[['show', false], ['add', false], ['add', true], ['inner', true], ['none', true]].map(([name, approved]) => ({ cmd: 'mcp_app_call', args: { id: 'map', callId: 'c1', name, arguments: { a: 1 }, approved }, ...either })), { cmd: 'open', args: { id: 'map' } },
      { cmd: 'save_settings', args: { patch: { mcpApps: false } } }, { cmd: 'mcp_app_check', args: { id: 'map', callId: 'c1' }, ...bad }],
  },
  {
    name: 'small-things', clis: both,
    seed: {
      files: {
        ...calm.files, 'models/tiny.gguf': 'GGUF not a model', 'site/pic.png': { $base64: PNG },
        'data/global-memory.json': { version: 1, items: [], candidates: [{ id: 'one', category: 'taste', text: 'Short names.', projects: ['bakery', 'shop', 'garden'], firstSeen: 1700000000000 }, { id: 'two', category: 'stack', text: 'Use node.', projects: ['bakery'], firstSeen: 1700000000000 }] },
        'data/conversations/parked.json': { ...OLD_DATA['data/conversations/work.json'], id: 'parked', title: 'Parked', messages: [{ id: 'p1', role: 'user', text: 'Go', at: 1700000000000 }, { id: 'p2', role: 'assistant', text: 'Could not.', at: 1700000001000, status: 'done', vendor: 'claude', parked: [{ toolUseId: 'u1', tool: 'Bash', kind: 'command', label: 'npm publish' }] }] },
        'data/conversations/copied.json': { ...OLD_DATA['data/conversations/work.json'], id: 'copied', copy: { path: '$world\\data\\copies\\copied', branch: 'faber/copied', root: '$world\\site', base: 'refs/heads/main' } },
      },
      repos: ['site', 'shop'],
    },
    steps: [...paid, any, { cmd: 'global_memory_list' }, { cmd: 'global_memory_promote', args: { id: 'one' } }, { cmd: 'global_memory_dismiss', args: { id: 'two' } }, { cmd: 'parked_seen', args: { id: 'parked', turnId: 'p2' } }, { cmd: 'open', args: { id: 'parked' } },
      { cmd: 'add_local_model', args: { path: '$world\\models\\tiny.gguf' }, save: { model: 'model' } }, { cmd: 'save_local_model', args: { model: (saved) => ({ ...saved.model, name: 'Tiny', context: 65536 }) }, ...either }, { cmd: 'test_local_model', args: (saved) => ({ id: saved.model.id }), ...either }, { cmd: 'media_enter', args: { id: 'work' }, skip: 'a random token', save: { lease: '' } }, { cmd: 'media_grant', args: { id: 'work', path: 'pic.png' }, either: true, skip: 'a random token' }, { cmd: 'media_leave', args: { lease: '$lease' } },
      { git: ['worktree', 'add', '-q', '-b', 'faber/copied', '$world\\data\\copies\\copied'] }, { write: { 'data/copies/copied/src/price.js': 'export const price = () => 5;\n' } }, { cmd: 'commit_message', args: { id: 'copied', paths: ['src/price.js'] }, ...either }, { cmd: 'learn_from_answer', args: { id: 'work', messageId: 'w2' }, ...either }, { idle: true }, { cmd: 'project_lessons', args: { projectId: 'bakery' } }, { restart: true, engine: 'other' }, { cmd: 'global_memory_list' }, { cmd: 'local_models' }],
  },
];
