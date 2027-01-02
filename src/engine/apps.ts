// The commands of the project's app (run_app.ts). Only the person on the screen reaches them.
import type { LeafFactory } from '../contract/ports.ts';
import { Fail } from '../shared/failure.ts';
import { type RunAppParts, type RunningApps, runningApps } from './run_app.ts';

export const buildApps = (parts: RunAppParts = {}): LeafFactory<'apps'> => (s) => {
  let own: RunningApps | undefined;
  const apps = (): RunningApps => (own ??= runningApps(s, parts));
  const listening: (() => void)[] = [];
  return {
    // A deletion, a project's removal and the sweep of copies end or respect the app that runs in the folder before they take it away.
    gives: { apps: { active: (conversation, copy) => own?.active(conversation, copy) ?? false, running: () => own?.running() ?? false, end: async (of) => own?.end(of) } },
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
      // From here on the close finds it, so nothing starts after.
      apps();
      listening.push(s.news.on('gone', ({ conversation, removed }) => void (removed && apps().stop(conversation))));
    },
    async stop() {
      for (const end of listening.splice(0)) end();
      await own?.end('all');
    },
  };
};
export const apps = buildApps();
