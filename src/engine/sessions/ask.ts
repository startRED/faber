// One short question to a model outside any conversation: a title, a route, a lesson. Its session has no tools, reads nothing
// of the person's and ends with the answer.
import { isDeepStrictEqual } from 'node:util';
import type { EngineEvent, Launch, Session, ToolDelivery } from '../../contract/driver.ts';
import type { Services, SideQuestion } from '../../contract/ports.ts';
import { freshPrice } from '../../core/usage.ts';
import { unlessMissing } from '../not_ported.ts';
import { byteLength } from '../../lib/text.ts';
import type { WorkerMemory } from '../worker_memory.ts';

export const NO_TOOLS: ToolDelivery = {
  manifestStacks: [], catalogReady: true, servers: [], disabledServers: [], own: { servers: [], folder: '' }, guide: { kind: 'off' }, agentOverrides: [], ownConfig: true, release: () => {},
};
/** A longer answer is no answer: it is cut off, not paid for to its end. */
const LONGEST: Partial<Record<SideQuestion['part'], number>> = { creativeJudge: 4096, lesson: 4096 };
const longestOf = ({ part, conversation }: SideQuestion): number => (conversation === undefined && part !== 'watcher' ? Infinity : (LONGEST[part] ?? 2048));

/** Who will read, before there is a question. */
type Reader = Pick<SideQuestion, 'vendor' | 'model' | 'effort' | 'instructions'>;
const launchOf = (s: Services, { model, effort, instructions }: Reader): Launch => ({
  area: 'chat', cwd: s.dataDir, permissions: 'isolated', tuning: {}, tools: NO_TOOLS, helper: 'off', model, effort, instructions,
  temporary: false, userHooks: false, browse: false, conversations: false, leads: false, verify: false, progress: false, faber: false,
});

export interface Asker {
  ask(question: SideQuestion): Promise<string | null>;
  /** Starts the reader now: a cold one takes seconds. It answers the first question it fits, or closes unused. */
  ready(reader: Reader): Promise<void>;
  /** Ends what is being asked: each answers null. */
  close(): void;
}
/** A reader that waits for its question. */
interface Spare {
  readonly vendor: SideQuestion['vendor'];
  readonly launch: Launch;
  readonly session: Session;
  readonly disown: () => void;
  readonly cancel: () => void;
  /** Who hears it from now on. */
  readonly hear: (sink: (event: EngineEvent) => void) => void;
}
export const asker = (s: Services, known: (vendor: SideQuestion['vendor']) => Promise<void>, owns: WorkerMemory['owns'], idle: number): Asker => {
  const under = new Set<() => void>();
  let closed = false;
  let spare: Spare | undefined;
  const dropSpare = (): void => {
    const was = spare;
    spare = undefined;
    was?.cancel();
    was?.session.close();
    was?.disown();
  };
  const ready = async (reader: Reader): Promise<void> => {
    const { vendor } = reader;
    await known(vendor);
    if (closed || spare) return;
    const launch = launchOf(s, reader);
    let heard = (event: EngineEvent): void => {
      if (event.type === 'quota') s.routing.quota(vendor, event);
      if (event.type === 'signals') s.routing.signals(vendor, event.signals);
      // It ended before anyone asked it anything.
      if (event.type === 'error') dropSpare();
    };
    const session = s.drivers[vendor].open({ launch, sink: (event) => heard(event) });
    spare = { vendor, launch, session, disown: owns(session), cancel: s.clock.after(idle, dropSpare), hear: (now) => void (heard = now) };
  };
  s.news.on('clis', ({ vendors }) => {
    if (spare && vendors.includes(spare.vendor)) dropSpare();
  });
  const talk = (question: SideQuestion): Promise<string | null> => {
    const { vendor, model, part, conversation } = question;
    const allowed = (): boolean => s.routing.whyNot(vendor, model, false, 'background') === null;
    const longest = longestOf(question);
    const startedAt = s.clock.now();
    const { promise, resolve } = Promise.withResolvers<string | null>();
    let words = '';
    let sent = false;
    let counted = false;
    let priced = false;
    let paid = (): void => {};
    let session: Session | undefined;
    let disown = (): void => {};
    const count = (event: EngineEvent | undefined): void => {
      if (!sent) return;
      const { cost, incomplete } = event ? freshPrice(event, model) : { cost: null, incomplete: true };
      // A price is added once, however often the CLI says it.
      if (priced) return;
      priced = cost !== null;
      if (!counted) {
        counted = true;
        s.routing.spent({ part, vendor, model, startedAt, ...(cost === null ? {} : { costUsd: cost }), incomplete });
        paid();
      } else if (cost !== null) s.routing.spent({ part, vendor, model, startedAt, costUsd: cost, incomplete, late: true });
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
      if (!over) question.heard?.(event);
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
    const sink = (event: EngineEvent): void => {
      try {
        hear(event);
      } catch (e) {
        s.log(`a question on the side was dropped: ${e instanceof Error ? e.message : 'unknown'}`);
        stop();
      }
    };
    const launch = launchOf(s, question);
    if (spare?.vendor === vendor && isDeepStrictEqual(spare.launch, launch)) {
      ({ session, disown } = spare);
      spare.cancel();
      spare.hear(sink);
      spare = undefined;
    } else {
      try {
        session = s.drivers[vendor].open({ launch, sink });
        if (over) {
          session.close();
          return promise;
        }
        disown = owns(session);
      } catch (e) {
        end(null);
        throw e;
      }
    }
    const opened = session;
    const send = (): void => {
      if (over) return;
      try {
        paid = s.routing.paying?.(vendor) ?? paid;
        sent = true;
        opened.send({ text: question.text, ...(question.images && { images: question.images }) });
        question.sent?.();
      } catch (e) {
        stop();
        s.log(`a question on the side was not sent: ${e instanceof Error ? e.message : 'unknown'}`);
      }
    };
    if (question.dispatch) question.dispatch(send, () => !over);
    else send();
    return promise;
  };
  return {
    async ask(question) {
      try {
        const { vendor, model, stop } = question;
        // Those two answer no question on the side.
        if (vendor === 'gemini' || vendor === 'local') return null;
        if (stop?.aborted || !s.launcher.cli(vendor) || s.routing.whyNot(vendor, model, false, 'background') !== null) return null;
        await known(vendor);
        return stop?.aborted ? null : await talk(question);
      } catch (e) {
        s.log(`a question on the side was not asked: ${e instanceof Error ? e.message : 'unknown'}`);
        return null;
      }
    },
    ready,
    close() {
      closed = true;
      dropSpare();
      for (const stop of [...under]) stop();
    },
  };
};
