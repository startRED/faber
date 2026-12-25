// Every command where it refuses: no arguments, arguments of the wrong kind, ids that name nothing, and an AI that may not
// send it. The list comes from commands.json, so a command added there is asked too.
import { readFileSync } from 'node:fs';

const { commands } = JSON.parse(readFileSync(new URL('./commands.json', import.meta.url), 'utf8'));
const needed = (args) => Object.entries(args).filter(([, type]) => !type.startsWith('Option<'));

/** An argument of the right kind that names nothing there is. */
const BY_NAME = {
  id: '$missing', conversationId: '$missing', messageId: '$missing', turnId: '$missing', requestId: '$missing', projectId: 'no-such-project', groupId: '$missing', goalId: '$missing',
  vendor: 'claude', area: 'chat', path: 'nothing.txt', paths: ['nothing.txt'], url: 'https://example.com/a', level: 'ask', role: 'user', language: 'en', appLanguage: 'en',
  choice: { vendor: 'claude' }, req: { area: 'chat', conversationId: '$missing', messageId: '$missing', text: 'hello', choice: { vendor: 'claude' } },
  request: { conversationId: '$missing', messageId: '$missing', id: '$missing', mode: 'both' }, server: { name: 'docs', url: 'https://example.com/mcp' }, limits: { maxConcurrent: 2 },
  session: { vendor: 'claude', id: '$missing', title: 'A session', updatedAt: 1 }, words: { you: 'You', auto: 'Auto', attachments: 'Attachments', files: 'Files', view: 'View' },
  edit: { path: 'decisions.md', revision: 'x', start: 0, end: 1, text: 'y' }, change: { say: 'x' }, model: { id: 'x', name: 'x', file: 'x.gguf' }, action: 'cancel', appearance: { base: 'sala' }, patch: { userName: 'Ana' },
  color: [1, 2, 3], since: 1, until: 2, from: 1, folders: ['$world\\nothing'], commands: [], setup: [], declared: [], bytes: 3, texts: {},
};
function sample(name, type) {
  if (type === 'faber edit' || (name === 'edit' && type === 'bool')) return false;
  if (name === 'words' && type === 'String') return 'a few words';
  if (name === 'model' && type.includes('String')) return 'haiku';
  if (name === 'request' && type === 'String') return '$missing';
  if (name === 'session' && type === 'String') return '$missing';
  if (name === 'from' && type.startsWith('Option')) return 1;
  if (name in BY_NAME) return BY_NAME[name];
  const inner = type.replace(/^Option<(.*)>$/, '$1');
  if (inner === 'String') return 'words';
  if (inner === 'bool') return true;
  if (/^[ui](8|16|32|64|size)$/.test(inner)) return 3;
  if (inner === 'f64') return 1.5;
  if (inner.startsWith('Vec<')) return [];
  return {};
}
const samples = (args) => Object.fromEntries(needed(args).map(([name, type]) => [name, sample(name, type)]));

/** Reach the network, a real installer or minutes of waiting; each has a case of its own or a reason in commands.json. */
const NOT_BLINDLY = ['setup_install', 'setup_sign_in', 'install_local_engine', 'download_local_model', 'search_local_models', 'local_model_versions', 'dictation_model_install', 'tools_install', 'tools_search', 'media_grant_web', 'update_restart'];

export default [
  {
    name: 'no-arguments',
    steps: commands.filter(({ args }) => needed(args).length).map(({ name }) => ({ cmd: name, args: {}, bad: true })),
  },
  {
    name: 'wrong-kinds',
    steps: commands.flatMap(({ name, args }) => needed(args).map(([arg, type]) => ({
      cmd: name, args: { ...samples(args), [arg]: /^(Value|Map)/.test(type) ? undefined : [['not', { the: 'kind' }], 7] }, either: true,
    }))),
  },
  {
    name: 'names-nothing',
    steps: commands.filter(({ name }) => !NOT_BLINDLY.includes(name)).map(({ name, args }) => ({ cmd: name, args: samples(args), either: true })),
  },
  {
    name: 'test-builds', env: { FABER_CHECKS_OUT: '$world\\checks.json' },
    steps: [
      { cmd: 'checks_progress', args: { note: '1/2 a check' } }, { cmd: 'checks_progress', args: { note: '2/2 é' } }, { cmd: 'checks_progress', args: {}, bad: true },
      ...[['visual_policy'], ['report_checks', { json: '[]' }], ['test_site_probe', { capture: true }], ['test_host_size', { width: 800, height: 600 }], ['test_site_refuse_once']].map(([cmd, args = {}]) => ({ cmd, args, bad: true })),
    ],
  },
  {
    name: 'from-an-ai',
    seed: {
      files: {
        'data/settings.json': { permissions: 'ask' },
        'data/conversations/lead.json': { id: 'lead', title: 'Lead', area: 'chat', createdAt: 1, updatedAt: 2, messages: [{ id: 'q', role: 'user', text: 'Hello', at: 1 }, { id: 'a', role: 'assistant', text: 'Hi', at: 2, status: 'done', vendor: 'claude' }] },
      },
    },
    steps: [
      ...commands.filter(({ name }) => !NOT_BLINDLY.includes(name)).map(({ name, args }) => ({ cmd: name, by: 'lead', args: samples(args), either: true })),
      { cmd: 'asks' },
    ],
  },
];
