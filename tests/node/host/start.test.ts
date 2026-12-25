import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ModuleFactory, PortName } from '../../../src/contract/ports.ts';
import { type HostParts, type Outside, startHost } from '../../../src/host/run.ts';
import { temporaryFolder } from '../temp.ts';

test('an engine whose start fails after it began is closed, and its data folder is free again', async () => {
  for (const name of ['CLAUDE', 'CODEX', 'GEMINI']) process.env[`FABER_CLI_${name}`] = '';
  const dataDir = join(temporaryFolder('host'), 'data');
  const seen: string[] = [];
  const quiet = (name: PortName, port: object = {}): ModuleFactory<never> => () => ({ port, handlers: {}, start: async () => void seen.push(`${name} starts`), stop: async () => void seen.push(`${name} stops`) }) as never;
  const names: PortName[] = ['copies', 'pulls', 'browser', 'local', 'checks', 'goals', 'tools', 'routing', 'helpers'];
  const siblings = quiet('siblings', { quietTeams: () => { throw new Error('a defect'); } });
  const parts = { claude: { definitions: () => [], shorten: async () => undefined }, replaced: { ...Object.fromEntries(names.map((name) => [name, quiet(name)])), siblings } } as unknown as HostParts;
  const outside = { shell: async () => null, tell: () => {}, show: () => {} } as unknown as Outside;
  for (let time = 0; time < 2; time++) {
    seen.length = 0;
    await assert.rejects(startHost({ dataDir, test: true, installedDataDir: null, version: '0', commit: 'c' }, parts, outside), /a defect/);
    assert.ok(seen.includes('siblings starts') && seen.includes('siblings stops'), String(seen));
  }
});
