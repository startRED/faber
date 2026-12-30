// What goes on by itself after a turn: "Keep going", a saved wait, a wait for a background command, and carrying on with
// work a closing box left. Each kind is a file of its own; this one puts them together, hears the news that wakes them and
// answers the commands.
import type { HandlersOf } from '../contract/handlers.ts';
import type { ModuleFactory, Waits } from '../contract/ports.ts';
import { Fail } from '../shared/failure.ts';
import type { WaitCheck } from '../shared/engine.ts';
import { carryOnText, leftUndone } from './carry_on.ts';
import { type ClosedReplies, closedReplies, LEADER_WAIT } from './closed.ts';
import { commandWaits } from './command_wait.ts';
import { conclusionRequests } from './conclude.ts';
import { keepGoing } from './keep_going.ts';
import { resumeCut } from './resume_cut.ts';
import { savedWaits } from './wait.ts';
import { others as theirs } from './waits/others.ts';
import { ACCOUNT, type Barred, BILLED, QUOTA, room as rooms, UNKNOWN } from './waits/room.ts';
import { tools } from './waits/tools.ts';

/** `Waits` with what only its tests ask. */
export interface WaitsPlus extends Waits {
  readonly closed: ClosedReplies;
}

export const waits: ModuleFactory<'waits'> = (s) => {
  const t = tools(s);
  const others = theirs(s);
  const room = rooms(s);
  const keep = keepGoing(s, t, room, others);
  const commands = commandWaits(s, t, others);
  const waitsForCommand = (id: string): boolean => commands.current(id) !== undefined || keep.onCommand(id) !== undefined;
  const saved = savedWaits(s, t, room, others, waitsForCommand);
  const closed = closedReplies(s, t);

  /** Why a turn of Faber's cannot go to any AI. Being out of quota is a refusal only while nothing waits for the reset. */
  const refusal = (id: string, barred?: Barred): string | null => {
    const why = room.nextTurn(id, barred);
    if (why === ACCOUNT || (why === QUOTA && s.conversations.get(id)?.keepGoing)) return null;
    return why === UNKNOWN ? BILLED : why;
  };
  const roomRefusal = async (id: string): Promise<string | null> => refusal(id, await room.barred(id));
  const read: Waits['read'] = (id, reply) => {
    t.reading.add(id);
    try {
      return keep.read(id, reply);
    } finally {
      t.reading.delete(id);
    }
  };
  const conclusions = conclusionRequests(s, t, { waitsForCommand, refusal, roomRefusal });
  const carriesOn = (id: string): boolean => {
    const c = s.conversations.get(id);
    if (!c || s.switches.off('followUps') || !s.switches.automatic('carryOn') || s.turns.current(id) || commands.current(id) || refusal(id) !== null) return false;
    const left = leftUndone(c);
    if (left === null) return false;
    const send = (): Promise<void> => t.send(id, carryOnText(left), { why: 'wake.carryOn' });
    const reply = c.messages.at(-1)?.id;
    const looked = async (): Promise<void> => {
      const why = await roomRefusal(id);
      // A new message, a Stop or the switch meanwhile takes its place.
      if (t.closing() || s.turns.current(id) || s.conversations.get(id)?.messages.at(-1)?.id !== reply || leftUndone(s.conversations.get(id) ?? c) === null) return;
      if (why !== null) throw new Fail(why);
      await send();
    };
    (room.unsure(id).length === 0 ? send() : looked()).catch((e: unknown) => {
      s.log(`work left undone was not carried on: ${e instanceof Fail ? e.key : 'unknown'}`);
      t.settled(id);
    });
    return true;
  };
  /** A turn that stopped short is sent on; one that only did not close is asked to, a little later. */
  const carryOn: Waits['carryOn'] = (id) => {
    const sent = carriesOn(id);
    if (!sent) conclusions.ended(id);
    return sent;
  };
  /** Told by its own CLI, as far as the live session says. */
  const tells = (id: string): boolean => ['claude', 'local'].includes(s.sessions.live(id)?.vendor ?? '');
  const commandsMoved: Waits['commandsMoved'] = (id, told) => {
    keep.commandsMoved(id, told);
    commands.moved(id, told);
  };

  const port: WaitsPlus = {
    read,
    goOn: (id, from) => void (from !== null && keep.after(id, from)),
    halt: keep.halt,
    off(id) {
      saved.cancel(id);
      commands.drop(id);
      keep.off(id);
    },
    waitForCommand: commands.arm,
    waitingCommand(id) {
      const wait = commands.current(id);
      return wait ? { running: !wait.grace, ceiled: false, until: wait.until } : null;
    },
    carryOn,
    wait(id, on, note) {
      return saved.declare(id, on, note);
    },
    whyNoRoom: room.whyNoRoom,
    roomRefusal,
    goBack: saved.goBack,
    commandsMoved,
    commandsLost: keep.commandsLost,
    ceiled: commands.ceiled,
    workToLose: commands.workToLose,
    anotherMove: keep.anotherMove,
    switched: keep.switched,
    keepOn: (id) => keep.set(id, true),
    resumeLeaders(teams) {
      t.later(LEADER_WAIT, async () => {
        // Only one that was cut goes on, and its row tells: opening the others kept every team of the past in memory.
        const ended = new Set(s.conversations.listed().filter((row) => row.replyState !== undefined && row.replyState !== 'interrupted').map((row) => row.id));
        for (const [id, members] of teams) if (!ended.has(id)) await closed.leader(id, members, saved.resumeQueued).catch(t.lost);
      });
    },
    resumeCut: resumeCut(s, t, closed, saved.resumeQueued),
    closed,
    resumeQueued: saved.resumeQueued,
    withLost: conclusions.withLost,
  };

  s.news.on('turnStarted', ({ conversation }) => {
    keep.started(conversation);
    commands.drop(conversation);
    if (!s.conversations.get(conversation)?.waitingOn) saved.cancel(conversation);
  });
  s.news.on('turnEnded', ({ conversation, reply, ok }) => {
    others.dry.clear(conversation);
    if (!ok) keep.failed(conversation, reply);
  });
  s.news.on('work', ({ conversation }) => commandsMoved(conversation, tells(conversation)));
  s.news.on('sessionEnded', ({ conversation, sid }) => keep.sessionOver(conversation, sid));
  const accounts = (): void => {
    if (t.closing()) return;
    keep.recheck();
    saved.recheck();
  };
  s.news.on('quota', accounts);
  s.news.on('clis', accounts);
  s.news.on('gone', ({ conversation }) => {
    keep.forget(conversation);
    commands.drop(conversation);
    saved.cancel(conversation);
    closed.forget(conversation);
  });

  const handlers: HandlersOf<'waits'> = {
    async wait_turn({ id, turnId }) {
      const last = (await s.conversations.open(id).catch(() => undefined))?.messages.at(-1);
      const limited = last?.waitUntil !== undefined || last?.error === 'error.quotaOut' || last?.error === 'error.quotaWait';
      if (last?.id !== turnId || !limited || s.turns.current(id)) throw new Fail('error.permission.stale');
      await s.routing.waitForReset(id, turnId);
    },
    continue_closed: ({ id, turnId }) => closed.go(id, turnId),
    wake_wait: ({ id, since, until }): Promise<WaitCheck> => saved.check(id, since, until),
    keep_going: ({ id, on }) => keep.set(id, on),
  };
  return {
    port,
    handlers,
    async start() {
      const rows = s.store.conversations.list();
      const waiting = rows.filter((r) => r.waitingOn);
      const going = rows.filter((r) => r.keepGoing);
      for (const { id } of waiting) await saved.restore(id).catch(t.lost);
      for (const { id } of going) await keep.resume(id).catch(t.lost);
    },
    async stop() {
      t.close();
    },
  };
};
