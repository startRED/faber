// The real rules of the browser pane over the real views, with tabs kept in memory: what the stub engine answers the pane's
// commands with.
import type { ScreenEventName } from '../../../src/contract/events.ts';
import type { Shell } from '../../../src/contract/ports.ts';
import { browserPane, type BrowserPane } from '../../../src/host/pane/commands.ts';
import type { Request } from '../../../src/core/browser.ts';
import type { SiteTabs } from '../../../src/shared/model.ts';
import type { PaneSettings } from '../../../src/host/pane/state.ts';
import { systemClock } from '../../../src/lib/clock.ts';
import { stepped } from './pane-world.ts';

export type StubPane = BrowserPane & { set(settings: Partial<PaneSettings>): void; tabs(conversation: string): SiteTabs | null; agent(conversation: string, tab: string, request: Request): Promise<unknown> };

export function stubPane(dataDir: string, shell: Shell, tell: (name: ScreenEventName, payload: unknown) => void): StubPane {
  let settings: PaneSettings = { blockedHosts: ['blocked.test'], extensionDevMode: false, extensionReload: true, browserExtensions: [] };
  const kept = new Map<string, SiteTabs>();
  const pane = browserPane({
    clock: systemClock,
    dataDir,
    shell,
    settings: () => settings,
    keepExtensions: async (list) => void (settings = { ...settings, browserExtensions: list }),
    tabs: async (conversation) => kept.get(conversation) ?? null,
    async tab(conversation, step) {
      const [tabs, tab] = stepped(kept.get(conversation) ?? { tabs: [] }, step);
      kept.set(conversation, tabs);
      return { tabs, tab };
    },
    async seen(conversation, tab, url, title) {
      const own = kept.get(conversation)?.tabs.find(({ id }) => id === tab);
      if (own) Object.assign(own, { url, ...(title ? { title } : {}) });
      return !!own;
    },
    tell,
    livePicturePart: async () => null,
    keepLivePicture: async () => false,
    log: (line) => console.log(line),
    firefox: { profiles: async () => [], sites: async () => [], cookies: async () => [] },
  });
  pane.settingsChanged();
  return {
    ...pane,
    set(change) {
      settings = { ...settings, ...change };
      pane.settingsChanged();
    },
    tabs: (conversation) => kept.get(conversation) ?? null,
    async agent(conversation, tab, request) {
      const page = await pane.browser.act(conversation, tab, request);
      return { ...page, picture: page.picture?.length ?? 0, shot: page.shot?.length ?? 0 };
    },
  };
}
