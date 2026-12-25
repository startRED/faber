// What the Antigravity tests share: its recordings, a played connection and the parts other lanes own, stubbed.
import { readdirSync } from 'node:fs';
import type { AgyWords } from '../../../src/drivers/agy/first_turn.ts';
import type { ServerParts, Tools } from '../../../src/drivers/claude/faber_server.ts';
import { definitions } from './claude_support.ts';
import { fixtureText, type Loose } from './replay.ts';

export interface Recorded {
  readonly dir: 'in' | 'stdout' | 'exit' | (string & {});
  readonly msg: Loose;
}
export const recording = (name: string): Recorded[] =>
  fixtureText(`agy/acp-${name}.jsonl`)
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as Recorded);
export const recordings = (): string[] =>
  readdirSync(new URL('../../fixtures/agy/', import.meta.url))
    .filter((name) => name.startsWith('acp-'))
    .map((name) => name.slice('acp-'.length, -'.jsonl'.length))
    .sort();

export const NO_TOOLS: Tools = {
  helper: false,
  team: false,
  browse: false,
  conversation: false,
  verify: false,
  map: false,
  progress: false,
  faber: false,
  views: false,
};
export const words: AgyWords = {
  projectDetails: (_tuning, verify) => ` DETAILS${verify ? ' verify fast' : ''}`,
  HELPERS: ' HELPERS',
  BIGGER_OFFER: ' BIGGER_OFFER',
  VIEWS: ' VIEWS',
  LEADS: ' LEADS',
};
let calls = 0;
export const server: ServerParts = { definitions, version: '1', freshId: () => `fresh${++calls}` };
