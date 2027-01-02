// The MCP servers the AI opens while it works (docs/design/opened-servers.md). Faber itself is their client, so a server opens in
// the middle of a request, alike in every CLI, with no session started again. Listing one starts nothing. What is open belongs
// to the live session and ends with it; a later call in the same conversation opens it again.
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Permissions, ServerLaunch } from '../contract/driver.ts';
import type { CallAnswerer, Services } from '../contract/ports.ts';
import type { TurnRef } from '../contract/state.ts';
import { FOLDER, fullName, withinLimits } from '../core/own_servers.ts';
import { asText, field, isRecord } from '../lib/json.ts';
import { type Client, connect, ServerFailure } from '../projects/mcp_client.ts';
import { session as ownSession } from '../projects/own_launch.ts';
import { broughtBack, definitionsOf, kindsIn, knownUse, type Offer, openedText, proposedUse, serverIndex, useLine } from '../projects/server_index.ts';
import type { SkillMode } from '../shared/host.ts';
import type { OwnServer, Vendor } from '../shared/model.ts';
import type { CatalogKit } from './mcp_servers.ts';

const NOT_HERE = 'Tool servers open only in a project with Full access. Say so to the person if the work needs one, and go on by the best way left.';
const USAGE = 'Use {"open": name, "why": text}, {"server": name, "tool": name, "arguments": {…}} or {"server": name, "describe": [tools]}.';

/** One server that may be used here now, and how it starts. */
interface Openable extends Offer {
  /** Another word once it is another server under the same name. */
  readonly key: string;
  /** The AI's own program has it from its start. */
  readonly given: boolean;
  launch(folder: string): Promise<{ readonly launch: ServerLaunch; release(): void } | undefined>;
}
interface Open {
  readonly key: string;
  readonly sid: number;
  readonly client: Promise<Client>;
  /** There once it opened. */
  up?: Client;
  close(): void;
}

export interface OpenedServers {
  readonly answer: CallAnswerer;
  /** The index of a start of the conversation's own session; nothing where none may be opened. */
  index(start: { readonly conversation: string; readonly vendor: Vendor; readonly permissions: Permissions }, stacks: ReadonlySet<string>): Promise<string | undefined>;
  /** The person's own servers that the AI's program is not given at its start. A helper gets the ones its lead has open. */
  waiting(conversation: string, helps?: boolean): Promise<string[]>;
  /** The catalog's servers the conversation has open, by id, for its helpers. */
  catalogOpen(conversation: string, vendor: Vendor): Promise<string[]>;
  /** Writes a first line of use for a server the person just saved without one. It starts once, for that. */
  propose(name: string): Promise<void>;
  close(): void;
}

const plain = (name: string): string => name.toLowerCase().replace(/^(?:own|faber)-/, '').replace(/[^a-z0-9]/g, '');

