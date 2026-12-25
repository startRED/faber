// One short question to a model outside any conversation: a title, a route, a lesson. Its session has no tools, reads nothing
// of the person's and ends with the answer.
import type { EngineEvent, Launch, Session, ToolDelivery } from '../../contract/driver.ts';
import type { Services, SideQuestion } from '../../contract/ports.ts';
import { freshPrice } from '../../core/usage.ts';
import { unlessMissing } from '../not_ported.ts';
import { byteLength } from '../../lib/text.ts';
import type { WorkerMemory } from '../worker_memory.ts';

const NO_TOOLS: ToolDelivery = {
  manifestStacks: [], catalogReady: true, servers: [], disabledServers: [], own: { servers: [], folder: '' }, guide: { kind: 'off' }, agentOverrides: [], ownConfig: true, release: () => {},
};
/** A longer answer is no answer: it is cut off, not paid for to its end. */
const LONGEST: Partial<Record<SideQuestion['part'], number>> = { creativeJudge: 4096, lesson: 4096 };
const longestOf = ({ part, conversation }: SideQuestion): number => (conversation === undefined ? Infinity : (LONGEST[part] ?? 2048));

const launchOf = (s: Services, { model, effort, instructions }: SideQuestion): Launch => ({
  area: 'chat', cwd: s.dataDir, permissions: 'isolated', tuning: {}, tools: NO_TOOLS, helper: 'off', model, effort, instructions,
  temporary: false, userHooks: false, browse: false, conversations: false, leads: false, verify: false, progress: false, faber: false,
});

export interface Asker {
  ask(question: SideQuestion): Promise<string | null>;
  /** Ends what is being asked: each answers null. */
  close(): void;
}
export const asker = (s: Services, ready: (vendor: SideQuestion['vendor']) => Promise<void>, owns: WorkerMemory['owns']): Asker => {
  const under = new Set<() => void>();
  const talk = (question: SideQuestion): Promise<string | null> => {
    const { vendor, model, part, conversation } = question;
    const allowed = (): boolean => s.routing.whyNot(vendor, model, false, 'background') === null;
    const longest = longestOf(question);
    const startedAt = s.clock.now();
    const { promise, resolve } = Promise.withResolvers<string | null>();
    let words = '';
    let counted = false;
    let session: Session | undefined;
    let disown = (): void => {};
    const count = (event: EngineEvent | undefined): void => {
      const { cost, incomplete } = event ? freshPrice(event, model) : { cost: null, incomplete: true };
      if (!counted) s.routing.spent({ part, vendor, model, startedAt, ...(cost === null ? {} : { costUsd: cost }), incomplete });
      counted = true;
      if (conversation !== undefined && cost !== null && s.conversations.get(conversation)) unlessMissing(() => s.plans.spend(conversation, cost), undefined);
    };
    let over = false;
    const end = (answer: string | null): void => {
      if (over) return;
      over = true;
      under.delete(stop);
      cancel();
      question.stop?.removeEventListener('abort', stop);
      resolve(answer);
      session?.close();
      disown();
    };
    /** Its call is counted at once; a price that still comes is added to the conversation. */
    const stop = (): void => {
      if (!counted) count(undefined);
      end(null);
    };
    const cancel = s.clock.after(question.withinMs, stop);
    under.add(stop);
    question.stop?.addEventListener('abort', stop);
    const hear = (event: EngineEvent): void => {
      switch (event.type) {
        case 'text':
          if (over) return;
          words += event.text;
          if (byteLength(words) > longest) stop();
          return;
        case 'done':
          count(event);
          return end(event.ok ? words : null);
        case 'error':
          return stop();
        // It hears of the whole account too, which the ledger must not miss.
        case 'quota':
          s.routing.quota(vendor, event);
          return allowed() ? undefined : stop();
        case 'signals':
          s.routing.signals(vendor, event.signals);
          return allowed() ? undefined : stop();
        default:
      }
    };
    session = s.drivers[vendor].open({
      launch: launchOf(s, question),
      sink: (event) => {
        try {
          hear(event);
        } catch (e) {
          s.log(`a question on the side was dropped: ${e instanceof Error ? e.message : 'unknown'}`);
          end(null);
        }
      },
    });
    disown = owns(session);
    session.send({ text: question.text, ...(question.images && { images: question.images }) });
    return promise;
  };
  return {
    async ask(question) {
      try {
        const { vendor, model, stop } = question;
        // Those two answer no question on the side.
        if (vendor === 'gemini' || vendor === 'local') return null;
        if (stop?.aborted || !s.launcher.cli(vendor) || s.routing.whyNot(vendor, model, false, 'background') !== null) return null;
        await ready(vendor);
        return stop?.aborted ? null : await talk(question);
      } catch (e) {
        s.log(`a question on the side was not asked: ${e instanceof Error ? e.message : 'unknown'}`);
        return null;
      }
    },
    close() {
      for (const stop of [...under]) stop();
    },
  };
};
