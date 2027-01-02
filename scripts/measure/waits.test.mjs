import assert from 'node:assert/strict';
import { test } from 'node:test';
import { kindOf, tally } from './waits.mjs';

test('each command has the kind that says most about it', () => {
  const told = ['node scripts/ui-suite.mjs thread', 'npm run proof', 'npx vitest run', 'sleep 60; tail log', 'python a.py', 'git status'].map(kindOf);
  assert.deepEqual(told, ['screen checks', 'whole proofs', 'Vitest and Jest', 'sleeping', 'Python scripts', 'other commands']);
});

test('time that commands share counts once, and what has no end or is outside the dates does not count', () => {
  const call = (command, started, ended, name = 'Bash') => ({ name, input: name === 'Bash' ? { command } : command, started, ended });
  const messages = [{ tools: [call('npm test', 1000, 5000), call('sleep 30', 2000, 7000), call('npm test', 8000, 9000, 'commandExecution')] }, { text: 'hi' }, { tools: [call('npm test', 9500), call('npm test', 10, 20), call('', 1000, 2000, 'Read')] }];
  assert.deepEqual(tally([messages], 1000), [
    { kind: 'whole proofs', ms: 5000, runs: 2, median: 4000 },
    { kind: 'sleeping', ms: 2000, runs: 1, median: 5000 },
  ]);
  assert.deepEqual(tally([messages], 1000, 1500).map(({ runs }) => runs), [1]);
});
