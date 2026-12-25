// Standing goals and schedules on the real store, conversations and projects. The checks, git, the turns and the clock are the
// test's own: nothing is run and nobody is asked.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ModuleFactory, Services } from '../../../../src/contract/ports.ts';
import { goalsWith, type GoalsPlus } from '../../../../src/engine/goals.ts';
import { confirm } from '../../../../src/projects/project/checks.ts';
import type { Verifier } from '../../../../src/projects/verify.ts';
import { realDisk } from '../../../../src/lib/files.ts';
import { Fail } from '../../../../src/shared/failure.ts';
import type { Message, Pick as ModelPick, Wake } from '../../../../src/shared/model.ts';
import type { GoalRow, GoalsView } from '../../../../src/shared/projects.ts';
import { type ProjectsBench, projectsBench } from './projects.ts';
import { quietWaits } from './quiet.ts';

export const HEAD = '1'.repeat(40);
export const WORDS = 'every check passes';
export const CHECK = 'cargo test';
/** The commit a crashed build was made from, in full and as the build writes it. */
export const BUILD = 'abcdef0123456789abcdef0123456789abcdef01';
export const BUILD_SHORT = BUILD.slice(0, 12);

export interface Sent {
  readonly id: string;
  readonly text: string;
  readonly wake: Wake;
  /** The commit its copy would start at. */
  readonly at: string | undefined;
}
/** What the test decides about the world. */
export interface World {
  fails: string | null;
  runs: number;
  /** Done once, as the next check runs. */
  during: (() => unknown) | null;
  /** The list of projects cannot be saved. */
  full: boolean;
  game: boolean;
  dirty: boolean;
  missing: boolean;
  /** Full ids of the commits the repository has besides HEAD. */
  known: string[];
  git: (readonly string[])[];
  sent: Sent[];
  /** How the next send fails: before its message is kept, or after. */
  sending: 'works' | 'refused' | 'broken';
  /** The ledger can be trusted. */
  alone: boolean;
  room: string | null;
  why: string | null;
  pick: ModelPick | null;
}
export interface GoalsBench extends ProjectsBench {
  readonly w: World;
  readonly goals: GoalsPlus;
  readonly installed: string;
  readonly project: string;
  readonly path: string;
  readonly file: string;
  view(): Promise<GoalsView>;
  goal(): Promise<GoalRow>;
  /** Time goes by; every look that began on the way has ended, the last one at its end. */
  advance(secs: number): Promise<void>;
  /** The turn under way ends, at a cost. */
  finish(conversation: string, end?: { readonly usd?: number; readonly stopped?: boolean }): Promise<void>;
  /** The tray's notices. */
  notices(): { readonly conversationId: string; readonly why: string }[];
  /** Two failures ten minutes apart; answers the fix. */
  broken(text?: string): Promise<Sent>;
  crash(line: { readonly message: string; readonly commit?: string; readonly version?: string }): void;
}
const fixed = (port: object) => (() => ({ port })) as unknown as ModuleFactory<never>;

