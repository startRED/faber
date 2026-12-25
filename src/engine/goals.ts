// Standing goals (src/projects/project/goals.ts): a project keeps goals that never finish, each one of its confirmed checks.
// While the person has the project's switch on, a look every 30 seconds finds a goal that is due and runs its check with
// Faber's verifier. Two failures ten minutes apart mean it broke, and Faber starts a conversation in a copy of its own to
// reproduce and fix it, within the project's day. A crash goal has the same cadence, guards and fix, but reads the installed
// Faber's crash file instead of running a check.
//
// A check runs only when the project is quiet (no conversation working, nothing from the person for 15 minutes), no game is in
// front, the tree is clean at its HEAD and some account has room for work nobody asked for. One check runs at a time.
import { isDeepStrictEqual } from 'node:util';
import type { Goals as GoalsPort, ModuleFactory, Services } from '../contract/ports.ts';
import { queueWaits } from '../core/model.ts';
import { validId } from '../lib/ids.ts';
import { byteLength, isBlank } from '../lib/text.ts';
import { confirm, view as proofOf } from '../projects/project/checks.ts';
import { add, addCrashes, anyOn, DAILY_CAP_USD, dayOf, dueAt, EVERY, faberRepo, morningSummary, next, QUIET, readGoals, remember, spentOn } from '../projects/project/goals.ts';
import { Fail } from '../shared/failure.ts';
import type { Goal, GoalRow, Goals, GoalsView } from '../shared/projects.ts';
import { fixes } from './goals/fix.ts';
import { type Look, look, ownerOf } from './goals/look.ts';
import { purseOf } from './goals/purse.ts';
import { installHold } from './install_gate.ts';
import { projectLimits } from './project_guard.ts';
import { changeProject, projectChecked } from './projects/records.ts';
import { schedulesOf } from './schedules.ts';

const TICK = 30_000;
/** What kept a check from running (a tree with changes, a stopped run) is asked again after this long (seconds). */
const RETRY = 300;
/** A look under way when Faber closes has this long to end. */
const CLOSING = 3_000;
const MAX_TEXT = 8 * 1024;

/** What goals need from outside the engine. */
// contract-request: the installed Faber's data folder belongs in `World`; until then `goalsWith` receives it.
export interface GoalNeeds {
  /** The installed Faber's data folder, whose crash file a crash goal reads and never writes. Null where none is known, and in
   * a test build. */
  installed(): string | null;
  /** The PC's distance from UTC at a moment, in seconds. */
  offset(ms: number): number;
}
/** contract-request: these belong in the port. Until then a caller narrows `services.goals` to this. */
export interface GoalsPlus extends GoalsPort {
  /** A project with a goal on, not paused, with nobody and nothing at work in it, while no goal's check runs; or null. */
  watched(): string | null;
  /** One more review today by expiring quota. */
  reviewed(project: string): void;
  /** A goal's check runs somewhere: it counts as work, so an update and the copies' sweep wait. */
  goalRunning(): boolean;
  /** The commit a crash fix's copy starts at. */
  startAt(conversation: string): string | undefined;
  /** A turn Faber would have sent was refused for lack of the day's money: the latest reply says so. */
  capped(conversation: string): void;
  /** The look under way, at goals and at schedules, has ended. */
  idle(): Promise<void>;
}
const NONE: GoalNeeds = { installed: () => null, offset: (ms) => -new Date(ms).getTimezoneOffset() * 60 };

const checkId = (id: string): void => {
  if (!validId(id)) throw new Fail('error.journal.badId');
};
const checkText = (text: string): void => {
  if (byteLength(text) > MAX_TEXT) throw new Fail('error.wire.tooBig');
  if (isBlank(text) || text.includes('\0')) throw new Fail('error.wire.malformed');
};

