// What is left: the app command, the terminal, waits, helpers, moves between projects and answers with values.
import { OLD_DATA, PROJECT, SITE } from './seeds.mjs';

const SKY = 'In one sentence: why is the sky blue?';
const both = ['claude', 'codex'];
const old = (...names) => Object.fromEntries(names.map((name) => [`data/conversations/${name}.json`, OLD_DATA[`data/conversations/${name}.json`]]));
const SHOP = { id: 'shop', name: 'Shop', path: '$world\\shop', separateCopies: false };
const known = { files: { ...SITE, 'shop/README.md': '# Shop\n', 'data/projects.json': [PROJECT, SHOP], ...old('first', 'cut', 'work', 'child', 'failed') }, repos: ['site', 'shop'] };
const paid = both.map((vendor) => ({ cmd: 'setup_check', args: { vendor } }));
const any = { use: { claude: { file: 'claude/chat.jsonl', any: true }, codex: { file: 'codex/chat.jsonl', any: true } } };
const either = { either: true };
const bad = { bad: true };
const work = (cmd, args = {}, more = {}) => ({ cmd, args: { id: 'work', ...args }, ...more });
const SERVER = "require('node:http').createServer((_, answer) => answer.end('ok')).listen(0, '127.0.0.1', function () { console.log('http://127.0.0.1:' + this.address().port); });\n";

export default [
  {
    name: 'moves-and-waits', clis: both, seed: known,
    steps: [...paid, any, { cmd: 'move_to_project', args: { id: 'cut', projectId: 'shop' } }, { idle: true }, { cmd: 'open', args: { id: 'cut' } }, { cmd: 'move_to_project', args: { id: 'first', projectId: 'shop' }, ...bad },
      { cmd: 'continue_project_summary', args: { sourceId: 'work', sourceMessage: 'w2', projectId: 'shop', summary: 'The price was wrong and is now right.', choice: { vendor: 'claude' } }, ...either }, { idle: true },
      { cmd: 'pick_up', args: { projectId: 'shop', session: { vendor: 'claude', id: 'c5b9834c-dfc7-4086-beed-2212be93b723', title: 'From a terminal', updatedAt: 1700000000000 } }, ...either }, { idle: true },
      work('follow_up', { file: 'src/price.js', dismiss: true }, either), work('wake_wait', { since: 1, until: 2 }, either), work('approve_credits', { turnId: 'w2', vendor: 'claude' }, either), work('parked_seen', { turnId: 'w2' }, either),
      { cmd: 'archive', by: 'work', args: { id: 'child', on: true }, ...either }, { cmd: 'pin', by: 'work', args: { id: 'child', on: true }, ...either }, { cmd: 'message_conversation', by: 'work', args: { id: 'child', message: 'Look again.' }, ...either }, { idle: true }, { cmd: 'open', args: { id: 'child' } }, { cmd: 'state' }],
  },
  {
    name: 'app-command', seed: { ...known, files: { ...known.files, 'site/serve.cjs': SERVER, 'site/package.json': '{"name":"bakery","scripts":{"dev":"node serve.cjs"}}\n' } },
    steps: [work('run_app_status'), work('run_app_start', {}, { save: { seen: 'seen' } }), work('run_app_confirm', { seen: 'something else' }, either), work('run_app_confirm', { seen: '$seen' }, either), work('run_app_status', {}, { until: (view) => view.phase !== 'starting' }), work('run_app_output', {}, either), work('run_app_stop', {}, either), work('run_app_status'), { cmd: 'project_proof', args: { projectId: 'bakery' } }],
  },
  {
    name: 'terminal', seed: known,
    steps: [work('terminal_status'), work('terminal_resize', { cols: 80, rows: 24 }, either), work('terminal_open', { cols: 80, rows: 24 }, { either: true, skip: 'what the shell printed so far' }), work('terminal_status'), work('terminal_write', { data: 'exit\r' }), work('terminal_resize', { cols: 100, rows: 30 }, either), work('terminal_detach'), work('terminal_close'), work('terminal_status'), work('open_terminal', {}, either)],
  },
  {
    name: 'helper-turn', clis: both, seed: known,
    steps: [{ use: { claude: 'claude/subagent-background.jsonl' } }, { cmd: 'open', args: { id: 'work' } }, { cmd: 'child_transcript', args: { id: 'work', callId: 't1', page: 1 }, ...either }, work('tell_helper', { callId: 't1', text: 'Faster' }, either), work('stop_helper', { callId: 't1' }, either), { cmd: 'stop_background', args: { id: 'none' }, ...either }, { cmd: 'remove', args: { id: 'work' } }, { cmd: 'state' }],
  },
];
