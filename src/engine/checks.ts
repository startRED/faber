// The checks of a project's conversations: Faber's own run before a done may stand (checks/gate.ts), and the agent's `verify`
// and `map` tools (verifying.ts). The verifier itself is src/projects/verify.ts; there is one, so two conversations never build
// at the same time.
import type { ModuleFactory, Services } from '../contract/ports.ts';
import { onDisk, realRunner, type Verifier, verifier } from '../projects/verify.ts';
import { join } from '../store/permissions/path.ts';
import { doneGate } from './checks/gate.ts';
import { committing } from './commit.ts';
import { verifying } from './verifying.ts';

const real = (s: Services): Verifier =>
  verifier({
    runner: realRunner(s.clock),
    clock: s.clock,
    // Without a window there is nobody at the PC to disturb.
    guard: async () => !s.test && (await s.shell('gameInFront', null).catch(() => false)),
    failed: (e) => s.log(`a run of checks broke: ${e instanceof Error ? (e.stack ?? e.message) : 'unknown'}`),
    ...onDisk(join(join(s.dataDir, 'verify'), 'journal.jsonl')),
  });

/** `make`: another verifier for a test, or none. */
export const buildChecks = (make: (s: Services) => Verifier | null = real): ModuleFactory<'checks'> => (s) => {
  const v = verifying(s, make(s));
  const gate = doneGate(s, v);
  const listening: (() => void)[] = [];
  return {
    port: {
      running: (id) => gate.holds(id) || committing(s, id) || s.conversations.get(id)?.messages.at(-1)?.checks?.state === 'running',
      stop: v.stop,
      holdsEnd: gate.holdsEnd,
      picture: () => {},
    },
    calls: { verifyCall: v.verifyCall, mapCall: v.mapCall },
    async start() {
      // Nobody hears the checks of a session that is gone or of a turn that was stopped.
      listening.push(
        s.news.on('gone', ({ conversation }) => v.stop(conversation)),
        s.news.on('sessionEnded', ({ conversation }) => void (gate.holds(conversation) || v.stop(conversation))),
        s.news.on('turnEnded', ({ conversation, ok }) => void (!ok && v.stop(conversation))),
      );
    },
    async stop() {
      for (const end of listening.splice(0)) end();
      v.stopAll();
    },
  };
};
export const checks = buildChecks();
