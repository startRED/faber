import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

test('a test run gives Chromium no switch an installed Faber lacks', async () => {
  const given = { FABER_HIDDEN: '1', FABER_CDP_PORT: '1' };
  Object.assign(process.env, given);
  const hooks = registerHooks({
    resolve: (specifier, context, next) =>
      specifier === 'electron'
        ? { url: 'data:text/javascript,export const switches = []; export const app = { isPackaged: false, commandLine: { appendSwitch: (name) => switches.push(name) } };', shortCircuit: true }
        : next(specifier, context),
  });
  try {
    const { switches } = await import('electron') as unknown as { switches: string[] };
    const testmode = await import(`../../../src/desktop/testmode.ts?${'switches'}`) as typeof import('../../../src/desktop/testmode.ts');
    testmode.prepare();
    assert.ok(testmode.testing);
    assert.deepEqual(switches, ['remote-debugging-port']);
  } finally {
    hooks.deregister();
    for (const name of Object.keys(given)) delete process.env[name];
  }
});

test('an installed Faber passes no program source of a test to its engine, and a checkout does', async () => {
  const given = { FABER_SETUP_SOURCE: 'http://127.0.0.1:1', FABER_CLI_CODEX: '{}', faber_cli_claude: '{}', FABER_DATA_DIR: 'F:/apart', FABER_CLIENT: 'kept' };
  const left = (): string[] => Object.keys(given).filter((name) => process.env[name] !== undefined);
  for (const packaged of [true, false]) {
    Object.assign(process.env, given);
    const hooks = registerHooks({
      resolve: (specifier, context, next) =>
        specifier === 'electron' ? { url: `data:text/javascript,export const app = { isPackaged: ${packaged}, commandLine: { appendSwitch() {} } };`, shortCircuit: true } : next(specifier, context),
    });
    try {
      const testmode = await import(`../../../src/desktop/testmode.ts?${packaged}`) as typeof import('../../../src/desktop/testmode.ts');
      testmode.prepare();
      assert.deepEqual(left(), packaged ? ['FABER_DATA_DIR', 'FABER_CLIENT'] : Object.keys(given));
    } finally {
      hooks.deregister();
      for (const name of Object.keys(given)) delete process.env[name];
    }
  }
});
