// The one setting an agent may ask to change: how it searches the web. The person's card, their "Always" for it, or their full
// trust in Faber's own setup allows it, for the change that was asked, in the turn that asked, while nothing it was read
// against has moved. The decision is written down before anything changes.
import { faberTrust } from '../core/model.ts';
import { isRecord } from '../lib/json.ts';
import type { CallAnswerer, Services } from '../contract/ports.ts';
import type { EngineNews } from '../contract/news.ts';
import type { TurnRef } from '../contract/state.ts';
import type { Permissions } from '../contract/driver.ts';
import { Fail } from '../shared/failure.ts';
import type { Settings, WebSearch } from '../shared/model.ts';
import type { Levels } from './approvals/access.ts';
import { type Cards, type OwnCard, stale } from './approvals/cards.ts';
import { decisionLog } from './approvals/decision_log.ts';

const SETTINGS_TOOL = 'Settings';
export const WEB_SEARCH_CARD = 'faber.settings.web_search';
/** The cards that change Faber itself: one at a time in a reply. */
const SELF_CHANGES = new Set([WEB_SEARCH_CARD, ...['install', 'switch', 'remove', 'update', 'repair'].map((what) => `faber.tools.${what}`)]);
const WEB: readonly unknown[] = ['off', 'cached', 'live'] satisfies WebSearch[];

/**
 * contract-request: on the news `settings`, the names the person picked in that save, whether or not their value moved. A save
 * that does not say counts as a pick of this one: a card that waits is asked again.
 */
interface Picked {
  readonly picked?: readonly (keyof Settings)[];
}

type How = 'once' | 'always' | 'trust';
type Answer = (ok: boolean, text: string) => void;
/** What the change was asked against. Whatever differs later refuses it. */
interface Asked {
  readonly turn: TurnRef;
  readonly call: string;
  readonly answer: Answer;
  readonly from: WebSearch;
  readonly to: WebSearch;
  readonly picks: number;
  readonly epoch: string | undefined;
  readonly revision: string | undefined;
  readonly mode: Permissions;
}

const webOf = (settings: Settings): WebSearch => settings.webSearch ?? 'live';
/** Exactly one field, and one of its three values. */
const wanted = (input: unknown): WebSearch | undefined => (isRecord(input) && Object.keys(input).length === 1 && WEB.includes(input['web_search']) ? (input['web_search'] as WebSearch) : undefined);

