// The commands and tasks the CLIs left running, while Faber is open: what the screen lists, what a reply waits for, and the
// person's Stop on one of them. `sessions` makes one of these, hands it what its sinks hear, and answers its `work` through
// the port. None of it is saved.
import { Commands } from '../../core/background.ts';
import type { BackgroundUpdate, Session } from '../../contract/driver.ts';
import type { Services } from '../../contract/ports.ts';
import { Fail } from '../../shared/failure.ts';
import type { BackgroundList, Vendor } from '../../shared/model.ts';
import type { WaitsPlus } from '../waits.ts';
import type { Work } from './others.ts';

/** A burst of output is one drawing. */
const TELL_AFTER = 33;
const STOP_WITHIN = 5_000;
const LABEL = 80;
const TASK = 'task:';

export const backgroundWork = (s: Services) => {
  const commands = new Commands<Session>(s.newId);
  /** Native tasks of each session, helper agents among them. */
  const tasks = new Map<number, { readonly conversation: string; readonly ids: readonly string[] }>();
  let pending: (() => void) | undefined;

  const tell = (): void => {
    pending ??= s.clock.after(TELL_AFTER, () => {
      pending = undefined;
      s.tell({ type: 'background', ...commands.list() });
    });
  };
  const moved = (conversation: string, told: boolean): void => {
    (s.waits as Partial<WaitsPlus>).commandsMoved?.(conversation, told);
    s.news.say('work', { conversation });
  };
  /** A CLI built on Claude Code tells its agent when a command of its own ends. */
  const tells = (conversation: string): boolean => ['claude', 'local'].includes(s.sessions.live(conversation)?.vendor ?? '');

  const work = (conversation: string): Work | null => {
    const rows = commands.runningRows(conversation);
    const ids = [...tasks.values()].flatMap((t) => (t.conversation === conversation ? t.ids : []));
    const tracked = ids.filter((id) => commands.hasNative(conversation, id)).length;
    const agents = ids.length - tracked;
    const last = s.conversations.get(conversation)?.messages.at(-1);
    if (rows.length + agents === 0 || !last) return null;
    const oldest = rows.reduce<(typeof rows)[number] | undefined>((a, b) => (a && a.started <= b.started ? a : b), undefined);
    return {
      commands: rows.length,
      agents,
      label: [...(oldest?.command ?? '')].slice(0, LABEL).join(''),
      since: oldest?.started ?? last.finishedAt ?? last.at,
      running: rows.map(({ command, started }) => ({ command, started })),
      tracked: tracked > 0,
    };
  };

  return {
    work,
    /** All of them, for the screen. */
    list: (): BackgroundList => commands.list(),
    /** `session` runs the command, or ran it before another took its place. */
    heard(conversation: string, sid: number, vendor: Vendor, session: Session, update: BackgroundUpdate): void {
      if (!commands.update(conversation, sid, vendor, session, update, s.clock.now())) return;
      tell();
      if (update.kind !== 'output') moved(conversation, tells(conversation));
    },
    /** Something late from a session nobody holds any more. */
    late: (conversation: string, sid: number, update: BackgroundUpdate): void => commands.lateUpdate(conversation, sid, update),
    writers(conversation: string, sid: number, active: readonly string[]): void {
      const ids = active.filter((w) => w.startsWith(TASK)).map((w) => w.slice(TASK.length));
      const before = tasks.get(sid)?.ids ?? [];
      if (ids.length > 0) tasks.set(sid, { conversation, ids });
      else tasks.delete(sid);
      if (ids.join('\n') !== before.join('\n')) moved(conversation, tells(conversation));
    },
    /** Rows that ended stay on the list until the turn does. */
    turnOver(conversation: string, sid: number): void {
      if (commands.endTurn(conversation, sid)) tell();
    },
    /** Every process of that session stopped: nobody tells its agent what became of the commands it ran. */
    exited(conversation: string, sid: number): void {
      const lost = commands.runningFor(sid) || tasks.has(sid);
      tasks.delete(sid);
      if (commands.exited(conversation, sid, s.clock.now())) tell();
      if (!lost) return;
      (s.waits as Partial<WaitsPlus>).commandsLost?.(conversation, sid);
      moved(conversation, false);
    },
    /** The commands of a helper, on the list of the conversation that called it. Helpers count their own sessions, so `hsid` is kept apart. */
    helper: {
      /** True when it changed what the list says. */
      heard(conversation: string, hsid: number, vendor: Vendor, session: Session, update: BackgroundUpdate): boolean {
        if (!commands.update(conversation, -hsid, vendor, session, update, s.clock.now())) return false;
        tell();
        s.news.say('work', { conversation });
        return true;
      },
      running: (hsid: number): boolean => commands.runningFor(-hsid),
      turnOver(conversation: string, hsid: number): void {
        if (commands.endTurn(conversation, -hsid)) tell();
      },
      /** Its process is known to be gone. */
      exited(conversation: string, hsid: number): void {
        if (!commands.exited(conversation, -hsid, s.clock.now())) return;
        tell();
        s.news.say('work', { conversation });
      },
    },
    /** The newest results of a conversation, and what still runs. The caller says who may read them and masks them. */
    results: (conversation: string, id: string | null, limit: number) => commands.recent(conversation, id, limit),
    running: (conversation: string, id: string | null, limit: number) => commands.running(conversation, id, limit),
    forget: (conversation: string): void => commands.forgetFinished(conversation),
    handlers: {
      background_commands: (): BackgroundList => commands.list(),
      async stop_background({ id }: { readonly id: string }): Promise<void> {
        const found = commands.stop(id);
        if (!found) throw new Fail('error.backgroundGone');
        const [session, native] = found;
        let cancel = (): void => {};
        const late = new Promise<undefined>((done) => void (cancel = s.clock.after(STOP_WITHIN, () => done(undefined))));
        const asked = session.stopBackground(native);
        const delivery = await Promise.race([asked.value, late]).finally(() => {
          cancel();
          asked.cancel();
        });
        if (delivery === 'delivered') return;
        throw new Fail(delivery === 'unknown' ? 'error.backgroundGone' : 'error.backgroundStop');
      },
    },
  };
};
export type BackgroundWork = ReturnType<typeof backgroundWork>;
