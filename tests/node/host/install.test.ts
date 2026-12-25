import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EngineCalls } from '../../../src/contract/events.ts';
import { createLink } from '../../../src/desktop/link.ts';
import type { InstallGate } from '../../../src/engine/install_gate.ts';
import { serveDesktop } from '../../../src/host/electron.ts';
import { installCalls } from '../../../src/host/install.ts';
import type { HostParts } from '../../../src/host/run.ts';
import type { Port } from '../../../src/host/screens.ts';
import { Fail } from '../../../src/shared/failure.ts';

/** A gate that closes once, as the engine's does, and writes down what was asked of it. */
const gateOf = (busy = (): boolean => false) => {
  const asked: string[] = [];
  let held = false;
  const close = (how: string, refused: boolean) => () => {
    if (held || refused) throw new Fail('error.update.activeOperations');
    held = true;
    asked.push(how);
    return () => {
      held = false;
      asked.push('open');
    };
  };
  const gate: InstallGate = {
    admit: () => close('idle', busy())(),
    admitStopping: () => close('stopping', false)(),
    noteResume: async () => void asked.push('note'),
    resumeAfterUpdate: async () => [],
  };
  return { gate, asked };
};

test('work refuses an install nobody asked for and not the restart of the person', () => {
  const { gate, asked } = gateOf(() => true);
  const calls = installCalls(gate);
  assert.equal(calls.admit(false), false);
  assert.equal(calls.admit(true), true);
  assert.deepEqual(asked, ['stopping']);
});

test('a second install is refused and does not lose what opens the first', () => {
  const { gate, asked } = gateOf();
  const calls = installCalls(gate);
  calls.release();
  assert.deepEqual([calls.admit(false), calls.admit(true)], [true, false]);
  calls.release();
  calls.release();
  assert.deepEqual(asked, ['idle', 'open']);
  assert.equal(calls.admit(false), true, 'and the next one may close it again');
});

test('a fault is never read as leave to install, nor as work under way', () => {
  const { gate } = gateOf(() => {
    throw new Fail('error.host.notPorted', 'tools.busy');
  });
  assert.throws(() => installCalls(gate).admit(false), { key: 'error.host.notPorted' });
});

test('an engine that is not running gives nobody leave to install', async () => {
  const listeners: ((event: { data: unknown; ports: Port[] }) => void)[] = [];
  const parent: Port = { postMessage: (frame) => void updater.heard(frame), on: (name: 'message' | 'close', heard: never) => void (name === 'message' && listeners.push(heard)) };
  const updater = createLink<EngineCalls>((data) => listeners.forEach((heard) => heard({ data, ports: [] })), {});
  serveDesktop(parent, {} as HostParts);
  await assert.rejects(updater.call('installAdmit', { stopping: true }), /error.host.stopped/);
});
