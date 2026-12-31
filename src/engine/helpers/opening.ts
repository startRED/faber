// A helper's session from the call to its first words. It is held to what holds for its conversation's own: the level, the
// project's pause, trust and publishing rule, the "never touch" paths and the switches (sessions/level.ts), read before its
// tools are made ready and once more right before it opens.
import { isDeepStrictEqual } from 'node:util';
import type { EventSink, Launch, Session, Tuning } from '../../contract/driver.ts';
import type { LiveSession } from '../../contract/ports.ts';
import { reasonKey, message as guardWords } from '../../core/project_guard.ts';
import { fromOutside, MAX_PER_CONVERSATION, pieceOf, requestedSkills, withChanges, withoutRequest, withRequest, workerPrompt } from '../../drivers/helper.ts';
import { offersServers } from '../../drivers/claude/launch.ts';
import { Refused } from '../../drivers/progress/common.ts';
import { asText, field } from '../../lib/json.ts';
import { trim } from '../../lib/text.ts';
import { Fail } from '../../shared/failure.ts';
import type { PermissionMode, Vendor, WebSearch } from '../../shared/model.ts';
import { withResources } from '../kits.ts';
import type { Start as DeliveryStart } from '../mcp_servers.ts';
import { unlessMissing } from '../not_ported.ts';
import { GOAL_CAP } from '../siblings/rules.ts';
import { type Level, levelOf, looking } from '../sessions/level.ts';
import { askedHere, choose, type Chosen, modeOf } from './choice.ts';
import { changesFile } from '../review.ts';
import { counted, type Crew, keyOf, NoHelper, type Start } from './run.ts';

/** What changes while the tools are made ready is asked again this often; a helper that never settles does not start. */
const ROUNDS = 5;
const CANNOT = 'that AI cannot start right now';

export interface Opened extends Chosen {
  readonly job: string;
  readonly permissions: PermissionMode;
  readonly web: WebSearch;
  readonly folder: string;
  readonly servers: readonly string[];
  readonly protected: readonly string[];
  readonly prompt: string;
  readonly hsid: number;
  readonly session: Session;
  readonly release: () => void;
}
export interface Asking {
  readonly conversation: string;
  readonly call: string;
  readonly input: unknown;
  readonly review?: Vendor;
}

/** A refusal of the engine's, in words the agent reads. */
const wordsOf = (e: unknown): unknown => {
  if (!(e instanceof Fail)) return e;
  const kinds = ['projectPaused', 'proposeBeforeStart', 'concurrencyCap', 'reviewQueueFull'] as const;
  const known = kinds.find((kind) => reasonKey({ kind } as Parameters<typeof reasonKey>[0]) === e.key);
  if (known) return new NoHelper(guardWords({ kind: known } as Parameters<typeof guardWords>[0]));
  return new NoHelper(e.key === 'error.conversationGone' ? 'the conversation is gone' : e.key);
};

/** The names of the tool servers this start gets, as a conversation's own (`givenOf` of sessions.ts). */
const serversOf = ({ area, permissions, tools }: Launch, vendor: Vendor): string[] =>
  [...tools.servers, ...tools.own.servers]
    .map(({ name }) => name)
    .filter((name) => vendor === 'gemini' || ((vendor === 'codex' || offersServers(area, permissions)) && !tools.disabledServers.includes(name)));

/** What a helper hears ahead of its brief: Faber's own skills where no plugin brings them, then the catalog's. */
const told = (prompt: string, { guideNote, skillInstructions }: Launch['tools']): string =>
  [guideNote, withResources(prompt, skillInstructions)].filter((part) => part !== undefined).join('\n\n');

