// What the Antigravity tests share: its recordings, a played connection and the parts other lanes own, stubbed.
import { mkdirSync, mkdtempSync, readdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import type { AgyWords } from '../../../src/drivers/agy/first_turn.ts';
import type { ServerParts, Tools } from '../../../src/drivers/claude/faber_server.ts';
import { definitions } from './claude_support.ts';
import { fixtureText, type Loose, TEMPORARY } from './replay.ts';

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

/** An empty folder, removed after the test. */
export const folder = (t: TestContext): string => {
  mkdirSync(TEMPORARY, { recursive: true });
  const dir = mkdtempSync(join(TEMPORARY, 'agy-'));
  // Not `rmSync`: a removal of Faber's own that still runs holds the folder until its next turn.
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 20 }));
  return dir;
};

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
  pictures: false, servers: false,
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
