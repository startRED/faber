import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import type { EngineStart } from '../../../src/contract/events.ts';
import { goneWithin } from '../../../src/desktop/hold.ts';

test('a synchronous exit does not confirm a save', async (t) => {
  const electron = `import { EventEmitter } from 'node:events';
    export const utilityProcess = { fork: () => Object.assign(new EventEmitter(), { postMessage(frame) { if (frame.name === 'shutDown') this.emit('exit', 1); } }) };`;
  const hook = registerHooks({
    resolve: (name, context, next) => name === 'electron' ? { url: `data:text/javascript,${encodeURIComponent(electron)}`, shortCircuit: true } : next(name, context),
  });
  t.after(() => hook.deregister());
  const { startEngine } = await import('../../../src/desktop/engine.ts');
  const engine = startEngine({ entry: '', start: {} as EngineStart, handlers: {}, ended: () => {} });
  assert.equal(engine.stopNow(10), 'the engine did not stop well: 1');
});

test('this process stands still until the other one is gone, and never longer than it may', () => {
  let looks = 3;
  assert.equal(goneWithin(() => looks-- > 0, 5000), true);
  assert.equal(looks, -1, 'and not one look more');
  const from = performance.now();
  assert.equal(goneWithin(() => true, 60), false);
  assert.ok(performance.now() - from < 1000);
});
