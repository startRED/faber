// Faber's browser: the conversations' tabs and pictures, the pane's commands over the views of the desktop's main process
// (src/host/pane), and the agent's tool.
import type { ModuleFactory } from '../contract/ports.ts';
import { cookies, profiles, sites } from '../host/pane/firefox.ts';
import { browserPane } from '../host/pane/commands.ts';
import { Fail } from '../shared/failure.ts';
import { followEdits } from './browser/edits.ts';
import { browserPictures } from './browser/pictures.ts';
import { keptTabs } from './browser/tabs.ts';
import { browserTests } from './browser/testing.ts';

export const browser: ModuleFactory<'browser'> = (s) => {
  const tabs = keptTabs(s.conversations);
  const pictures = browserPictures(s);
  const pane = browserPane({
    clock: s.clock,
    dataDir: s.dataDir,
    shell: s.shell,
    settings() {
      const now = s.store.settings.now();
      return { blockedHosts: now.blockedHosts ?? [], extensionDevMode: now.extensionDevMode ?? false, extensionReload: now.extensionReload ?? true, browserExtensions: now.browserExtensions ?? [] };
    },
    async keepExtensions(browserExtensions) {
      await s.store.settings.change((now) => ({ ...now, browserExtensions })).catch(() => {
        throw new Fail('error.settings.saveFailed');
      });
    },
    tabs: tabs.of,
    async tab(conversation, step) {
      const answer = await tabs.step(conversation, step);
      if (answer?.tabs.tabs.length === 0) pane.browser.clearLiveReload(conversation);
      return answer;
    },
    seen: tabs.seen,
    tell: s.show,
    livePicturePart: async (conversation) => pictures.livePart(conversation),
    keepLivePicture: pictures.keepLive,
    log: s.log,
    firefox: { profiles: () => profiles(), sites, cookies },
  });
  const { clearLiveReload, projectEdited } = pane.browser;
  const listening: (() => void)[] = [];

  return {
    port: {
      // src/engine/browse.ts (lane checks) checks the call and answers it through `pane.browser.act`, `tabs.agent` and
      // `pictures.publish`; until it is here the agent is told the tool is missing.
      act: async () => {
        throw new Fail('error.host.notPorted', 'browser.act');
      },
      capture: (address) => pane.browser.captureLocal(address),
      edited: projectEdited,
      clear: clearLiveReload,
      heard: pane.news,
    },
    handlers: {
      ...pane.handlers,
      ...(s.test ? browserTests(pane, pane.probe) : {}),
      site_tabs: ({ id }) => tabs.of(id),
      site_picture: ({ id, call }) => pictures.shown(id, call),
      site_pictures: ({ id }) => pictures.history(id),
    },
    async start() {
      listening.push(
        s.news.on('settings', pane.settingsChanged),
        s.news.on('gone', ({ conversation }) => clearLiveReload(conversation)),
        s.news.on('turnEnded', ({ conversation, stopped }) => void (stopped && clearLiveReload(conversation))),
        s.news.on('listed', ({ conversation }) => {
          if (conversation && s.conversations.get(conversation)?.archivedAt !== undefined) clearLiveReload(conversation);
        }),
        followEdits(s, projectEdited),
      );
      pane.settingsChanged();
    },
    async stop() {
      for (const end of listening.splice(0)) end();
      pane.close();
    },
  };
};
