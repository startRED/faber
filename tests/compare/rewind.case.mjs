// Taking back turns whose AI ended its process, so that every point is closed in both engines. The Rust engine counts the
// console Windows gives an idle CLI as a program that may write, and with that every file is a conflict.
import { PROJECT, SITE } from './seeds.mjs';

const SKY = 'In one sentence: why is the sky blue?';
const PONG = 'Reply with just the word: pong';
const mine = (cmd, args = {}, rest = {}) => ({ cmd, args: { id: '$c', ...args }, ...rest });
const work = (text, more = {}) => ({ cmd: 'send', args: { req: { area: 'project', projectId: 'bakery', text, choice: { vendor: 'claude' }, ...more } }, save: { c: '' } });
const asked = (cmd, request) => ({ cmd, args: { request: { conversationId: '$c', savedVersions: [], ...request } } });
const idle = { idle: true };
const other = { restart: true, engine: 'other' };
const closed = [{ kill: 'claude' }, mine('rewind_points', {}, { until: (points) => points.every((point) => point.sealed) })];

const seed = { files: { ...SITE, 'data/projects.json': [PROJECT] }, repos: ['site'] };
const first = { ...mine('open'), save: { u: (view) => view.messages.find((message) => message.role === 'user').id } };
/** The first turn changes the price and makes a file. */
const turn = [
  { use: { claude: 'claude/chat-held.jsonl' } }, work(SKY), { held: true }, { wait: { event: { type: 'commands' } }, fromStart: true },
  { write: { 'site/src/price.js': 'export const price = () => 1;\n', 'site/made.txt': 'made' } }, { release: true }, { titled: '$c' }, ...closed,
];
const another = [{ use: { claude: { file: 'claude/chat.jsonl', any: true } } }, work(PONG, { conversationId: '$c' }), idle, ...closed];

export default [
  {
    name: 'both-turns-closed', clis: ['claude', 'codex'], seed,
    steps: [
      ...turn, ...another, first, mine('rewind_points'),
      ...['files', 'both'].map((mode) => asked('rewind_preview', { messageId: '$u', mode })), other, asked('rewind_restore', { messageId: '$u', mode: 'both' }),
      { read: 'site/src/price.js' }, { git: ['status', '--short'] }, { ...mine('rewind_redos'), save: { r: '0.id' } },
      asked('rewind_redo_preview', { id: '$r' }), other, asked('rewind_redo', { id: '$r' }), { read: 'site/src/price.js' }, mine('open'),
    ],
  },
  // The Rust engine answers no conflict for the person's own page, and would take it back without a word.
  { name: 'edited-between-turns', clis: ['claude', 'codex'], seed, steps: [...turn, { write: { 'site/index.html': 'the change of the person' } }, ...another, first, asked('rewind_preview', { messageId: '$u', mode: 'files' })] },
  // The person edits a file after the undo and gives it back all the same: only here can their version be had again.
  {
    name: 'redo-over-an-edit', clis: ['claude', 'codex'], seed,
    steps: [
      ...turn, first, asked('rewind_restore', { messageId: '$u', mode: 'files' }), { ...mine('rewind_redos'), save: { r: '0.id' } },
      { write: { 'site/src/price.js': 'the change of the person' } }, asked('rewind_redo', { id: '$r', savedVersions: ['src/price.js'] }),
      { read: 'site/src/price.js' }, mine('rewind_redos'),
    ],
  },
];
