// A conversation's tabs in Faber's browser, kept in its own file (src/core/browser/tabs.ts): what the person, a page that
// loaded and the agent do to them. A page loading never moves the conversation in the sidebar.
import type { Conversations } from '../../contract/ports.ts';
import type { Read } from '../../contract/state.ts';
import { agentTab, bring, close, closeOthers, getTab, keptUrl, newTab, record, reopen, show } from '../../core/browser/tabs.ts';
import type { TabStep } from '../../host/pane/state.ts';
import { cloned } from '../../shared/codec/codec.ts';
import { Fail } from '../../shared/failure.ts';
import type { SiteTabs } from '../../shared/model.ts';

/** The conversation, read when it has to be; null for one that is gone or cannot be read. */
export async function found(conversations: Conversations, id: string): Promise<Read | null> {
  try {
    return await conversations.open(id);
  } catch (error) {
    if (error instanceof Fail) return null;
    throw error;
  }
}

/** Does `step` and answers the tab it concerns; undefined when it names no tab there is. */
function stepped(tabs: SiteTabs, step: TabStep): string | null | undefined {
  const named = (known: boolean, tab: string) => (known ? tab : undefined);
  switch (step.kind) {
    case 'new': return newTab(tabs);
    case 'bring': return named(bring(tabs, step.tab), step.tab);
    case 'close': return close(tabs, step.tab) ? (tabs.front ?? null) : undefined;
    case 'closeOthers': return named(closeOthers(tabs, step.tab), step.tab);
    case 'reopen': return reopen(tabs) ?? undefined;
    case 'show': {
      const url = keptUrl(step.url);
      return url === null ? undefined : show(tabs, url);
    }
    case 'clear':
      for (const name of Object.keys(tabs)) delete tabs[name as keyof SiteTabs];
      tabs.tabs = [];
      return null;
  }
}

export interface Tabs {
  /** Null for a conversation that is gone or never had a page. */
  of(id: string): Promise<SiteTabs | null>;
  /** Null when the conversation is gone or the step names no tab of it. */
  step(id: string, step: TabStep): Promise<{ tabs: SiteTabs; tab: string | null } | null>;
  /** A page finished loading in `tab` (the front one when null). Answers whether the tabs changed; no change writes nothing. */
  seen(id: string, tab: string | null, url: string, title: string | null): Promise<boolean>;
  /** The tab the agent's call acts in: for a new page its own, made when it has none; else the one it already has, or null. */
  agent(id: string, opens: boolean): Promise<string | null>;
}

export function keptTabs(conversations: Conversations): Tabs {
  const keep = (id: string, tabs: SiteTabs): void =>
    void conversations.edit(id, 'browser', (record) => {
      if (tabs.tabs.length || tabs.closed?.length) record.browser = tabs;
      else delete record.browser;
    });
  /** A copy to change, so a step that comes to nothing leaves the record as it was. */
  const copyOf = (record: Read): SiteTabs => (record.browser ? (cloned(record.browser) as SiteTabs) : { tabs: [] });

  return {
    of: async (id) => (await found(conversations, id))?.browser ?? null,
    async step(id, step) {
      const conversation = await found(conversations, id);
      if (!conversation) return null;
      const tabs = copyOf(conversation);
      const tab = stepped(tabs, step);
      if (tab === undefined) return null;
      keep(id, tabs);
      return { tabs: structuredClone(tabs), tab };
    },
    async seen(id, tab, url, title) {
      const conversation = await found(conversations, id);
      if (!conversation) return false;
      const tabs = copyOf(conversation);
      const changed = record(tabs, tab, url, title);
      if (changed) keep(id, tabs);
      return changed;
    },
    async agent(id, opens) {
      const conversation = await found(conversations, id);
      if (!conversation) return null;
      const tabs = copyOf(conversation);
      if (!opens) return tabs.agent !== undefined && getTab(tabs, tabs.agent) ? tabs.agent : null;
      const before = JSON.stringify(tabs);
      const tab = agentTab(tabs);
      if (JSON.stringify(tabs) !== before) keep(id, tabs);
      return tab;
    },
  };
}