export function openedServers(s: Services, catalog: CatalogKit, reach: typeof fetch = fetch): OpenedServers {
  const open = new Map<string, Map<string, Open>>();
  const calls = new Map<string, Set<AbortController>>();
  /** Moves whenever something here may no longer be open, so that nobody opens by what was read before. */
  let closings = 0;
  /** The ones started only for their first line of use, by name. */
  const asked = new Map<string, () => void>();
  const modes = async (project: string | undefined): Promise<(name: string) => SkillMode> => (await catalog.ownMode?.(project)) ?? (() => 'auto');

  // ---- What may be opened ----

  const ownOffer = (server: OwnServer, mode: SkillMode, vendor: Vendor): Openable => {
    const use = useLine(server.use ?? '') || knownUse(server.name);
    // Antigravity's program takes no server at a web address.
    const given = mode === 'always' && !(vendor === 'gemini' && server.url);
    return {
      name: fullName(server), label: server.name, key: server.revision, given,
      stacks: kindsIn(`${server.name} ${use ?? ''}`),
      ...(use ? { use } : {}),
      ...(mode === 'always' && !given ? { first: true } : {}),
      async launch() {
        const { servers } = await ownSession([server], { area: 'project', permissions: 'dontAsk', disabled: [] }, join(s.dataDir, FOLDER));
        return servers[0] && { launch: servers[0], release: () => {} };
      },
    };
  };
  const openable = async (conversation: string, vendor: Vendor): Promise<Openable[]> => {
    const c = s.conversations.get(conversation);
    if (c?.area !== 'project') return [];
    const off = (c.projectId === undefined ? undefined : s.projects.get(c.projectId)?.disabledMcpServers) ?? [];
    const modeOf = await modes(c.projectId);
    const own = withinLimits(s.store.ownServers.now()).filter((server) => !off.includes(fullName(server)) && modeOf(server.name) !== 'off').map((server) => ownOffer(server, modeOf(server.name), vendor));
    const shelf = vendor === 'local' ? [] : ((await catalog.openable?.(conversation)) ?? []).filter(({ name }) => !off.includes(name));
    const taken = new Set(own.map(({ label }) => plain(label)));
    return [...own, ...shelf.map(({ id, always, label, ...offer }): Openable => ({
      // Two of one name: the person's keeps it.
      ...offer, label: taken.has(plain(label)) ? offer.name : label, given: always,
      launch: () => catalog.launch?.(id, conversation) ?? Promise.resolve(undefined),
    }))];
  };
  const named = (all: readonly Openable[], name: string): Openable | undefined =>
    all.find((one) => one.label === name || one.name === name) ?? all.find((one) => plain(one.label) === plain(name));

  /** In Faber, though it may not be opened here. */
  const isHeld = async (name: string): Promise<boolean> =>
    [...s.store.ownServers.now().map((one) => one.name), ...(await catalog.installed())].some((one) => plain(one) === plain(name));

  // ---- What is open ----

  const drop = (conversation: string, which: (name: string, one: Open) => boolean): void => {
    closings += 1;
    const mine = open.get(conversation);
    for (const [name, one] of mine ?? []) {
      if (!which(name, one)) continue;
      mine!.delete(name);
      one.close();
    }
    if (mine?.size === 0) open.delete(conversation);
  };
  const start = (server: Openable, folder: string): Pick<Open, 'client' | 'close'> => {
    const stop = new AbortController();
    const client = (async () => {
      const found = await server.launch(folder);
      if (!found) throw new ServerFailure('its program is not on this computer, or its files are damaged');
      // Its copy of the catalog is let go when it ends, whichever moment that is.
      if (stop.signal.aborted) found.release();
      else stop.signal.addEventListener('abort', found.release, { once: true });
      try {
        return await connect(found.launch, {
          clock: s.clock, version: s.version, fetch: reach,
          spawn: async ({ command, args, env }) => (await s.launcher.open({ cli: { command, prefix: [] }, args, cwd: folder, env })).process,
        }, stop.signal);
      } catch (error) {
        stop.abort();
        throw error;
      }
    })();
    client.catch(() => {});
    return { client, close: () => stop.abort() };
  };
  const clientOf = async (conversation: string, sid: number, server: Openable, folder: string, stands: () => boolean): Promise<Client> => {
    const mine = open.get(conversation) ?? new Map<string, Open>();
    const before = mine.get(server.name);
    if (before && before.key === server.key && before.sid === sid) {
      // Two calls share the opening the first began, and the reason it failed.
      if (!before.up) return before.client;
      if (before.up.alive()) return before.up;
    }
    if (!stands()) throw new ServerFailure('it was closed meanwhile');
    before?.close();
    const now: Open = { key: server.key, sid, ...start(server, folder) };
    open.set(conversation, mine.set(server.name, now));
    try {
      now.up = await now.client;
      if (mine.get(server.name) !== now) throw new ServerFailure('it was closed');
      return now.up;
    } catch (error) {
      if (mine.get(server.name) === now) mine.delete(server.name);
      throw error;
    }
  };
  s.news.on('sessionEnded', ({ conversation, sid }) => drop(conversation, (_, one) => one.sid === sid));
  s.news.on('gone', ({ conversation }) => drop(conversation, () => true));
  s.news.on('serverGone', ({ name, project }) => {
    closings += 1;
    asked.get(name)?.();
    for (const conversation of [...open.keys()]) if (project === undefined || s.conversations.get(conversation)?.projectId === project) drop(conversation, (one) => one === name);
  });
  s.news.on('turnEnded', ({ conversation, reply }) => {
    const under = calls.get(`${conversation} ${reply}`);
    for (const one of under ?? []) one.abort();
    // One that was still opening for it has nobody left to answer.
    if (under) drop(conversation, (_, one) => !one.up);
  });

  // ---- A first line of use ----

  const keepUse = async (name: string, use: string | undefined): Promise<void> => {
    if (use === undefined) return;
    await s.store.ownServers.change((all) => all.map((one) => (one.name === name && !one.use ? { ...one, use } : one)));
    s.tell({ type: 'catalog' });
  };
  const propose = async (name: string): Promise<void> => {
    const at = closings;
    const off = (await modes(undefined))(name) === 'off';
    const server = s.store.ownServers.now().find((one) => one.name === name);
    // One that is off starts for nothing, not even for this.
    if (!server || server.use || off || at !== closings) return;
    const known = knownUse(name);
    if (known !== undefined) return keepUse(name, known);
    const full = fullName(server);
    asked.get(full)?.();
    const { client, close } = start(ownOffer(server, 'auto', 'claude'), tmpdir());
    asked.set(full, close);
    try {
      const { about } = await client;
      if (asked.get(full) === close) await keepUse(name, proposedUse(name, about));
    } catch {
      s.log('a tool server did not say what it is for');
    } finally {
      close();
      if (asked.get(full) === close) asked.delete(full);
    }
  };

  // ---- The tool ----

  const refused = (turn: TurnRef): string | undefined => {
    const c = s.conversations.get(turn.conversation);
    const live = s.sessions.live(turn.conversation);
    if (c?.area !== 'project' || live?.sid !== turn.sid || live.permissions !== 'dontAsk') return NOT_HERE;
    return c.stopped || !s.turns.stands(turn) ? 'The turn has ended.' : undefined;
  };
  const answer: CallAnswerer = async (turn, { input }, reply) => {
    const { conversation } = turn;
    const before = refused(turn);
    if (before !== undefined) return reply(false, before);
    const { vendor, folder, given } = s.sessions.live(conversation)!;
    const args = isRecord(input) ? input : {};
    const [opens, asked, tool] = [asText(args['open']), asText(args['server']), asText(args['tool'])];
    const name = opens ?? asked;
    if (!name || (opens === null && tool === null && !Array.isArray(args['describe']))) return reply(false, USAGE);
    let [all, at]: [Openable[], number] = [[], -1];
    while (at !== closings) [at, all] = [closings, await openable(conversation, vendor)];
    const server = named(all, name);
    if (!server) return reply(false, `${(await isHeld(name)) ? `${name} is in Faber, switched off by the person here. Only they can turn it on, in the Catalog: say so, and do not look for it elsewhere.` : `There is no tool server ${JSON.stringify(name)} in Faber.`} ${all.length === 0 ? 'None can be opened.' : `These can be opened: ${all.map(({ label }) => label).join(', ')}.`} Go on by the best way left, and say what was missing if it matters.`);
    // One set to Always since this session began reaches the AI's own program only at the next message.
    if (server.given && given.some((part) => part.kind === 'server' && part.name === server.name)) return reply(false, `${server.label} is already among your own tools in this conversation: call them directly.`);
    const key = `${conversation} ${turn.reply}`;
    const stop = new AbortController();
    const mine = calls.get(key) ?? new Set();
    calls.set(key, mine.add(stop));
    const local = vendor === 'local';
    try {
      const client = await clientOf(conversation, turn.sid, server, folder, () => at === closings && !stop.signal.aborted && refused(turn) === undefined);
      // The person may have stopped it or gone to another mode while it opened.
      const now = refused(turn);
      if (now !== undefined) return reply(false, now);
      const { tools } = client.about;
      if (opens !== null) {
        if (server.use === undefined) void keepUse(server.label, proposedUse(server.label, client.about)).catch(() => {});
        return reply(true, openedText(server.label, client.about, local));
      }
      if (tool === null) {
        const wanted = tools.filter((one) => (args['describe'] as unknown[]).includes(one.name));
        return reply(wanted.length > 0, wanted.length > 0 ? definitionsOf(wanted) : `It has none of these. Its tools: ${tools.map((one) => one.name).join(', ')}.`);
      }
      const one = tools.find((each) => each.name === tool);
      if (!one) return reply(false, `${server.label} has no tool ${JSON.stringify(tool)}. Its tools: ${tools.map((each) => each.name).join(', ')}.`);
      const { ok, text, pictures } = broughtBack(await client.call(tool, field(args, 'arguments'), stop.signal));
      return reply(ok, ok ? text : `${text}\n\nWhat the tool takes:\n${definitionsOf([one])}`, pictures);
    } catch (error) {
      const reason = error instanceof ServerFailure ? error.message : 'something failed inside Faber';
      if (!(error instanceof ServerFailure)) s.log('a tool server could not be used');
      return reply(false, `${server.label} could not be used: ${reason}. Tell the person in plain words what was missing and go on by the best way left. Do not write as if it had been used.`);
    } finally {
      mine.delete(stop);
      if (mine.size === 0) calls.delete(key);
    }
  };

  const openHere = (conversation: string): string[] => [...(open.get(conversation) ?? [])].filter(([, one]) => one.up?.alive()).map(([name]) => name);
  return {
    answer,
    async index({ conversation, vendor, permissions }, stacks) {
      if (permissions !== 'dontAsk') return undefined;
      const all = (await openable(conversation, vendor)).filter(({ given }) => !given);
      return serverIndex(all, stacks, vendor === 'local');
    },
    async waiting(conversation, helps = false) {
      const modeOf = await modes(s.conversations.get(conversation)?.projectId);
      const mine = helps ? openHere(conversation) : [];
      return s.store.ownServers.now().filter(({ name }) => modeOf(name) === 'off' || (modeOf(name) !== 'always' && !mine.includes(fullName({ name, revision: '' })))).map(fullName);
    },
    async catalogOpen(conversation, vendor) {
      const mine = openHere(conversation);
      if (mine.length === 0 || vendor === 'local') return [];
      return ((await catalog.openable?.(conversation)) ?? []).filter(({ name }) => mine.includes(name)).map(({ id }) => id);
    },
    propose,
    close() {
      for (const end of asked.values()) end();
      for (const conversation of [...open.keys()]) drop(conversation, () => true);
    },
  };
}