/** `known`: whether the world knows the installed Faber's folder ('unsaid': it forgot to say). */
export async function goalsBench({ goal = 'check' as 'check' | 'crash' | 'none', confirmed = true, known = 'yes' as 'yes' | 'no' | 'unsaid' } = {}): Promise<GoalsBench> {
  const w: World = { fails: null, runs: 0, during: null, full: false, game: false, dirty: false, missing: false, known: [], git: [], sent: [], sending: 'works', alone: true, room: null, why: null, pick: { vendor: 'claude', model: 'sonnet', effort: 'medium' } as ModelPick };
  const working = new Set<string>();
  let s!: Services;
  let installed = '';
  const verifier: Verifier = {
    async start(run) {
      const { commands } = await run.request();
      w.runs += 1;
      const during = w.during;
      w.during = null;
      await during?.();
      const failures = w.fails === null ? {} : { failures: [w.fails], summary: 'failed (exit 101)' };
      return { level: run.level, millis: 1, checks: commands.map((command) => ({ command, millis: 1, verdict: w.fails === null ? 'passed' : 'failed', ...failures })) };
    },
    stop: () => false, idle: () => true, busy: () => false, activeIn: () => false, unknownIn: () => false,
    gameInFront: async () => w.game,
  };
  const answer = (args: readonly string[]): string | null => {
    const said = args.join(' ');
    if (said === 'rev-parse --show-toplevel') return b.path;
    if (said === 'rev-parse --verify --quiet HEAD^{commit}' || said === 'merge-base HEAD HEAD') return HEAD;
    if (said.startsWith('rev-parse --verify --quiet ')) return w.known.find((oid) => oid.startsWith(args.at(-1)?.replace('^{commit}', '') ?? ' ')) ?? null;
    if (args[0] === 'diff') return w.dirty ? 'src/lib.rs\0' : '';
    return args[0] === 'ls-files' ? '' : null;
  };
  const git = {
    missing: () => w.missing,
    refresh: () => {},
    async execute({ args }: { readonly args: readonly string[] }) {
      const plain = [...args];
      while (plain[0] === '-c') plain.splice(0, 2);
      w.git.push(plain);
      const said = answer(plain);
      return { success: said !== null, stdout: Buffer.from(said ?? '') };
    },
  };
  const base = await projectsBench({
    disk: {
      ...realDisk,
      async rename(from, to) {
        if (w.full && to.endsWith('projects.json')) throw Object.assign(new Error('full'), { code: 'ENOSPC' });
        await realDisk.rename(from, to);
      },
    },
    seed: (_data, folder) => mkdirSync((installed = join(folder, 'installed'))),
    around: { git: git as unknown as Services['git'], get installedDataDir() { return (known === 'yes' ? installed : known === 'no' ? null : undefined) as string | null; } },
    more: {
      copies: fixed({ name: () => () => {} }),
      goals: (services) => goalsWith(() => ({ offset: () => 12 * 3600 }))((s = services)),
      turns: fixed({
        busy: (id: string) => working.has(id),
        current: (id: string) => (working.has(id) ? { conversation: id, reply: 'r', sid: 1 } : undefined),
        running: () => ({ items: [...working].map((id) => ({ conversationId: id, projectId: s.conversations.get(id)?.projectId })), revision: 0 }),
        interrupt: () => {},
        show: () => {},
        async sendByItself(id: string, text: string, wake: Wake, receipt = s.newId()) {
          if (w.sending === 'refused') throw new Fail('error.notConnected');
          w.sent.push({ id, text, wake, at: s.goals.startAt(id) });
          const at = s.clock.now();
          await s.conversations.appendSaved(id, [{ id: receipt, role: 'user', text, at, wake }, { id: `${receipt}-reply`, role: 'assistant', text: '', at, status: 'streaming' }] as Message[]);
          if (w.sending === 'broken') throw new Fail('error.driverStopped');
          working.add(id);
          s.news.say('turnStarted', { conversation: id, reply: `${receipt}-reply`, sid: 1, vendor: 'claude' });
        },
      }),
      waits: fixed({ ...quietWaits, whyNoRoom: () => w.room }),
      routing: fixed({ vendors: () => ['claude'], whyNot: () => w.why, pickFor: () => w.pick, mayWorkAlone: () => w.alone }),
      checks: fixed({ running: () => false, stop: () => {}, holdsEnd: () => false, picture: () => {}, verifier }),
    },
  });
  const goals = base.s.goals as GoalsPlus;
  const path = base.folder('repo', { 'AGENTS.md': `## Proof commands\n\n\`\`\`\n${CHECK}\n\`\`\`\n` });
  if (goal === 'crash') base.folder('repo', { 'engine/Cargo.toml': '[package]\nname = "faber-engine"\n', 'src-tauri/Cargo.toml': '[package]\nname = "faber"\n' });
  const { id: project } = await base.projects.openFolder(path);
  if (confirmed) {
    const record = await confirm(base.store.projects.now()[0] as never, [CHECK], [], [CHECK]);
    await base.projects.edit(project, () => record);
  }
  const b: GoalsBench = {
    ...base, working, w, goals, installed, project, path, file: join(base.data, 'projects.json'),
    view: () => base.ask('project_goals', { projectId: project }),
    goal: async () => (await b.view()).goals[0] as GoalRow,
    async advance(secs) {
      if (secs > 30) {
        base.clock.tick((secs - 30) * 1000);
        await goals.idle();
      }
      base.clock.tick(Math.min(secs, 30) * 1000);
      await goals.idle();
    },
    async finish(id, { usd = 0, stopped = false } = {}) {
      const reply = s.conversations.get(id)?.messages.at(-1)?.id ?? '';
      s.conversations.message(id, reply, (m) => void (m.status = stopped ? 'stopped' : 'done'));
      if (stopped) s.conversations.edit(id, 'turns', (c) => void (c.stopped = true));
      working.delete(id);
      const its = s.conversations.get(id)?.goalFix;
      if (its !== undefined && usd > 0) goals.spent(its, usd);
      s.news.say('turnEnded', { conversation: id, reply, sid: 1, ok: !stopped, stopped, end: 'done' });
      // Whatever was written on the way is on the disk: the next change of the list waits its turn behind it.
      await base.projects.edit(project, (p) => p).catch(() => {});
      await base.projects.edit(project, (p) => p).catch(() => {});
    },
    notices: () => base.told.flatMap((e) => (e.type === 'halted' ? [{ conversationId: e.conversationId, why: e.why }] : [])),
    async broken(text = 'assertion failed: parser keeps the comment') {
      const before = w.sent.length;
      w.fails = text;
      await b.advance(331);
      await b.advance(631);
      const sent = w.sent[before];
      if (!sent) throw new Error(`no fix began: ${JSON.stringify(await b.view())}`);
      return sent;
    },
    crash({ message, commit = BUILD_SHORT, version = '0.1.0' }) {
      const at = join(installed, 'crashes.jsonl');
      let old = '';
      try {
        old = readFileSync(at, 'utf8');
      } catch {
        // The first line of the file.
      }
      writeFileSync(at, `${old}${JSON.stringify({ at: base.clock.now() + 1, kind: 'panic', version, commit, thread: 'main', message, location: 'engine/src/a.rs:3:9' })}\n`);
    },
  };
  await base.engine.start();
  if (goal === 'check') await base.ask('project_goal_add', { projectId: project, words: WORDS, check: CHECK });
  if (goal === 'crash') await base.ask('project_goal_add_crashes', { projectId: project, words: 'no new crashes' });
  if (goal !== 'none') await base.ask('project_goals_auto', { projectId: project, on: true });
  return b;
}
