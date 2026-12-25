// The catalog in the engine: what a start gets of the installed tools, what the reply says of them, and what each native
// session was already told, so nothing is told twice and nothing taken back stays believed.
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ServerLaunch } from '../contract/driver.ts';
import type { Services, StartMode } from '../contract/ports.ts';
import { kit as kitAct } from '../core/act.ts';
import { resumable } from '../core/model.ts';
import { byteLength } from '../lib/text.ts';
import { joined } from '../projects/own_launch.ts';
import { agentOverrides, COMPUTER, isClaude, type Kits, launchName, resources, serves } from '../projects/tools/kits.ts';
import type { Conversation, KitReport, Vendor } from '../shared/model.ts';
import type { CatalogKit, KitAsked, SavedServers } from './mcp_servers.ts';
import type { WithTakenBack } from './sessions.ts';

type Served = Parameters<typeof serves>[0] & Parameters<typeof launchName>[0];
/** This item of the catalog is off or gone: an open session that was given its server still has it. */
export const serverLost = (s: Services, item: Served): void => {
  if (serves(item)) (s.sessions as Partial<WithTakenBack>).serverGone?.(launchName(item));
};
/** An update or a repair put another copy of it in place, and kept the older files. */
export const serverReplaced = (s: Services, item: Served): void => {
  if (serves(item)) (s.sessions as Partial<WithTakenBack>).serverGone?.(launchName(item), undefined, 'replaced');
};

type Read = NonNullable<ReturnType<Services['conversations']['get']>>;
/** `[native session, catalog ids, identity of what it was started with]`. */
export type SavedKit = readonly [string, readonly string[], string | null];

// ---- What a native session was told ----

const RESOURCE_PREFIX = 'Current catalog resources for this session, replacing earlier catalog selections and paths (within current permissions):\n';
export const EMPTY_RESOURCES = 'No catalog skill instructions apply to this session. Earlier catalog skill selections and paths no longer apply.';
const sha256 = (...parts: readonly string[]): string => parts.reduce((hash, part) => hash.update(part), createHash('sha256')).digest('hex');

export const withResources = (text: string, given: string | undefined): string => (given === undefined ? text : `${RESOURCE_PREFIX}${given}\n\n${text}`);
/** Digest of exactly what stands ahead of the words. */
export const resourceDigest = (given: string | undefined): string => sha256(given === undefined ? '' : withResources('', given));
/** Digest of Faber's own guide as a session was told of it, kept apart from the kit's: a change of one never sends the other. */
export const guideDigest = (note: string | undefined): string => sha256(`faber-guide\0${note ?? ''}`);
const goesOn = (saved: SavedKit | undefined, resume: string | undefined): boolean => saved !== undefined && saved[0] === resume;

/** A resumed session that may still believe in an earlier selection is told once that none applies. */
export const resumeResources = (given: string | undefined, saved: SavedKit | undefined, resume: string | undefined, digest: string | undefined): string | undefined =>
  given === undefined && goesOn(saved, resume) && digest !== resourceDigest(undefined) ? EMPTY_RESOURCES : given;
export const resourcesChanged = (saved: SavedKit | undefined, resume: string | undefined, now: { ids: readonly string[]; identity: string | undefined; digest: string }, digest: string | undefined): boolean =>
  !(goesOn(saved, resume) && JSON.stringify(saved![1]) === JSON.stringify(now.ids) && (saved![2] ?? undefined) === now.identity && digest === now.digest);

/** What a live session knows of Faber's own guide. */
export interface LiveGuide {
  /** The line that tells this session of the guide; none where Claude Code loads it as a skill. */
  readonly note?: string;
  /** The digest of `note` once the session was told. */
  digest?: string;
  /** Goes ahead of the next ordinary message. */
  pending?: string;
  /** The line reaches this session in a user message, which a compaction can drop; a new Codex thread has it in its instructions. */
  readonly inInput: boolean;
}
export function liveGuide(note: string | undefined, start: { mode: StartMode; firstInput: boolean; saved: SavedKit | undefined; resume: string | undefined; digest: string | undefined }): LiveGuide {
  const { mode, firstInput, saved, resume } = start;
  const digest = guideDigest(note);
  const base = { inInput: firstInput && note !== undefined, ...(note === undefined ? {} : { note }) };
  if (mode === 'compact') return { ...base, ...(start.digest === undefined ? {} : { digest: start.digest }) };
  const told = goesOn(saved, resume) && start.digest === digest;
  return note !== undefined && firstInput && !told ? { ...base, pending: note } : { ...base, digest };
}
/** The CLI compacted: a line that went in a message is a summary now, so the next one carries it again. True when it will. */
export function guideCompacted(guide: LiveGuide): boolean {
  if (guide.inInput && guide.note !== undefined) {
    delete guide.digest;
    guide.pending = guide.note;
  }
  return guide.inInput;
}
/** A first input: the guide's line, then the changed catalog resources, then the words. A slash command goes alone, where
 * Claude Code reads it, and what waits goes with the next ordinary message. */