export interface SettingsChange {
  readonly call: CallAnswerer;
  /** A change waits for the person, or is being saved. */
  busy(id: string): boolean;
}
export const settingsChange = (s: Services, levels: Levels, cards: Cards, own: (turn: TurnRef, card: OwnCard) => boolean, held: () => boolean): SettingsChange => {
  const log = decisionLog(s.dataDir);
  const open = new Map<string, Asked>();
  /** Counts the picks of the setting: one that went away and came back is a pick too, and so is the same value again. */
  let picks = 0;
  s.news.on('settings', ({ before, after, picked }: EngineNews['settings'] & Picked) => {
    if (webOf(before) !== webOf(after) || (picked?.includes('webSearch') ?? true)) picks += 1;
  });
  s.news.on('gone', ({ conversation }) => open.delete(conversation));

  const live = ({ turn, mode, epoch, revision, from, picks: seen }: Asked, settings: Settings = s.store.settings.now()): boolean => {
    const c = s.conversations.get(turn.conversation);
    const session = s.sessions.live(turn.conversation);
    return (
      c?.area === 'project' &&
      !c.stopped &&
      s.turns.stands(turn) &&
      c.messages.some((m) => m.id === turn.reply && m.status === 'streaming') &&
      session?.sid === turn.sid &&
      session.permissions === mode &&
      mode !== 'plan' &&
      mode !== 'isolated' &&
      levels.revision(turn.conversation) === revision &&
      levels.epoch(turn.conversation) === epoch &&
      webOf(settings) === from &&
      picks === seen
    );
  };
  /** The person's own answer just now, or what allowed it by itself and still does. */
  const authorized = (id: string, how: How, byCard: boolean): boolean => byCard || (how === 'trust' && faberTrust(s.store.settings.now())) || (how === 'always' && levels.stands(id, WEB_SEARCH_CARD));

  const save = async (asked: Asked, how: How, byCard: boolean): Promise<{ readonly before: Settings; readonly after: Settings }> => {
    let before: Settings | undefined;
    // Looked at again inside the change: nothing else is saved between this look and the write.
    const after = await s.store.settings.change((now) => {
      if (held() || !live(asked, now) || !authorized(asked.turn.conversation, how, byCard)) throw stale();
      before = now;
      return { ...now, webSearch: asked.to };
    });
    return { before: before ?? after, after };
  };
  /** The step of the reply that shows the change, also when the CLI did not list the call itself. */
  const showStep = ({ turn: { conversation, sid, reply }, call, to }: Asked, text: string): void => {
    const listed = s.conversations.get(conversation)?.messages.some((m) => m.id === reply && m.tools?.some((tool) => tool.id === call));
    if (!listed) s.turns.heard(conversation, sid, { type: 'tool', id: call, name: SETTINGS_TOOL, input: { web_search: to } });
    s.turns.heard(conversation, sid, { type: 'toolResult', id: call, ok: true, declined: false, text, parts: [] });
  };

  const run = async (asked: Asked, allow: boolean, how: How, byCard: boolean): Promise<void> => {
    const { turn, answer, from, to } = asked;
    const id = turn.conversation;
    if (held()) return answer(false, 'Faber is about to restart for an update; no setting was changed.');
    open.set(id, asked);
    const record = (result: string): Promise<boolean> => log({ at: s.clock.now(), kind: 'settings.web_search', conv: id, from, to, how, result });
    try {
      if (!(await record(allow ? 'allowed' : 'declined'))) return answer(false, 'Nothing was changed: Faber could not record the web-search decision.');
      if (!allow) return answer(false, 'The person said no. Do not retry; they can change web search in Settings.');
      let saved;
      try {
        if (open.get(id) !== asked) throw stale();
        saved = await save(asked, how, byCard);
      } catch (e) {
        const moved = e instanceof Fail && e.key === stale().key;
        answer(false, moved ? 'The turn or saved preference changed; nothing was changed.' : 'Could not save web search. Nothing was changed.');
        await record('failed');
        return;
      }
      const text = "Saved Faber's web search preference. A stricter choice stops replies in progress, including this one. Future replies use the saved choice.";
      // The agent hears it before the news: a stricter web ends this very turn.
      answer(true, text);
      open.delete(id);
      showStep(asked, text);
      if (byCard && how === 'always' && levels.epoch(id) === asked.epoch) levels.remember(id, WEB_SEARCH_CARD);
      // contract-request: one way to save settings, which says this for everybody.
      s.tell({ type: 'settings', settings: saved.after });
      s.news.say('settings', saved);
      if (!(await record('saved'))) s.log('the result of a web-search change could not be recorded');
    } finally {
      if (open.get(id) === asked) open.delete(id);
    }
  };
  const start = (asked: Asked, allow: boolean, how: How, byCard: boolean): void => {
    run(asked, allow, how, byCard).catch(() => {
      s.log('a web-search change broke off');
      asked.answer(false, 'The turn or saved preference changed; nothing was changed.');
    });
  };

  return {
    busy: (id) => open.has(id),
    call(turn, { id: call, input }, reply) {
      const answer: Answer = (ok, text) => reply(ok, text);
      const to = wanted(input);
      if (to === undefined) return answer(false, 'Use only web_search: off, cached or live.');
      const { conversation: id } = turn;
      const session = s.sessions.live(id);
      if (!session || !s.conversations.get(id)) return answer(false, 'The turn has ended.');
      const asked: Asked = { turn, call, answer, from: webOf(s.store.settings.now()), to, picks, epoch: levels.epoch(id), revision: levels.revision(id), mode: session.permissions };
      if (!live(asked)) return answer(false, "This project turn cannot change Faber's settings.");
      if (open.has(id) || cards.waiting(id, turn.reply).some((p) => SELF_CHANGES.has(p.tool))) return answer(false, 'Another change to Faber is already waiting or being saved. Finish it before requesting another.');
      if (faberTrust(s.store.settings.now())) return start(asked, true, 'trust', false);
      if (levels.stands(id, WEB_SEARCH_CARD)) return start(asked, true, 'always', false);
      open.set(id, asked);
      const put = own(turn, {
        requestId: call,
        tool: WEB_SEARCH_CARD,
        input: { from: asked.from, to },
        answered({ allow, always }) {
          const still = open.get(id) === asked;
          if (still) open.delete(id);
          if (!still || !live(asked)) {
            answer(false, 'The turn or saved preference changed; request fresh permission.');
            throw stale();
          }
          start(asked, allow, allow && always ? 'always' : 'once', allow);
        },
        dropped: () => void (open.get(id) === asked && open.delete(id)),
      });
      if (!put) {
        open.delete(id);
        answer(false, "This project turn cannot change Faber's settings.");
      }
    },
  };
};
