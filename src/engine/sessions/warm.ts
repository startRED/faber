// The person starts to type: what will answer starts now, so the first words come sooner. Nothing here is shown or saved, and
// nothing outlives two minutes without a message, but for a project's copy on the disk (`Copies.prepare`) and a model on this PC,
// which takes that long to load (`Local.loadAhead`).
import type { ServerKey } from '../../contract/driver.ts';
import type { Services, Sessions, SideQuestion } from '../../contract/ports.ts';
import { ROUTER } from '../../core/route.ts';
import { Fail } from '../../shared/failure.ts';
import type { WarmRequest } from '../../shared/engine.ts';
import type { Pick } from '../../shared/model.ts';
import { routerInstructions } from '../auto/guess.ts';
import { heldBy } from '../auto/held.ts';
import { installHold } from '../install_gate.ts';
import { NO_TOOLS } from './ask.ts';
import { levelOf } from './level.ts';

export interface WarmParts {
  /** How long a prepared process waits for the message. */
  readonly idle: number;
  /** Opens the conversation's session without a turn. `stands`: it is still wanted. */
  readonly prepare: (conversation: string, pick: Pick, stands: () => boolean) => Promise<unknown>;
  /** Its thread of Codex was let go of at rest, with nothing left that would go on by itself. */
  readonly rested: (conversation: string) => boolean;
  /** From now on the session closes when nobody uses it for a while. */
  readonly rest: (conversation: string) => void;
  readonly askReady: (question: Reader) => Promise<void>;
}
type Reader = globalThis.Pick<SideQuestion, 'vendor' | 'model' | 'effort' | 'instructions'>;

const ROUTER_SERVER: ServerKey = { area: 'chat', userHooks: false, permissions: 'isolated' };

export const warming = (s: Services, { idle, prepare, rested, rest, askReady }: WarmParts) => {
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

  const takeDraft: Sessions['takeDraft'] = (area) => {
    const c = draft && s.conversations.get(draft.id);
    if (!draft || !c || area !== 'chat' || c.messages.length > 0) return undefined;
    const { id, letGo } = draft;
    draft = undefined;
    letGo();
    return id;
  };
  const returnDraft: Sessions['returnDraft'] = (id) => {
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
      // The history of changes opens now, not after the message is sent.
      s.changes.ready();
      if (!c && !closing && !held()) void s.copies.prepare(project);
    }
    if (closing || held()) return;
    if (auto && !c?.messages.length) return readyRouter();
    if (c && s.turns.busy(c.id)) return;
    if (where === 'project' || c?.workingFolder !== undefined) {
      // A CLI may write in the folder as it starts, which waits for the first message to know how the files were.
      if (!c?.messages.length || c.projectStartPending || (where === 'project' && s.copies.due(c.id))) return;
      // Typing replaces nothing here, where commands go on after a turn: the message does, if it has to.
      const live = s.sessions.live(c.id);
      if (live) return live.retiring ? undefined : rest(c.id);
      // On Keep going nothing would count its idle minutes.
      if (c.keepGoing !== undefined) return;
    }
    const before = auto && c ? heldBy(c.messages, s.sessions.live(c.id)) : null;
    const keeps = before !== null && s.launcher.cli(before.vendor) !== undefined && s.routing.whyNot(before.vendor, before.model ?? undefined, false, 'background') === null;
    const pick = keeps ? before : s.routing.fallback(choice, where, project);
    if (pick.vendor === 'local') {
      // Gigabytes of memory wait for the person to go on with the model that answers here, not for a choice in the list.
      const last = c?.messages.findLast((m) => m.role === 'assistant');
      return last?.vendor === 'local' && last.model === pick.model && last.status !== 'error' ? s.local.loadAhead(pick.model ?? undefined) : undefined;
    }
    const id = c?.id ?? blank();
    const stands = (): boolean => !closing && !held() && s.conversations.get(id) !== undefined;
    if (pick.vendor === 'codex') {
      const { userHooks, permissions } = levelOf(s, id);
      startServer(id, { area: where, userHooks, permissions });
      // Its server alone: a thread begins with tools chosen by the words, and one the person left at a goal would go on by itself.
      if (!rested(id)) return s.sessions.live(id) && rest(id);
      await prepare(id, pick, () => stands() && rested(id));
    } else {
      letServerGo(id);
      await prepare(id, pick, stands);
    }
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