export function firstInput(text: string, waiting: { resources?: string; guide: LiveGuide }): string {
  if (text.startsWith('/')) return text;
  const words = withResources(text, waiting.resources);
  delete waiting.resources;
  const { pending } = waiting.guide;
  if (pending === undefined) return words;
  delete waiting.guide.pending;
  waiting.guide.digest = guideDigest(pending);
  return `${pending}\n\n${words}`;
}

const CARD_LIMIT = 6 * 1024;
/** The card a session starts with, and whether another one means a new native session, which gets Faber's history: a resumed
 * one may keep its first instructions. */
export function sessionCard(current: string | undefined, saved: readonly [string, string] | undefined, native: string | undefined, earlier: boolean, mode: StartMode): { card: string | undefined; reset: boolean } {
  const whole = saved && saved[0] === native && byteLength(saved[1]) <= CARD_LIMIT && saved[1].startsWith('```faber-start-card\n') && saved[1].endsWith('```');
  const previous = whole ? saved[1] : undefined;
  if (mode === 'compact') return { card: previous, reset: false };
  // A session picked up from a terminal (no earlier Faber turn, no record) keeps its own thread.
  return { card: current, reset: native !== undefined && current !== undefined && (saved !== undefined || earlier) && previous !== current };
}

export interface StartedWith {
  /** The servers by all that starts them, for the CLI that keeps a thread's. */
  readonly servers: string | undefined;
  /** The checked copy it reads. */
  readonly identity: string | undefined;
  readonly plugin: boolean;
  readonly launches: readonly ServerLaunch[];
}
/** What a session was started with, to know when it no longer has today's tools. Codex keeps the servers a thread began with;
 * the others are started again for any change. */
export function sessionIdentity(vendor: Vendor, kit: StartedWith, own: string | undefined): string | undefined {
  if (vendor === 'codex') return kit.servers === undefined ? undefined : joined(kit.servers, own);
  if (kit.identity === undefined) return undefined;
  const launches = kit.launches.map(({ name, command, args, env }) => [name, command, args, Object.fromEntries(Object.entries(env).sort(([a], [b]) => (a < b ? -1 : 1)))]);
  return sha256(JSON.stringify([kit.identity, kit.plugin, launches, own ?? null]));
}
/** The ids saved for a native session. A Codex thread keeps the servers of its earlier turns while they are the same. */
export function idsToSave(kits: Kits, vendor: Vendor, now: { ids: readonly string[]; identity: string | undefined }, saved: SavedKit | undefined): string[] {
  if (vendor !== 'codex' || !saved) return [...now.ids];
  const current = kits.serverIdentity(saved[1], { area: 'project', permissions: 'dontAsk', disabled: [] });
  // The person's own servers follow after a `+` and do not decide which catalog ids stay.
  if (current === 'servers:none' || now.identity?.split('+')[0] !== current) return [...now.ids];
  const servers = saved[1].filter((id) => kits.store.resources.some((item) => item.id === id && serves(item)));
  return [...new Set([...now.ids, ...servers])].sort();
}
/** A conversation started by another never gets more than its parent was given. */
export const narrowDelegatedSkills = (parent: readonly string[], requested: readonly string[] | undefined): readonly string[] | undefined =>
  parent.length === 0 ? requested : (requested?.filter((id) => parent.includes(id)) ?? parent);

// ---- The kit of a start ----

/** The only skills this conversation may have: what it was given, and on this PC nothing else at all. */
const onlySkills = ({ delegatedSkills = [] }: Read, vendor: Vendor): readonly string[] | undefined => (vendor === 'local' || delegatedSkills.length > 0 ? delegatedSkills : undefined);
/** The tools the thread this start goes on with already had. */
function previousIds(record: Read, vendor: Vendor): readonly string[] {
  const native = resumable(record as Conversation, vendor);
  if (native === null) return [];
  const saved = record.sessionKits?.[vendor];
  if (saved?.[0] === native) return saved[1];
  return record.messages.findLast((m) => m.vendor === vendor && m.toolKit != null)?.toolKit?.ids ?? [];
}

/** Computer use (src/engine/computer.ts). Without it its server is never delivered: without the file that says whose turn it is, nothing would
 * hold it. */
export interface ComputerUse {
  /** The settings or this CLI leave it out, whatever Catalog says. */
  withheld(vendor: Vendor): Promise<boolean>;
  /** Why this start does not have it though the person switched it on, for the reply. */
  why(asked: KitAsked): Promise<string | undefined>;
  /** Gives its server what it needs from Faber, or leaves it out of this start. */
  launch(conversation: string, server: ServerLaunch, vendor: Vendor): ServerLaunch | undefined;
  /** A switch, a removal or a setting changed: sessions that may no longer have it end. */
  revoke(): void;
  /** Before its files move: every session that has it ends. */
  endAll(): void;
}
export interface CatalogParts {
  readonly computer?: ComputerUse;
}

