// The pane as the rest of the engine uses it: the window commands it answers (`site_*`, `cookie_*`), the news the desktop's
// main process sends, and the settings it follows. The browser module of src/engine builds it over a `Home`.
import type { PaneNews } from '../../contract/pane.ts';
import type { AllHandlers } from '../../contract/handlers.ts';
import { named, SIZES, viewportName } from '../../core/screens.ts';
import { type PaneBrowser, paneBrowser } from './agent.ts';
import { addExtension, deleteProfile, extensionRows, followMode, setExtension } from './developer.ts';
import { checkNavigation, close, heard } from './lifecycle.ts';
import { clearConversation, forgetCookies, go, history, park, pick, place, setRound, setSize, showPage, step, stepTabs } from './person.ts';
import { cookieProfiles, cookieSites, heldSites, importCookies } from './signins.ts';
import { createPane, type Home, type Pane, type TabStep } from './state.ts';

export type PaneHandlers = Pick<
  AllHandlers,
  | 'site_place' | 'site_round' | 'site_size' | 'site_park' | 'site_open' | 'site_step' | 'site_go' | 'site_tab' | 'site_history' | 'site_pick' | 'site_errors' | 'site_extensions'
  | 'site_extension_add' | 'site_extension_set' | 'site_extension_profile_delete' | 'site_clear' | 'cookie_profiles' | 'cookie_sites' | 'cookie_import' | 'cookie_held' | 'cookie_forget'
>;

export interface BrowserPane {
  readonly browser: PaneBrowser;
  readonly handlers: PaneHandlers;
  /** What a view reported (`EngineCalls.paneNews`). */
  news(news: PaneNews): void;
  /** The settings were read at start, or saved. */
  settingsChanged(): void;
  close(): void;
  /** Tests only: where the view really is, and a look at its page. `quick` answers only where it is. */
  probe(asked: { capture: boolean; quick: boolean }): Promise<unknown>;
  /** Tests only: ends the process that draws each view's page, as a crash does. */
  crash(): Promise<void>;
}

/** What a tab step's name asks for; null for one that names no tab it needs. */
function tabStep(kind: string, tab: string | null | undefined): TabStep | null {
  if (kind === 'new' || kind === 'reopen') return { kind };
  return (kind === 'bring' || kind === 'close' || kind === 'closeOthers') && tab ? { kind, tab } : null;
}

const handlers = (pane: Pane): PaneHandlers => ({
  site_place: ({ load, boxId, ...box }) => place(pane, load, boxId, box),
  site_round: ({ radius, color }) => setRound(pane, radius, color),
  async site_size({ pick: chosen, size }) {
    if (chosen) await setSize(pane, size ? named(size) : null);
    return { now: pane.size && viewportName(pane.size), sizes: SIZES.map((v) => ({ name: viewportName(v), screen: v.screen, width: v.width, height: v.height })) };
  },
  site_park: ({ load, boxId }) => park(pane, load, boxId),
  site_open({ id, url }) {
    checkNavigation(pane, url);
    return showPage(pane, id, url);
  },
  site_step: ({ id, step: way }) => step(pane, id, way),
  site_go({ id, url }) {
    checkNavigation(pane, url);
    return go(pane, id, url);
  },
  site_tab({ id, step: kind, tab }) {
    const asked = tabStep(kind, tab);
    return asked && stepTabs(pane, id, asked);
  },
  site_history: ({ id }) => history(pane, id),
  site_pick: ({ id, on }) => pick(pane, id, on),
  site_errors: ({ id }) => (pane.open && pane.owner === id ? pane.errors.list() : []),
  site_extensions: () => extensionRows(pane),
  async site_extension_add() {
    const { path } = await pane.home.shell('pickFolder', null);
    return path === null ? null : addExtension(pane, path);
  },
  site_extension_set: ({ folder, step: change }) => setExtension(pane, folder, change),
  site_extension_profile_delete: () => deleteProfile(pane),
  site_clear: ({ id }) => clearConversation(pane, id),
  cookie_profiles: () => cookieProfiles(pane),
  cookie_sites: ({ profile }) => cookieSites(pane, profile),
  cookie_import: ({ id, ticket, sites }) => importCookies(pane, id, ticket, sites),
  cookie_held: ({ id }) => heldSites(pane, id),
  cookie_forget: ({ id }) => forgetCookies(pane, id),
});

export function browserPane(home: Home): BrowserPane {
  const pane = createPane(home);
  return {
    browser: paneBrowser(pane),
    handlers: handlers(pane),
    news: (news) => heard(pane, news),
    settingsChanged() {
      // The views hold every navigation to this list, whoever starts it.
      void home.shell('paneBlockedHosts', { hosts: [...home.settings().blockedHosts] }).catch(() => {});
      followMode(pane);
    },
    close: () => close(pane),
    async probe(asked) {
      const { made, owner, shown } = pane;
      if (!pane.open) return { shown: false };
      try {
        return { shown, owner, ...(await home.shell('paneCall', { view: pane.view, method: 'Faber.testProbe', params: asked }) as object) };
      } catch (error) {
        if (!pane.open || pane.made !== made) throw new Error('the test browser closed', { cause: error });
        throw error;
      }
    },
    async crash() {
      for (const each of [pane, pane.behind]) if (each?.open) await home.shell('paneCall', { view: each.view, method: 'Faber.testCrash', params: {} });
    },
  };
}
