// Antigravity as one of the engine's drivers: the installed program, Faber's words and the tools a start brings. What runs is
// in session.ts; this file turns what the engine asks of every CLI into it.
import { join } from 'node:path';
import type { Launcher } from '../../contract/ports.ts';
import { markedEnv } from '../../core/proc.ts';
import { EFFORT } from '../../core/router.ts';
import { Fail } from '../../shared/failure.ts';
import type { ServerParts, Tools } from '../claude/faber_server.ts';
import type { ConversationIdentity, Driver, Launch, SessionOpen } from '../contract.ts';
import { identified } from '../identity.ts';
import * as persona from '../persona.ts';
import { trim } from '../../lib/text.ts';
import { firstTurnText } from './first_turn.ts';
import { systemTimers, type Timers, within } from '../runner.ts';
import { leftovers, sweep } from './folders.ts';
import { type AgyOptions, NO_TOOLS, type Spawner, startAntigravity } from './session.ts';

export interface AntigravityParts {
  readonly launcher: Launcher;
  readonly server: ServerParts;
  /** Faber's data folder: the CLI's own profile and temp folders live in it. */
  readonly dataDir: string;
  /** The person's home folder, whose sign-in folders a read-only session never reads. */
  readonly home?: string;
  /** How Faber's own program is started as a tool server. Without it a session goes on without Faber's tools. */
  readonly toolServer?: Omit<NonNullable<AgyOptions['builtin']>, 'tools'>;
  readonly bringsOwnConfig: AgyOptions['bringsOwnConfig'];
  readonly timers?: Timers;
}

/** How long closing Faber waits for the folders of the last sessions to go; the next start removes what is left. */
const CLEAN_LIMIT = 3_000;

const helps = ({ helper }: Launch): boolean => helper === 'is' || helper === 'reviewer';

/** The team tool belongs to Faber's helpers, and Antigravity's own helper sessions get no tool at all. */
export const toolsOf = (launch: Launch): Tools => {
  const project = launch.area === 'project';
  return {
    helper: project && launch.helper === 'offers',
    team: false,
    browse: project && launch.browse,
    conversation: project && launch.conversations,
    verify: project && launch.verify,
    map: project && launch.verify,
    progress: project && launch.progress,
    faber: project && launch.faber,
    views: true,
    pictures: false,
    servers: project && launch.servers === true,
  };
};

const personaOf = (launch: Launch): string | undefined => {
  if (helps(launch) || launch.tuning.benchPersonaOff) return undefined;
  const { userName, research, tuning, groupInstructions, modelInstructions } = launch;
  const words = persona.personaWith({ tuning, ...(userName !== undefined && { name: userName }), ...(research && { research }) }, false);
  return [words, groupInstructions && `The person's instructions for this chat group:\n${groupInstructions}`, modelInstructions?.text].filter(Boolean).join('\n\n');
};

const HEADING = 'User request:';
/** Without the headings it ends with, as whole words: `withoutLast` drops letters, and would eat into the last sentence. */
const withoutHeading = (words: string): string => {
  let end = words.length;
  while (words.endsWith(HEADING, end)) end -= HEADING.length;
  return words.slice(0, end);
};

export const antigravityDriver = (parts: AntigravityParts): Driver => {
  const { launcher, toolServer } = parts;
  // At the start of Faber, not of the first session: a temporary chat of a Faber that was killed goes even if nobody uses this
  // CLI again.
  const left = leftovers(parts.dataDir);
  // A start waits only until they are known, so its own is never among them, and never for one that is in use.
  const before = left.then(() => {});
  const swept = left.then(sweep);
  const open = new Set<Promise<void>>();
  const spawnerOf =
    (identity: ConversationIdentity | undefined): Spawner =>
    async (_bin, args, cwd, changes) => {
      const cli = launcher.cli('gemini');
      if (!cli) throw new Fail('error.notConnected');
      return (await launcher.open({ cli, args, cwd, env: markedEnv({ changes, ...(identity && { identity }) }) })).process;
    };
  const optionsOf = ({ launch, identity }: SessionOpen): AgyOptions => {
    const words = personaOf(launch);
    return {
      bin: launcher.cli('gemini')?.command ?? '',
      cwd: launch.cwd,
      data: parts.dataDir,
      effort: launch.effort ?? EFFORT,
      permissions: launch.permissions,
      leads: launch.leads && !helps(launch),
      skillsOff: launch.tools.projectSkills?.offNames ?? [],
      skillFolders: ['dir' in launch.tools.guide ? join(launch.tools.guide.dir, 'skills') : undefined, launch.tools.skills].filter((folder) => folder !== undefined),
      ownConfig: launch.tools.ownConfig,
      bringsOwnConfig: parts.bringsOwnConfig,
      words: persona,
      server: parts.server,
      spawn: spawnerOf(identity),
      before,
      temporary: launch.temporary,
      ...(toolServer && !helps(launch) && { builtin: { ...toolServer, tools: toolsOf(launch) } }),
      ...(words !== undefined && { persona: words }),
      ...(launch.model !== undefined && { model: launch.model }),
      ...(launch.resume !== undefined && { resume: launch.resume }),
      ...(parts.home !== undefined && { home: parts.home }),
      ...(identity && { identity }),
      ...(parts.timers && { timers: parts.timers }),
    };
  };
  return {
    vendor: 'gemini',
    open(start) {
      const { launch } = start;
      // It has no saved point to go on from or to go back to, and no mode in which a question on the side can touch nothing.
      if (start.fork || start.beforeTurn !== undefined) throw new Fail('error.sessionLost');
      if (launch.instructions !== undefined) throw new Fail('error.notConnected');
      const servers = helps(launch) ? [] : [...launch.tools.servers, ...launch.tools.own.servers];
      const clean = Promise.withResolvers<void>();
      open.add(clean.promise);
      void clean.promise.then(() => open.delete(clean.promise));
      return startAntigravity(optionsOf(start), servers, identified(start.sink, start.identity), clean.resolve);
    },
    /** What goes ahead of the first request. The server's own name is new in each process, so the record has the plain one. */
    async given(launch) {
      const { persona: words, builtin, leads } = optionsOf({ launch, sink: () => {} });
      const turn = { ...(words !== undefined && { persona: words }), server: 'faber', tools: builtin?.tools ?? NO_TOOLS, leads, resumed: launch.resume !== undefined };
      const text = trim(withoutHeading(trim(firstTurnText(turn, persona, ''))));
      return text === '' ? [] : [{ kind: 'instructions', text }];
    },
    canFork: () => false,
    runs: (mode) => mode,
    probe: async () => {},
    close: async () => {
      await within(Promise.all([swept, ...open]), CLEAN_LIMIT, undefined, parts.timers ?? systemTimers);
    },
  };
};
