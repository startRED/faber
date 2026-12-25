// The commands of the project's app (run_app.ts). Only the person on the screen reaches them.
import type { LeafFactory, Services } from '../contract/ports.ts';
import { Fail } from '../shared/failure.ts';
import { type RunAppParts, type RunningApps, runningApps } from './run_app.ts';

// contract-request: a port `apps` with `RunningApps`: a deletion (`conversations.remove`), a project's removal and the sweep of
// copies end or respect the app that runs in the folder before they take it away. Until then they find it here.
const kept = new WeakMap<Services['conversations'], RunningApps>();
/** The apps of this engine; undefined before it was built. */
export const appsOf = (s: Pick<Services, 'conversations'>): RunningApps | undefined => kept.get(s.conversations);

export const buildApps = (parts: RunAppParts = {}): LeafFactory<'apps'> => (s) => {
  let own: RunningApps | undefined;
  const apps = (): RunningApps => (own ??= runningApps(s, parts));
  const listening: (() => void)[] = [];
  return {
    handlers: {
      run_app_start: ({ id }) => apps().start(id, null),
      run_app_confirm: ({ id, seen }) => {
        // What the person saw goes by its hash: anything else was never shown.
        if (!/^[0-9a-f]{64}$/i.test(seen)) throw new Fail('error.host.badArgs');
        return apps().start(id, seen);
      },
      run_app_status: ({ id }) => apps().status(id),
      run_app_output: ({ id }) => apps().output(id),
      run_app_stop: ({ id }) => apps().stop(id),
    },
    async start() {
      kept.set(s.conversations, apps());
      listening.push(s.news.on('gone', ({ conversation, removed }) => void (removed && apps().stop(conversation))));
    },
    async stop() {
      for (const end of listening.splice(0)) end();
      await own?.end('all');
    },
  };
};
export const apps = buildApps();
