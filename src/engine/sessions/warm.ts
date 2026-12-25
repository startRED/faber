// The person starts to type: what will answer starts now, so the first words come sooner. Nothing here is shown or saved, and
// nothing outlives two minutes without a message.
import type { ServerKey } from '../../contract/driver.ts';
import type { Services, SideQuestion } from '../../contract/ports.ts';
import { ROUTER } from '../../core/route.ts';
import { Fail } from '../../shared/failure.ts';
import type { WarmRequest } from '../../shared/engine.ts';
import type { Area, Pick } from '../../shared/model.ts';
import { routerInstructions } from '../auto/guess.ts';
import { heldBy } from '../auto/held.ts';
import { installHold } from '../install_gate.ts';
import { NO_TOOLS } from './ask.ts';
import { levelOf } from './level.ts';

/** contract-request: `Sessions.takeDraft`, `Sessions.returnDraft` and `Sessions.dropDraft`. */
export interface WithDraft {
  /** The blank conversation started while the person typed, for the message that begins it. It is theirs from then on. */
  takeDraft(area: Area): string | undefined;
  /** Its first message could not be saved: it waits for the next try, with its process. False when it cannot: it is the caller's to remove. */
  returnDraft(id: string): boolean;
  /** The blank conversation goes, and the process started for it. */
  dropDraft(): void;
}
export interface WarmParts {
  /** How long a prepared process waits for the message. */
  readonly idle: number;
  /** Opens the conversation's session without a turn. `stands`: it is still wanted. */
  readonly prepare: (conversation: string, pick: Pick, stands: () => boolean) => Promise<unknown>;
  /** From now on the session closes when nobody uses it for a while. */
  readonly rest: (conversation: string) => void;
  readonly askReady: (question: Reader) => Promise<void>;
}
type Reader = globalThis.Pick<SideQuestion, 'vendor' | 'model' | 'effort' | 'instructions'>;

const ROUTER_SERVER: ServerKey = { area: 'chat', userHooks: false, permissions: 'isolated' };

export const warming = (s: Services, { idle, prepare, rest, askReady }: WarmParts) => {
  const held = installHold(s);
  let closing = false;
  let draft: { readonly id: string; readonly letGo: () => void } | undefined;
  /** What lets go of the shared server each conversation (or the router, without a name) had started. */
  const servers = new Map<string, () => void>();

  const letServerGo = (whose: string): void => servers.get(whose)?.();
  const startServer = (whose: string, key: ServerKey): void => {
    // The new hold first: the same server goes on, and one of another key ends when nobody else is on it.
    const release = s.drivers.codex.prepare?.(key, NO_TOOLS);
    letServerGo(whose);
    if (!release) return;
    const done = (): void => {
      cancel();
      if (servers.get(whose) === done) servers.delete(whose);
      release();
    };
    const cancel = s.clock.after(idle, done);
    servers.set(whose, done);
  };

  const takeDraft: WithDraft['takeDraft'] = (area) => {
    const c = draft && s.conversations.get(draft.id);
    if (!draft || !c || area !== 'chat' || c.messages.length > 0) return undefined;
    const { id, letGo } = draft;
    draft = undefined;
    letGo();
    return id;
  };
  const returnDraft: WithDraft['returnDraft'] = (id) => {
    const c = s.conversations.get(id);
    if (closing || draft || !c || c.area !== 'chat' || c.messages.length > 0) return false;
    draft = { id, letGo: s.conversations.hold(id) };
    return true;
  };
  const dropDraft = (): void => {
    if (!draft) return;
    const { id, letGo } = draft;
    draft = undefined;
    letServerGo(id);
    letGo();
    s.conversations.remove(id).catch(() => s.log('a conversation nobody began was not removed'));
  };
  /** One at a time: whoever types in a new chat again gets the same. */
  const blank = (): string => {
    if (draft && s.conversations.get(draft.id)) return draft.id;
    const { id } = s.conversations.create({ area: 'chat' });
    draft = { id, letGo: s.conversations.hold(id) };
    return id;
  };

  /** Auto's first message is read by the router before anyone answers it: only the router gets ready. */
  const readyRouter = async (): Promise<void> => {
    if (s.switches.off('router')) return;
    const row = ROUTER.find(([vendor, model]) => s.launcher.cli(vendor) !== undefined && s.routing.whyNot(vendor, model, false, 'background') === null);
    if (!row) return;
    const [vendor, model, effort] = row;
    if (vendor === 'codex') startServer('', ROUTER_SERVER);
    else await askReady({ vendor, model, effort, instructions: routerInstructions(s) });
  };
  const warm = async ({ conversationId, area, projectId, choice }: WarmRequest): Promise<void> => {
    if (closing || held()) return;
    const c = conversationId == null ? undefined : await s.conversations.open(conversationId).catch(() => undefined);
    // A temporary one needs its history when it is sent, not an empty session.
    if (c?.temporary) return;
    const auto = choice.vendor === 'auto';
    const [where, project] = c ? [c.area, c.projectId] : [area, projectId ?? undefined];
    if (where === 'project') {
      if (project === undefined) return;
      await s.projects.folder(project);
      // The history of changes opens now, not after the message is sent. contract-request: `Changes.ready`.
      (s.changes as Partial<{ ready(): void }>).ready?.();
    }
    if (closing || held()) return;
    if (auto && !c?.messages.length) return readyRouter();
    // A CLI may write in the folder as it starts, which waits for the first message to know how the files were.
    if (where === 'project' || c?.workingFolder !== undefined || (c && s.turns.busy(c.id))) return;
    const before = auto && c ? heldBy(c.messages, s.sessions.live(c.id)) : null;
    const keeps = before !== null && s.launcher.cli(before.vendor) !== undefined && s.routing.whyNot(before.vendor, before.model ?? undefined, false, 'background') === null;
    const pick = keeps ? before : s.routing.fallback(choice, where, project);
    // Gigabytes of memory wait for a message, not for a choice in the list.
    if (pick.vendor === 'local') return;
    const id = c?.id ?? blank();
    // Its server alone: a thread keeps the tools it began with, and those are chosen by the words.
    if (pick.vendor === 'codex') {
      const { userHooks, permissions } = levelOf(s, id);
      return startServer(id, { area: 'chat', userHooks, permissions });
    }
    letServerGo(id);
    await prepare(id, pick, () => !closing && !held() && s.conversations.get(id) !== undefined);
    rest(id);
  };

  s.news.on('gone', ({ conversation }) => {
    letServerGo(conversation);
    if (draft?.id === conversation) draft = undefined;
  });
  // It was begun with the old name; the next one begins with the new.
  s.news.on('settings', ({ before, after }) => {
    if (before.userName !== after.userName) dropDraft();
  });
  return {
    takeDraft,
    returnDraft,
    dropDraft,
    /** It never fails the typing. */
    warm: (req: WarmRequest): Promise<void> => warm(req).catch((e: unknown) => s.log(`a session could not be prepared: ${e instanceof Fail ? e.key : 'unknown'}`)),
    close(): void {
      closing = true;
      for (const letGo of [...servers.values()]) letGo();
    },
  };
};
