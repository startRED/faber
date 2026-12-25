// The checks of a project's conversations: Faber's own run before a done may stand (checks/gate.ts), and the agent's `verify`
// and `map` tools (verifying.ts). The verifier itself is src/projects/verify.ts; there is one, so two conversations never build
// at the same time. Also what is looked at around a reply: the pictures of its pages (pictures.ts) and where else its mistake
// still is (look.ts).
import type { ModuleFactory, Services } from '../contract/ports.ts';
import { onDisk, realRunner, type Verifier, verifier } from '../projects/verify.ts';
import { workers } from '../lib/workers.ts';
import { join } from '../store/permissions/path.ts';
import { doneGate } from './checks/gate.ts';
import { committing } from './commit.ts';
import { lookingAround } from './look.ts';
import { answerPictures } from './pictures.ts';
import { verifying } from './verifying.ts';

const real = (s: Services): Verifier =>
  verifier({
    runner: realRunner(s.clock),
    clock: s.clock,
    worker: () => workers(),
    // Without a window there is nobody at the PC to disturb.
    guard: async () => !s.test && (await s.shell('gameInFront', null).catch(() => false)),
    failed: (e) => s.log(`a run of checks broke: ${e instanceof Error ? (e.stack ?? e.message) : 'unknown'}`),
    ...onDisk(join(join(s.dataDir, 'verify'), 'journal.jsonl')),
  });

/** `make`: another verifier for a test, or none. */
export const buildChecks = (make: (s: Services) => Verifier | null = real): ModuleFactory<'checks'> => (s) => {
  const one = make(s);
  const v = verifying(s, one);
  const gate = doneGate(s, v);
  const pictures = answerPictures(s);
  const look = lookingAround(s);
  /** The reply under way in each conversation: one that a queued message followed at once has no news of its end. */
  const replies = new Map<string, string>();
  const ended = (conversation: string, reply: string): void => {
    if (replies.get(conversation) !== reply) return;
    replies.delete(conversation);
    look.ended(conversation, reply);
    pictures.ended(conversation, reply);
  };
  const listening: (() => void)[] = [];
  return {
    port: {
      running: (id) => gate.holds(id) || committing(s, id) || s.conversations.get(id)?.messages.at(-1)?.checks?.state === 'running',
      stop: v.stop,
      holdsEnd: gate.holdsEnd,
      picture: pictures.ended,
      verifier: one,
    },
    calls: { verifyCall: v.verifyCall, mapCall: v.mapCall },
    async start() {
      // Nobody hears the checks of a session that is gone or of a turn that is over; those that hold a turn's end ended before.
      listening.push(
        s.news.on('gone', ({ conversation }) => {
          v.stop(conversation);
          replies.delete(conversation);
          pictures.forget(conversation);
        }),
        s.news.on('sessionEnded', ({ conversation }) => void (gate.holds(conversation) || v.stop(conversation))),
        s.news.on('turnStarted', (turn) => {
          const last = replies.get(turn.conversation);
          if (last === turn.reply) return;
          if (last !== undefined) {
            v.stop(turn.conversation);
            ended(turn.conversation, last);
          }
          replies.set(turn.conversation, turn.reply);
          look.started(turn);
          pictures.started(turn);
        }),
        s.news.on('turnEnded', ({ conversation, reply }) => {
          v.stop(conversation);
          ended(conversation, reply);
        }),
      );
    },
    async stop() {
      for (const end of listening.splice(0)) end();
      pictures.close();
      gate.close();
      await v.close();
    },
  };
};
export const checks = buildChecks();
