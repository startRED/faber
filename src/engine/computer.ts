// Which sessions may hold the control of the computer, when its server answers, and when a session loses it. The server
// answers only while a file of Faber's stands (engine-projects/src/computer-guard.py reads it before each step): it is there
// for a turn the person asked for with their own message, and for no other. A step nobody told this file about leaves the
// server refusing.
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ServerLaunch } from '../contract/driver.ts';
import type { LiveSession, Services } from '../contract/ports.ts';
import type { Read } from '../contract/state.ts';
import { DEFAULT_OUT_OF_REACH } from '../core/model.ts';
import { COMPUTER, launchName } from '../projects/tools/kits/store.ts';
import { missing } from '../lib/files.ts';
import type { Message, Vendor } from '../shared/model.ts';
import { stopTurn } from './approvals/stop.ts';
import type { ComputerUse } from './kits.ts';

/** The name the CLIs list the server under. */
export const SERVER = launchName({ id: COMPUTER });

export interface ComputerParts {
  /** The person installed it and it is switched on in Catalog. */
  on(): Promise<boolean>;
  /** The process that owns Faber's windows, which no AI may operate. In the desktop app that is not the engine's own. */
  readonly windowsPid: number | undefined;
}
export interface Computer extends ComputerUse {
  holds(conversation: string): boolean;
  /** Whether a session of this conversation that starts for a turn now would have it. */
  due(conversation: string, session: Pick<LiveSession, 'vendor' | 'permissions'>): Promise<boolean>;
  /** `turns` says each one, before the CLI reads the message: a turn is about to go out, or a message joined the running one (`joined`: what the person allowed in it still holds). */
  turn(conversation: string, reply: string, joined: boolean): void;
  endTurn(conversation: string): void;
  /** Nobody may be there for this message: it came from the command line. With none named, the last one, which Faber goes on with by itself. */
  unattended(conversation: string, message?: string): void;
  /** After a Stop: the process goes, and its hold on the desktop with it. The next message resumes in a new one. */
  endSession(conversation: string): void;
}
// contract-request: `Tools.computer`, which `turns` calls around each turn.
export interface WithComputer {
  readonly computer?: Computer;
}
export const computerOf = (s: Services): Computer | undefined => {
  const computer = (s.tools as WithComputer | undefined)?.computer;
  // A port nobody wrote yet answers a function for any name.
  return typeof computer === 'object' ? computer : undefined;
};

/**
 * The person's own message that this reply answers. What Faber queues by itself carries a `wake` (the person's approval of
 * a plan aside), and a conversation an agent started begins with the agent's brief.
 */
export const personsMessage = (c: Pick<Read, 'messages' | 'startedBy'>, reply: string): Readonly<Message> | undefined => {
  const at = c.messages.findIndex((m) => m.id === reply);
  const asked = c.messages.slice(0, Math.max(0, at)).filter((m) => m.role === 'user');
  const last = asked.at(-1);
  const byFaber = last?.wake !== undefined && last.wake.why !== 'wake.approvedPlan';
  return byFaber || (c.startedBy !== undefined && asked.length === 1) ? undefined : last;
};