export const goalsWith = (more: (services: Services) => Partial<GoalNeeds>): ModuleFactory<'goals'> => (s) => {
  const { installed, offset } = { ...NONE, ...more(s) };
  const purse = purseOf(s, offset);
  const holds = installHold(s);
  const limits = projectLimits(s);
  /** A goal not asked again before this time (seconds). */
  const wait = new Map<string, number>();
  const startAt = new Map<string, string>();
  let closing = false;
  /** When the first look was: a goal is first due a while after it. */
  let started: number | undefined;
  let running: { readonly goal: Goal; readonly folder: string } | undefined;
  /** Whether a game was in front, as last asked. */
  let game: boolean | undefined;
  let ticking: Promise<void> | undefined;
  let silence = (): void => {};
  const offs: (() => void)[] = [];

  const secs = (): number => s.clock.now() / 1000;
  const held = (): boolean => closing || holds();

  // ---- Whether the project is quiet ----

  /** A turn, its copy being made, a message that waits, its checks. One that is gone, or was never opened since Faber started, has ended. */
  const working = (id: string): boolean => {
    const c = s.conversations.get(id);
    return c !== undefined && (s.turns.busy(id) || c.messages.length === 0 || queueWaits(c.queued) || c.compacting === true);
  };
  const nobodyIn = (project: string): boolean =>
    [...s.conversations.loaded()].every((c) => {
      if (c.projectId !== project) return true;
      if (c.messages.length > 0 && working(c.id)) return false;
      // A message Faber sent by itself carries its reason, so it is not the person's.
      const said = c.startedBy === undefined ? c.messages.findLast((m) => m.role === 'user' && m.wake === undefined) : undefined;
      return said === undefined || s.clock.now() - said.at >= QUIET * 1000;
    });
  const noGame = async (): Promise<boolean> => {
    game = s.checks.verifier ? await s.checks.verifier.gameInFront() : true;
    return !game;
  };
  const quiet = async (project: string): Promise<boolean> => nobodyIn(project) && (await noGame()) && nobodyIn(project);

  const fix = fixes(s, { purse, quiet, working, held, startAt });
  const schedules = schedulesOf(s, { quiet, held, admit: (project) => limits.admit(project, 'schedule') === null });

  // ---- What a look means ----

  const judged = async (project: string, id: string, found: Look): Promise<void> => {
    const now = secs();
    if (found === 'unconfirmed') return void wait.set(id, now + EVERY);
    if (found === 'skipped') return void wait.set(id, now + RETRY);
    wait.delete(id);
    const known = purse.of(project)?.goals;
    const goal = known?.items.find((g) => g.id === id);
    // The person turned the switch off, paused the goal or took it away while the check ran: the result is dropped.
    if (!known?.auto || !goal || goal.state === 'paused') return;
    const { failure, crashed, again } = found;
    let step = next(goal, failure?.sig ?? null, now);
    // The crash that came back after a fix: the person is told once, whatever else the look found.
    if (again.length > 0 && goal.state !== 'needsYou') step = { needsYou: 'reason.goal.fixTried' };
    // No new line is not a fix: a crash goal that needs the person stays so until they watch it again.
    else if (step === 'holding' && goal.crashes && goal.state === 'needsYou') step = 'stay';
    if (step === 'start' && failure) {
      const start = await fix({ project, goal, sig: failure.sig, output: failure.shown, crashed });
      if (start === 'wait') return void wait.set(id, now + RETRY);
      // Written already as broken, with its conversation, before that began.
      step = start === 'started' ? 'stay' : start;
    }
    let tell = false;
    const kept = await purse
      .change(project, (goals) => {
        const g = goals.items.find((item) => item.id === id);
        if (!g || g.state === 'paused') return;
        g.lastRun = now;
        if (step === 'holding') {
          const day = dayOf(goals, purse.today());
          day.passed += 1;
          if (goal.state === 'broke') day.fixed += 1;
          g.state = 'holding';
          for (const field of ['failed', 'woke', 'conversation', 'reason'] as const) delete g[field];
        } else if (step === 'wait' && failure) g.failed = { sig: failure.sig, at: now };
        else if (typeof step === 'object') {
          Object.assign(g, { state: 'needsYou', reason: step.needsYou });
          delete g.failed;
        }
        if (g.crashes) remember(g.crashes, again);
        tell = g.state === 'needsYou' && goal.state !== 'needsYou';
      })
      .then(() => true, () => false);
    // A change that could not be kept is tried again in a few minutes, and nobody is told of it.
    if (!kept) wait.set(id, now + RETRY);
    // Once, when a goal first needs the person. One with no conversation yet carries its own id, never an empty one.
    else if (tell) s.tell({ type: 'halted', conversationId: goal.conversation ?? goal.id, title: goal.words, why: 'reason.goal.needsYou', vendor: null });
  };

  // ---- The clock ----

  const pause = (project: string, conversation: string): Promise<void> =>
    purse
      .change(project, (goals) => {
        const g = goals.items.find((item) => item.conversation === conversation && item.state === 'broke');
        if (!g) return;
        g.state = 'paused';
        delete g.reason;
      })
      .catch(() => s.log('a goal whose fix was stopped could not be paused'));

  const goalsTick = async (): Promise<void> => {
    if (held()) return;
    const now = secs();
    const first = (started ??= now);
    const on = purse.all().filter(({ goals }) => anyOn(goals));
    if (on.length === 0) return void (game = undefined);
    const due: { readonly at: number; readonly project: (typeof on)[number]['project']; readonly goal: Goal }[] = [];
    for (const { project, goals } of on) {
      for (const goal of goals.items) {
        const its = goal.conversation === undefined ? undefined : s.conversations.get(goal.conversation);
        const broke = goal.state === 'broke';
        if (goal.state === 'paused' || (broke && its && working(its.id))) continue;
        // The person stopped the fix, and what heard of it could not write it down.
        if (broke && its?.stopped) await pause(project.id, its.id);
        else {
          const at = Math.max(dueAt(goal, first, broke), wait.get(goal.id) ?? 0);
          if (at <= now) due.push({ at, project, goal });
        }
      }
    }
    // Also with nothing due: `watched` answers from it.
    if (!(await noGame())) return;
    due.sort((a, b) => a.at - b.at || (a.goal.id < b.goal.id ? -1 : 1));
    const open = ({ project }: (typeof due)[number]): boolean =>
      limits.admit(project.id, 'standingGoal') === null && !s.git.missing() && nobodyIn(project.id) && s.routing.vendors().some((v) => s.waits.whyNoRoom(v) === null);
    const chosen = held() ? undefined : due.find(open);
    if (!chosen) return;
    const { project, goal } = chosen;
    running = { goal, folder: project.path };
    let found: Look;
    try {
      found = await look(s, project, goal, installed());
    } finally {
      running = undefined;
    }
    if (!closing) await judged(project.id, goal.id, found);
  };
  /** One look of both watchers. While a check runs the next beats find it under way and leave. */
  const tick = (): Promise<void> =>
    (ticking ??= goalsTick()
      .catch(() => s.log('the look at the standing goals failed'))
      .finally(() => void (ticking = undefined)));
  const beat = (): void => {
    silence = s.clock.after(TICK, () => {
      void tick();
      void schedules.tick();
      beat();
    });
  };

  // ---- The commands ----

  const row = (g: Goal): GoalRow => {
    const checking = running?.goal.id === g.id;
    const { id, words, check, reason, lastRun, conversation } = g;
    const fixing = !checking && conversation !== undefined && working(conversation);
    const state = g.state === 'holding' ? (checking ? 'checking' : 'holding') : g.state === 'broke' ? (fixing ? 'fixing' : 'checking') : g.state;
    return { id, words, check, ...(g.crashes && { crashes: true }), state, ...(reason !== undefined && { reason }), ...(lastRun !== undefined && { lastRun }), ...(conversation !== undefined && { conversation }) };
  };
  const watchable = async (folder: string): Promise<boolean> => installed() !== null && (await faberRepo(folder));
  const viewOf = async (id: string): Promise<GoalsView> => {
    const project = await projectChecked(s, id);
    const goals = readGoals(project);
    const [{ confirmed, commands }, canWatchCrashes] = await Promise.all([proofOf(project), watchable(project.path)]);
    const awaySummary = morningSummary(goals, purse.today());
    return {
      auto: goals.auto, capSeen: goals.capSeen, capUsd: DAILY_CAP_USD, spentUsd: spentOn(goals, purse.today()).usd,
      checks: confirmed ? commands : [], canWatchCrashes, goals: goals.items.map(row), ...(awaySummary && { awaySummary }),
    };
  };
  const edited = async (project: string, change: (goals: Goals) => void): Promise<GoalsView> => {
    await purse.change(project, change);
    return viewOf(project);
  };

  const port: GoalsPlus = {
    outOfMoney: purse.outOfMoney,
    spent: purse.spent,
    watched() {
      if (running || held() || game !== false) return null;
      return purse.all().find(({ project, goals }) => anyOn(goals) && project.paused !== true && nobodyIn(project.id))?.project.id ?? null;
    },
    reviewed(project) {
      purse.change(project, (goals) => void (dayOf(goals, purse.today()).reviewed += 1)).catch(() => s.log("a project's review was not counted"));
    },
    goalRunning: () => running !== undefined,
    startAt: (conversation) => startAt.get(conversation),
    capped(id) {
      const reply = s.conversations.get(id)?.messages.findLast((m) => m.role === 'assistant')?.id;
      if (reply === undefined) return;
      s.conversations.message(id, reply, (m) => {
        m.halt = 'reason.goal.cap';
        // Checks that asked for the fix are the person's to decide.
        if (m.checks?.state === 'failed') m.checks.state = 'needsYou';
      });
      s.turns.show(id, reply, true);
    },
    idle: async () => void (await Promise.all([ticking, schedules.idle()])),
  };
  return {
    port,
    handlers: {
      project_goals({ projectId }) {
        checkId(projectId);
        return viewOf(projectId);
      },
      project_goals_auto({ projectId, on }) {
        checkId(projectId);
        return edited(projectId, (goals) => {
          goals.auto = on;
          // Turning it on records that the person saw the day's limit.
          goals.capSeen ||= on;
        });
      },
      async project_goal_add({ projectId, words, check }) {
        checkId(projectId);
        checkText(words);
        checkText(check);
        const { confirmed, commands } = await proofOf(await projectChecked(s, projectId));
        return edited(projectId, (goals) => add(goals, s.newId(), words, check, confirmed ? commands : []));
      },
      async project_goal_add_crashes({ projectId, words }) {
        checkId(projectId);
        checkText(words);
        if (!(await watchable((await projectChecked(s, projectId)).path))) throw new Fail('reason.goal.crashes');
        return edited(projectId, (goals) => addCrashes(goals, s.newId(), words, s.clock.now()));
      },
      project_goal_remove({ projectId, goalId }) {
        checkId(projectId);
        checkId(goalId);
        wait.delete(goalId);
        // A conversation already fixing it goes on, held to the project's day through its `goalFix`.
        return edited(projectId, (goals) => void (goals.items = goals.items.filter((g) => g.id !== goalId)));
      },
      project_goal_resume({ projectId, goalId }) {
        checkId(projectId);
        checkId(goalId);
        wait.delete(goalId);
        return edited(projectId, (goals) => {
          const g = goals.items.find((item) => item.id === goalId && (item.state === 'paused' || item.state === 'needsYou'));
          if (!g) return;
          g.state = 'holding';
          for (const field of ['lastRun', 'failed', 'woke', 'reason'] as const) delete g[field];
        });
      },
      async project_proof({ projectId }) {
        checkId(projectId);
        return proofOf(await projectChecked(s, projectId));
      },
      async project_proof_confirm({ projectId, commands, setup, declared }) {
        checkId(projectId);
        [...commands, ...setup, ...declared].forEach(checkText);
        const before = await projectChecked(s, projectId);
        const after = await confirm(before, commands, setup, declared);
        await changeProject(s, projectId, (now) => {
          if (!isDeepStrictEqual(now, before)) throw new Fail('error.project.changed');
          return after;
        });
        s.news.say('projects', { project: projectId });
        return proofOf(after);
      },
    },
    async start() {
      offs.push(
        // The copy is made by then; one that failed is tried again at the same commit.
        s.news.on('turnStarted', ({ conversation }) => void startAt.delete(conversation)),
        s.news.on('gone', ({ conversation, removed }) => void (removed && startAt.delete(conversation))),
        s.news.on('turnEnded', ({ conversation, stopped }) => {
          const project = stopped ? s.conversations.get(conversation)?.goalFix : undefined;
          if (project !== undefined) void pause(project, conversation);
        }),
      );
      beat();
    },
    async stop() {
      closing = true;
      silence();
      for (const off of offs) off();
      if (running) s.checks.verifier?.stop(running.folder, ownerOf(running.goal));
      const late = Promise.withResolvers<void>();
      const cancel = s.clock.after(CLOSING, late.resolve);
      await Promise.race([port.idle(), late.promise]).finally(cancel);
    },
  };
};
export const goals: ModuleFactory<'goals'> = goalsWith(() => ({}));