export const opening = (crew: Crew) => {
  const { s } = crew;
  // Its own numbers: a word of a helper is never taken for one of a conversation's session.
  let last = 1_000_000_000;

  /** Whether one more may start in the conversation and its project. `starting` holds this one already: it is not counted. */
  const admit = ({ conversation, call, review }: Asking, live: LiveSession): void => {
    const record = s.conversations.get(conversation);
    if (!record) throw new NoHelper('the conversation is gone');
    if (unlessMissing(() => s.goals.outOfMoney(conversation), false)) throw new NoHelper(GOAL_CAP);
    if (record.area !== 'project') throw new NoHelper('helpers work only in projects');
    const key = keyOf({ conversation, call });
    const mine = crew.starting.get(key);
    crew.starting.delete(key);
    try {
      const refused = record.projectId === undefined ? null : s.projects.whyRefused(record.projectId, review ? 'reviewHelper' : 'helper');
      if (refused !== null) throw wordsOf(new Fail(refused));
      const others = [...crew.runs.values(), ...[...crew.starting.values()].filter((one) => one.placed)].filter((one) => one.conversation === conversation).length;
      const local = live.vendor === 'local';
      if (others < (local ? 1 : MAX_PER_CONVERSATION)) {
        if (mine) mine.placed = true;
        return;
      }
      throw new NoHelper(local ? 'a helper is already working and this PC has memory for one; wait for it to finish' : 'three helpers are already working; wait for one to finish');
    } finally {
      if (mine) crew.starting.set(key, mine);
    }
  };
  /** The conversation still has the agent that asked, and nobody stopped it. */
  const leads = (start: Start): LiveSession => {
    const live = s.sessions.live(start.conversation);
    const record = s.conversations.get(start.conversation);
    if (crew.closing || start.stop.signal.aborted || live?.sid !== start.sid || !record || record.stopped || record.archivedAt !== undefined) throw new Gone();
    if (start.refused !== undefined) throw new NoHelper(start.refused);
    return live;
  };
  const tuned = (now: Tuning, live: LiveSession): Tuning => {
    // The lead can edit the decision list, and a rule it works under never lifts for its helper.
    const held = live.tuning?.protected ?? [];
    const { web, summary, language, publishApproval, projectSettings, protected: own = [] } = now;
    return {
      ...(web === undefined ? {} : { web }),
      ...(summary === undefined ? {} : { summary }),
      ...(language === undefined ? {} : { language }),
      ...(publishApproval === undefined ? {} : { publishApproval }),
      ...(projectSettings === undefined ? {} : { projectSettings }),
      protected: [...new Set([...own, ...held])],
    };
  };
  /**
   * Whether the person keeps their own words out of what this model hands over. Read at each piece: it counts in an open
   * conversation too. Refused when their choice cannot be read: neither way is a safe guess.
   */
  const briefOnly = ({ vendor, model }: LiveSession): boolean => {
    if (vendor !== 'local') return false;
    const saved = s.store.localModels.now().models.find((one) => one.id === model);
    if (!saved) throw new NoHelper('the settings of the model on this PC could not be read, so this piece stays with you');
    return saved.briefOnly === true;
  };
  const wordsFor = (input: unknown, review: boolean, vendor: Vendor, folder: string, asked: string | undefined, alone = false): string => {
    // Antigravity gets no team tool, so its brief asks it to decide alone, and it reaches the project from outside.
    const prompt = workerPrompt(input, !review && vendor !== 'gemini');
    if (prompt === null) throw new NoHelper('the brief was empty');
    const whole = asked === undefined ? prompt : alone ? withoutRequest(prompt) : withRequest(asked, prompt);
    return vendor === 'gemini' ? fromOutside(folder, whole) : whole;
  };

  /** Everything is read and made ready, and nothing waits between the last look and the session. False: ask it all again. */
  const attempt = async (asking: Asking, start: Start, sink: () => EventSink, enter: (opened: Opened) => void): Promise<boolean> => {
    const { conversation, input, review } = asking;
    const live = leads(start);
    const project = s.conversations.get(conversation)?.projectId;
    const servers = crew.takings.servers(project);
    const piece = review ? { ...pieceOf(input), job: 'review' as const } : pieceOf(input);
    const skills = requestedSkills(input);
    const helper = review ? ('reviewer' as const) : ('is' as const);
    const level = (): Level => levelOf(s, conversation, modeOf(piece, review !== undefined, leads(start).permissions));
    const pick = (now: Level): Chosen => choose(s, { conversation, live, input, piece, ...(review ? { review } : {}) }, now.permissions, asked);
    admit(asking, live);
    // An empty brief is refused before anything is asked of the person's words.
    wordsFor(input, review !== undefined, 'claude', live.folder, undefined);
    const asked = live.vendor === 'local' ? askedHere(s, conversation) : undefined;
    const before = level();
    const chosen = pick(before);
    const { vendor, model, effort } = chosen;
    const folder = await s.conversations.folder(conversation);
    if (folder !== live.folder) throw new NoHelper("the project's folder changed since this session began; tell the person");
    const seen = looking(s, { conversation, vendor, folder, level });
    const settings = await seen.tuning();
    const standing = await seen.standing(before.permissions);
    if (seen.moved(before)) return false;
    const request = ['title', 'brief'].map((key) => trim(asText(field(input, key)) ?? '')).join('\n\n');
    const wanted: DeliveryStart = { conversation, vendor, permissions: before.permissions, folder, request, helper, job: piece.job, ...(skills ? { skills } : {}) };
    // Codex reads the change with git; the others can run no command here.
    const changes = piece.job === 'review' && review === undefined && vendor !== 'codex' ? await changesFile(s, conversation, folder, () => !start.stop.signal.aborted).catch(() => null) : null;
    const tools = await s.tools.delivery(wanted);
    let given = false;
    try {
      if (tools.projectSkills?.uncovered && vendor !== 'claude') throw new NoHelper("that AI cannot start here: the project's .agents/skills folder is too large or unreadable for Faber to check");
      let notes: number;
      do {
        // A note written while this reads may be a rule: it reads again, and begins again only when the rules are others.
        notes = crew.takings.notes(project);
        if (await seen.changed({ level: before, tuning: settings, standing: standing.all })) return false;
      } while (crew.takings.notes(project) !== notes);
      if (crew.takings.servers(project) !== servers) return false;
      const now = leads(start);
      admit(asking, now);
      if (!isDeepStrictEqual(pick(before), chosen)) return false;
      const tuning = tuned(settings, now);
      const prompt = wordsFor(input, review !== undefined, vendor, folder, asked, briefOnly(now)) + (changes === null ? '' : withChanges(changes));
      const launch: Launch = {
        area: 'project', cwd: folder, permissions: before.permissions, tuning, tools, helper, effort,
        ...(model === null ? {} : { model }),
        temporary: false, userHooks: before.userHooks, browse: false, conversations: false, leads: false, verify: false, progress: false, faber: false,
      };
      const hsid = ++last;
      const copy = vendor !== 'gemini' ? unlessMissing(() => s.copies.guarded(conversation, before.permissions), null) : null;
      const session = s.drivers[vendor].open({ launch, sink: sink(), ...(copy ? { copy } : {}) });
      given = true;
      const disown = counted(s, session);
      enter({
        ...chosen, job: piece.job, permissions: before.permissions, web: settings.web ?? 'live', hsid, session, folder, protected: tuning.protected ?? [],
        servers: serversOf(launch, vendor),
        // A Codex thread has both in its instructions; a model on this PC gets neither.
        prompt: vendor === 'claude' || vendor === 'gemini' ? told(prompt, tools) : prompt,
        release: () => {
          disown();
          tools.release();
        },
      });
      return true;
    } finally {
      if (!given) tools.release();
    }
  };

  /** `enter` is called in the same breath as the session opens. Throws `NoHelper` with why it did not, or `Gone`. */
  const open = async (asking: Asking, start: Start, sink: () => EventSink, enter: (opened: Opened) => void): Promise<void> => {
    try {
      const { conversation, call } = asking;
      const lead = leads(start);
      admit(asking, lead);
      // The lead on this PC holds the memory this would wait for, and waits for the helper: one at a time goes ahead.
      if (lead.vendor !== 'local') await unlessMissing(() => s.sessions.room(`helper:${keyOf({ conversation, call })}`, conversation, start.stop.signal), undefined);
      // Right after Faber opens, an account that is there looks absent until its models are listed.
      leads(start);
      await Promise.race([s.routing.modelsListed(), new Promise<void>((stopped) => start.stop.signal.addEventListener('abort', () => stopped(), { once: true }))]);
      for (let round = 0; round < ROUNDS; round += 1) {
        if (await attempt(asking, start, sink, enter)) return;
      }
      throw new NoHelper(CANNOT);
    } catch (e) {
      if (start.stop.signal.aborted) throw new Gone();
      const why = wordsOf(e);
      if (why instanceof Gone || why instanceof NoHelper) throw why;
      if (why instanceof Refused) throw new NoHelper(why.message);
      s.log(`a helper did not start: ${why instanceof Error ? why.message : 'unknown'}`);
      throw new NoHelper(CANNOT);
    }
  };
  return { open };
};
/** Nobody waits for this helper any more: its lead stopped, was archived or has another process. */
export class Gone extends Error {}
