// The pull requests conversations follow: the timers that read them (`pr_watch.ts`) and the PR tab (`pr_view.ts`).
import type { ModuleFactory, Pulls, Services } from '../contract/ports.ts';
import { type Gh, ghOver, look } from '../projects/project/remote.ts';
import { join } from '../store/permissions/path.ts';
import { autoArchive } from './auto_archive.ts';
import { followedIn, spendBlocker, watched, watcher } from './pr_watch.ts';
import { prTab } from './pr_view.ts';

// contract-request: `following` belongs to `Pulls` when lane chats puts finished conversations away. `waits` has its own
// `spendBlocker` (waits/room.ts): one of the two goes.
export interface PullPort extends Pulls {
  /** Why Faber may not start a turn of its own in this conversation, or null. */
  spendBlocker(conversation: string): string | null;
  /** A timer reads its pull request. */
  following(conversation: string): boolean;
}

export interface PullParts {
  readonly gh?: (services: Services) => Gh;
}
const CHECKS = { pending: 'running', passing: 'passed', failing: 'failed' } as const;

export const pullsWith = ({ gh = (s) => ghOver({ programs: s.programs, neutral: join(s.dataDir, 'neutral') }) }: PullParts): ModuleFactory<'pulls'> => (s) => {
  // The program is looked up in `s` at the first call: nothing but the ports' outside is ready while the engine is built.
  const run: Gh = (args) => (program ??= gh(s))(args);
  let program: Gh | undefined;
  // One whose pull request ended is put away at once; the daily pass has its own (`library.ts`).
  const archive = autoArchive(s);
  const watch = watcher(s, (repo, number) => look(run, repo, number), archive.finished);
  const tab = prTab(s, run, watch);
  const silences: (() => void)[] = [];
  const port: PullPort = {
    followed: (id) => {
      const f = followedIn(s.conversations.get(id))?.follow;
      return f ? { pr: f.number, over: !watched(f.state), checks: CHECKS[f.state as keyof typeof CHECKS] ?? null } : null;
    },
    look: (id) => void watch.look(id),
    spendBlocker: (id) => spendBlocker(s, id),
    waitPr: watch.waitPr, waitStarted: watch.waitStarted, waitRestored: watch.waitRestored, following: watch.following,
  };
  return {
    port,
    handlers: {
      pr_view: ({ id, fresh }) => tab.view(id, fresh),
      pr_merge: ({ id, head, method }) => tab.merge(id, head, method),
      async unfollow_pr({ id }) {
        // One that is gone follows nothing any more.
        await s.conversations.open(id).catch(() => undefined);
        watch.unfollow(id);
      },
    },
    async start() {
      silences.push(
        s.news.on('toolEnded', ({ conversation, call, ok, output }) => void (ok && watch.seen(conversation, call, output))),
        s.news.on('gone', ({ conversation }) => watch.forget(conversation)),
      );
      // In the background: reading a week of conversations never holds the start back.
      void watch.resume();
    },
    async stop() {
      for (const silence of silences) silence();
      watch.close();
      archive.stop();
    },
  };
};
export const pulls: ModuleFactory<'pulls'> = pullsWith({});