export const computerUse = (s: Services, { on, windowsPid }: ComputerParts): Computer => {
  const folder = join(s.dataDir, 'computer-control');
  const takeAway = (file: string): void => {
    try {
      rmSync(file, { recursive: true, force: true });
    } catch {
      // Windows refuses to remove a file the server reads at that moment, which it does all the time. Emptied, it lets
      // nothing through either.
      try {
        if (existsSync(file)) writeFileSync(file, '{}');
      } catch {
        s.log('the file that lets the computer be operated could not be taken away');
      }
    }
  };
  // What a crash left would let a server answer: no turn runs yet. One of that time may still be reading its file.
  try {
    for (const name of readdirSync(folder)) takeAway(join(folder, name));
  } catch (e) {
    if (!missing(e)) s.log('the files that let the computer be operated could not be listed');
  }
  /** Whose file stands: for which reply, and whether its turn went on from the one before. */
  const standing = new Map<string, { readonly turn: string; readonly joined: boolean }>();
  /** Messages nobody may be there for, by conversation. */
  const alone = new Map<string, Set<string>>();
  const fileOf = (id: string): string => join(folder, `${id}.json`);
  const seesWindows = (): boolean => s.store.settings.now().seeOtherWindows ?? false;
  /** Never guessed: without it Faber's own windows would be as open to the AI as any other. */
  const windowsKnown = Number.isSafeInteger(windowsPid) && (windowsPid as number) > 0;
  /** Codex is not yet shown to end its servers when a reply is stopped. */
  const withheld = (vendor: Vendor): boolean => !windowsKnown || vendor === 'codex' || !seesWindows();

  const holder = (id: string): LiveSession | undefined => {
    const live = s.sessions.live(id);
    return live?.given.some((part) => part.kind === 'server' && part.name === SERVER) ? live : undefined;
  };
  const holders = (): string[] => [...s.conversations.loaded()].map((c) => c.id).filter((id) => holder(id));
  /** All but the switch in Catalog, which is on the disk. */
  const mayHold = (id: string, { vendor, permissions }: Pick<LiveSession, 'vendor' | 'permissions'>): boolean => {
    const c = s.conversations.get(id);
    if (c?.area !== 'project' || permissions !== 'dontAsk' || withheld(vendor)) return false;
    const project = c.projectId === undefined ? undefined : s.projects.get(c.projectId);
    return !(project?.disabledMcpServers ?? []).includes(SERVER);
  };

  const endTurn = (id: string): void => {
    if (!standing.delete(id)) return;
    takeAway(fileOf(id));
  };
  const turn = (id: string, reply: string, joined: boolean): void => {
    const c = s.conversations.get(id);
    const live = holder(id);
    const message = c && live && mayHold(id, live) ? personsMessage(c, reply) : undefined;
    if (!message || alone.get(id)?.has(message.id)) return endTurn(id);
    standing.set(id, { turn: reply, joined });
    write(id);
  };
  const write = (id: string): void => {
    const { programsOutOfReach = [...DEFAULT_OUT_OF_REACH] } = s.store.settings.now();
    try {
      mkdirSync(folder, { recursive: true });
      writeFileSync(fileOf(id), JSON.stringify({ ...standing.get(id), private: programsOutOfReach }));
    } catch {
      endTurn(id);
    }
  };
  const endSession = (id: string): void => {
    if (!holder(id)) return;
    endTurn(id);
    if (s.turns.current(id)) stopTurn(s, id);
    else s.sessions.retire(id, true);
  };
  const revoke = (): void => {
    if (holders().length === 0) return;
    for (const id of holders()) {
      const live = holder(id);
      if (live && !mayHold(id, live)) endSession(id);
    }
    // A switch that cannot be read is off.
    void on()
      .catch(() => false)
      .then((is) => {
        if (!is) endAll();
      })
      .catch(() => s.log('a session that may no longer operate the computer did not end'));
  };
  const endAll = (): void => {
    for (const id of holders()) endSession(id);
  };

  s.news.on('settings', () => {
    revoke();
    // A running reply takes a changed list of private programs at once. It gives no other reply anything.
    for (const id of [...standing.keys()]) write(id);
  });
  s.news.on('projects', revoke);
  s.news.on('sessionEnded', ({ conversation }) => endTurn(conversation));
  s.news.on('gone', ({ conversation }) => {
    endTurn(conversation);
    alone.delete(conversation);
  });

  return {
    withheld: async (vendor) => withheld(vendor),
    async why({ vendor, area, permissions }) {
      if (area !== 'project' || permissions !== 'dontAsk' || !(await on().catch(() => false))) return undefined;
      if (!seesWindows()) return 'error.computer.windows';
      return vendor === 'codex' ? 'error.computer.codex' : undefined;
    },
    launch(conversation: string, server: ServerLaunch, vendor: Vendor): ServerLaunch | undefined {
      if (server.name !== SERVER || !s.conversations.get(conversation)) return undefined;
      if (!mayHold(conversation, { vendor, permissions: s.approvals.mode(conversation) })) return undefined;
      return { ...server, env: { ...server.env, FABER_PID: String(windowsPid), FABER_STATE: fileOf(conversation) } };
    },
    revoke,
    endAll,
    holds: (id) => holder(id) !== undefined,
    due: async (id, session) => mayHold(id, session) && (await on().catch(() => false)),
    turn,
    endTurn,
    unattended(id, message) {
      const one = message ?? s.conversations.get(id)?.messages.findLast((m) => m.role === 'user')?.id;
      if (one !== undefined) alone.set(id, (alone.get(id) ?? new Set()).add(one));
    },
    endSession,
  };
};
