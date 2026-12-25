// The pull requests conversations follow: the timers that read them (`pr_watch.ts`) and the PR tab (`pr_view.ts`).
import type { ModuleFactory, Pulls, Services } from '../contract/ports.ts';
import type { WaitPr } from '../shared/model.ts';
import { type Gh, ghOver, look } from '../projects/project/remote.ts';
import { join } from '../store/permissions/path.ts';
import { followedIn, spendBlocker, watched, watcher } from './pr_watch.ts';
import { prTab } from './pr_view.ts';
import { NONE, type PullNeeds } from './pulls/needs.ts';

// contract-request: these belong to `Pulls` in src/contract/ports.ts. `waits` uses the first four, and putting finished
// conversations away (lane chats) the fifth.
export interface PullPort extends Pulls {
  /** Why Faber may not start a turn of its own in this conversation, or null. */
  spendBlocker(conversation: string): string | null;
  /** The followed pull request as last read, saved with a wait that starts now. */
  waitPr(conversation: string): WaitPr | undefined;
  /** Right after a wait was recorded: a pull request that already ended answers it at once. */
  waitStarted(conversation: string): void;
  /** For each wait found on the disk at the start. */
  waitRestored(conversation: string): void;
  /** A timer reads its pull request. */
  following(conversation: string): boolean;
}

export interface PullParts {
  readonly gh?: (services: Services) => Gh;
  readonly needs?: (services: Services) => Partial<PullNeeds>;
}
const CHECKS = { pending: 'running', passing: 'passed', failing: 'failed' } as const;

export const pullsWith = ({ gh = (s) => ghOver({ programs: s.programs, neutral: join(s.dataDir, 'neutral') }), needs = () => ({}) }: PullParts): ModuleFactory<'pulls'> => (s) => {
  let asked: PullNeeds | undefined;
  // The program is looked up in `s` at the first call: nothing but the ports' outside is ready while the engine is built.
  const run: Gh = (args) => (program ??= gh(s))(args);
  let program: Gh | undefined;
  const watch = watcher(s, (repo, number) => look(run, repo, number), () => (asked ??= { ...NONE, ...needs(s) }));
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
        await s.conversations.open(id);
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
    },
  };
};
export const pulls: ModuleFactory<'pulls'> = pullsWith({});
