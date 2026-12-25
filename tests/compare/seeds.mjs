// Folders the cases start from.

const said = (id, role, text, at, more = {}) => ({ id, role, text, at, ...more });
const reply = (id, text, at, more = {}) => said(id, 'assistant', text, at, { vendor: 'claude', model: 'claude-haiku-5-5', status: 'done', took: 1200, ...more });

/** A small project in git, the way a person's would look. */
export const SITE = {
  'site/README.md': '# Bakery\n\nA page for a bakery.\n',
  'site/index.html': '<!doctype html>\n<title>Bakery</title>\n<h1>Bread every day</h1>\n',
  'site/src/price.js': 'export const price = (loaves) => loaves * 4;\n',
  'site/test/price.test.js': "import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport { price } from '../src/price.js';\ntest('two loaves', () => assert.equal(price(2), 8));\n",
  'site/package.json': '{\n  "name": "bakery",\n  "type": "module",\n  "scripts": { "test": "node --test" }\n}\n',
  'site/.gitignore': 'node_modules/\n.env\n',
  'site/.env': 'SECRET=1\n',
};

/** Faber already knows the project. */
export const PROJECT = { id: 'bakery', name: 'Bakery', path: '$world\\site', separateCopies: false };

/**
 * Data as earlier versions wrote it, each shape once: fields that were renamed or dropped, records without the newer ones,
 * and fields this version does not know, which it has to keep.
 */
export const OLD_DATA = {
  'data/settings.json': {
    permissions: 'dontAsk', verbosity: 'low', language: 'pt-BR', userName: 'Ana', setup: 'done', keepAwake: false, notifications: false,
    defaultModel: { vendor: 'claude', model: 'opus', effort: 'high' }, appearance: { base: 'sala', accent: '#5e6ad2' }, fromTheFuture: { kept: true },
  },
  'data/projects.json': [
    { id: 'bakery', name: 'Bakery', path: '$world\\site', schedules: [], notKnownYet: 7 },
    { id: 'gone', name: 'Moved away', path: '$world\\moved', separateCopies: true, disabledMcpServers: ['docs'] },
  ],
  'data/recents.json': { folders: ['$world\\site', '$world\\moved'], environments: [{ id: 'both', name: 'Work', folders: ['$world\\site'] }] },
  'data/notes-seen': '4',
  'data/shell-texts.json': { open: 'Abrir', quit: 'Sair' },
  'data/conversations/first.json': {
    id: 'first', title: 'Why the sky is blue', area: 'chat', createdAt: 1700000000000, updatedAt: 1700000005000, fromTheFuture: [1, 2],
    sessions: { claude: 'c5b9834c-dfc7-4086-beed-2212be93b722' },
    messages: [
      said('q1', 'user', 'Why is the sky blue? <b>Really</b>', 1700000000000),
      reply('a1', 'Because of **Rayleigh** scattering.\n\n```js\nconst blue = 1;\n```', 1700000001000, { costUsd: 0.01, inputTokens: 10, outputTokens: 20, unknownPart: 'kept' }),
      said('q2', 'user', 'And at sunset?', 1700000003000, { attachments: ['sunset.png'] }),
      reply('a2', 'The light crosses more air.', 1700000004000, { thinking: 'Longer path.', wrapUp: { recap: 'The sky was explained.', done: true } }),
    ],
  },
  'data/conversations/work.json': {
    id: 'work', title: 'Fix the price', area: 'project', projectId: 'bakery', createdAt: 1700000100000, updatedAt: 1700000200000, pinnedAt: 1700000150000,
    messages: [
      said('w1', 'user', 'The price of two loaves is wrong.', 1700000100000),
      reply('w2', 'Fixed the price.', 1700000101000, {
        tools: [
          { id: 't1', name: 'Bash', input: { command: 'node --test' }, ok: false, exitCode: 1, output: 'not ok 1 - two loaves' },
          { id: 't2', name: 'Edit', input: { file_path: 'src/price.js', old_string: '* 3', new_string: '* 4' }, ok: true },
          { id: 't3', name: 'Read', input: { file_path: 'README.md' }, ok: true, output: '# Bakery' },
        ],
        files: [{ path: 'src/price.js', size: 41 }], wrapUp: { recap: 'The price is right.', done: true },
      }),
    ],
  },
  'data/conversations/child.json': { id: 'child', title: 'Look for other prices', area: 'project', projectId: 'bakery', startedBy: 'work', createdAt: 1700000110000, updatedAt: 1700000120000, messages: [said('k1', 'user', 'Look.', 1700000110000), reply('k2', 'None.', 1700000111000, { vendor: 'codex', model: 'gpt-6-luna' })] },
  'data/conversations/cut.json': { id: 'cut', title: 'Cut off', area: 'chat', createdAt: 1700000300000, updatedAt: 1700000300000, messages: [said('x1', 'user', 'Write a long text.', 1700000300000), reply('x2', 'Once upon', 1700000301000, { status: 'streaming', tools: [{ id: 'run', name: 'Bash', input: { command: 'sleep 9' } }] })] },
  'data/conversations/failed.json': { id: 'failed', title: 'Failed', area: 'chat', createdAt: 1700000400000, updatedAt: 1700000400000, archivedAt: 1700000500000, messages: [said('f1', 'user', 'Hi', 1700000400000), reply('f2', '', 1700000401000, { status: 'error', error: 'error.cli.exit' })] },
  'data/conversations/broken.json': '{"id":"broken","title":"Damaged',
  'data/conversations/old-done.json': { id: 'old-done', title: 'Old done', area: 'project', createdAt: 0, updatedAt: 0, ended: { at: 5, kind: 'done', workMs: 9 }, messages: [{ id: 'r', role: 'assistant', text: 'Fixed.', at: 0, status: 'done', wrapUp: { recap: 'Fixed it.', done: true } }] },
};