export function catalogKit(s: Services, kits: Kits, { computer }: CatalogParts = {}): Required<CatalogKit> {
  const computerName = launchName({ id: COMPUTER });
  /** What the next reply of a conversation says of its tools. */
  const waiting = new Map<string, KitReport>();
  const say = async (conversation: string, reply: string, report: KitReport): Promise<void> => {
    const before = s.conversations.get(conversation)?.messages.findLast((m) => m.id !== reply && (m.toolKit?.ids.length ?? 0) > 0)?.toolKit;
    const { suggested, ...rest } = report;
    const kit: KitReport = { ...rest, ids: JSON.stringify(before?.ids) === JSON.stringify(rest.ids) ? [] : rest.ids };
    // The hint is shown once in the life of this data, whatever conversation it came in.
    if (suggested != null && (await writeFile(join(s.dataDir, 'catalog-hint-seen'), '', { flag: 'wx' }).then(() => true, () => false))) kit.suggested = suggested;
    if (kit.ids.length === 0 && kit.suggested == null && kit.error == null) return;
    const written = s.conversations.message(conversation, reply, (m) => {
      m.toolKit = kit;
      if (kit.ids.length > 0) m.acts = [...(m.acts ?? []), kitAct(kit)];
    });
    if (written) s.turns.show(conversation, reply);
  };
  const report = async (conversation: string, kit: KitReport): Promise<void> => {
    const turn = s.turns.current(conversation);
    if (turn) await say(conversation, turn.reply, kit);
    else waiting.set(conversation, kit);
  };
  s.news.on('turnStarted', ({ conversation, reply }) => {
    const kit = waiting.get(conversation);
    waiting.delete(conversation);
    if (kit) void say(conversation, reply, kit).catch(() => s.log('the tools of a reply could not be written down'));
  });
  s.news.on('gone', ({ conversation }) => waiting.delete(conversation));

  const savedServers = (record: Read, { vendor, area, permissions, disabled }: KitAsked, previous: readonly string[]): SavedServers => ({
    now: kits.serverIdentity(previous, { area, permissions, disabled }),
    merge: (ids, identity) => idsToSave(kits, vendor, { ids, identity }, record.sessionKits?.[vendor]),
  });

  return {
    async kit(asked) {
      const { vendor, area, folder, conversation } = asked;
      const record = s.conversations.get(conversation);
      const project = area === 'project';
      const helps = asked.job !== undefined;
      const skills = helps ? asked.skills : record && onlySkills(record, vendor);
      // A helper's session is always new: the thread of its lead says nothing of it.
      const previous = !helps && vendor === 'codex' && record ? previousIds(record, vendor).filter((id) => skills?.includes(id) ?? true) : [];
      // A Chat takes bounded instructions as text; it never discovers files through a plugin.
      const reader = isClaude(vendor) && !project ? 'codex' : vendor;
      const got = await kits.kit({ ...asked, vendor: reader, folder: project ? folder : undefined, ...(skills ? { skills } : {}), wait: project, previous });
      try {
        // An older Claude Code takes no plugin folder: its index then says where each skill's file is.
        const choice = asked.asText ? { ...got.choice, plugin: false } : got.choice;
        const launches = choice.servers.flatMap((server) => (server.name === computerName ? (computer?.launch(conversation, server, asked.vendor) ?? []) : [server]));
        const plugin = choice.plugin && (project || !isClaude(vendor)) ? choice.ready?.snapshot?.root : undefined;
        const words = resources(choice);
        const error = (await computer?.why(asked)) ?? got.report.error;
        return {
          catalogReady: choice.catalogReady,
          root: kits.store.root,
          ...(plugin === undefined ? {} : { plugin }),
          ...(choice.skills === undefined ? {} : { skills: choice.skills }),
          skillIds: choice.skillIds,
          servers: launches,
          ...(words === undefined ? {} : { skillInstructions: words }),
          agentOverrides: agentOverrides(choice),
          kit: { servers: got.servers, identity: got.identity, plugin: plugin !== undefined, launches, ids: got.report.ids, ...(!helps && vendor === 'codex' && record ? { saved: savedServers(record, asked, previous) } : {}) },
          report: () => report(conversation, { ...got.report, ...(error == null ? {} : { error }) }),
          release: got.release,
        };
      } catch (e) {
        got.release();
        throw e;
      }
    },
    standing: async () => JSON.stringify([[...(await kits.installed())].sort(([a], [b]) => (a < b ? -1 : 1)), await kits.selection()]),
    version: () => kits.version(),
    async installed() {
      const installed = await kits.installed();
      return new Set(kits.store.resources.filter((item) => serves(item) && installed.has(item.id)).map(launchName));
    },
    serves: (name) => kits.store.resources.some((item) => serves(item) && launchName(item) === name),
    async withheld(vendor) {
      if (!(await kits.installed()).has(COMPUTER)) return [];
      return computer && !(await computer.withheld(vendor)) ? [] : [computerName];
    },
    async toolsInUse(conversation) {
      const record = await s.conversations.open(conversation).catch(() => undefined);
      if (!record) return [];
      const vendor = s.sessions.live(conversation)?.vendor ?? record.messages.findLast((m) => m.role === 'assistant' && m.vendor != null)?.vendor;
      const ids = (vendor && record.sessionKits?.[vendor]?.[1]) ?? [];
      return ids.map((id) => [id, kits.store.items.find((item) => item.id === id)?.job ?? '']);
    },
  };
}
