// The toolbox of a project's agent: its limits, the catalog, and one larger offer for a small request. A change of Faber itself
// needs the person's card, their "Always" for that kind of change, their full trust in Faber's own setup, or Full access for a
// checked install; and each is asked again right before it happens. What an agent says never reaches a card.
import type { CallAnswerer, Services } from '../contract/ports.ts';
import type { TurnRef } from '../contract/state.ts';
import { faberTrust } from '../core/model.ts';
import { isRecord } from '../lib/json.ts';
import { alike } from '../projects/outside_tools.ts';
import { nativeInventory, type patientReader } from '../projects/tool_inventory.ts';
import * as box from '../projects/toolbox.ts';
import { type Installer, InstallRefused, isComputer, type Kits, type Refused, serves } from '../projects/tools/kits.ts';
import type { FindNode } from '../projects/tools/node.ts';
import { type OwnSkills, textOf } from '../projects/tools/own.ts';
import type { OpenHit } from '../shared/host.ts';
import type { Vendor } from '../shared/model.ts';
import type { ToolItem } from '../shared/projects.ts';
import { stale } from './approvals/cards.ts';
import type { decisionLog } from './approvals/decision_log.ts';
import { type ComputerUse, serverLost } from './kits.ts';
import type { OutsideDesk } from './tools/outside.ts';
import type { Peek } from './tools/skills.ts';
import { replacement } from './toolbox_replace.ts';

/** What becomes of it in the conversations that are open (`serverLost`), otherwise than in 2.0, where they kept it. */
const SERVER_OFF = 'Open conversations that have its tools lose them when their current turn ends, this one too; new ones start without them.';
export type Answer = (ok: boolean, text: string) => void;
/** How a change was allowed. */
export type How = 'trust' | 'always' | 'full_access' | 'once';
/** The installed catalog and what changes it. */
export interface Shop {
  readonly kits: Kits;
  /** The person's own skills, which are in the kits' store. */
  readonly own?: OwnSkills;
  /** The files of a skill that is not installed. */
  readonly peek?: Peek;
  readonly installer: Installer;
  /** Where Node is, when it is installed. */
  readonly node: FindNode;
  /** Free memory of the graphics card, in megabytes. */
  readonly vram: () => Promise<number | null>;
}
export interface ToolboxParts extends Shop {
  readonly computer?: ComputerUse;
  /** The record of these changes, one for all who write in it. */
  readonly log: ReturnType<typeof decisionLog>;
  /** The public directories. The caller grants live access. */
  readonly search: (query: string) => Promise<OpenHit[]>;
  readonly reader: ReturnType<typeof patientReader>;
  /** The servers a CLI listed in this folder that Faber did not give it. */
  readonly outside: (project: string, vendor: Vendor, folder: string) => readonly string[];
  /** What is installed in the CLIs and not in Faber. */
  readonly away?: OutsideDesk;
}
/** What an install, a switch, a removal and a replacement share. */
export interface Desk extends Pick<Shop, 'kits' | 'installer'> {
  /** Why this turn may change nothing now, when it may not. */
  closed(turn: TurnRef): string | undefined;
  /** The item this turn may change now, or the sentence that says why not. The area and the mode are read from the process in
   * use: Codex keeps the tool list of a thread, so being offered the tool proves nothing. */
  target(turn: TurnRef, id: unknown): ToolItem | string;
  pluginOf(item: ToolItem): ReturnType<Kits['store']['plugins']['find']>;
  /** Trust in the settings, or "Always" for this kind of change. */
  standing(conversation: string, tool: string): How | undefined;
  /** Puts the card on the reply. The answer is acted on only while the turn that asked still may. */
  ask(turn: TurnRef, card: { readonly call: string; readonly tool: string; readonly item: ToolItem; readonly input: unknown }, answer: Answer, decided: (allow: boolean, how: How) => Promise<void>): void;
  /** Writes a decision or a result down. False when it is not in the file. */
  record(change: Omit<box.Change, 'at'>): Promise<boolean>;
  /** An allowed change counts as work until it ends: an update of Faber waits for it. */
  working<T>(work: () => Promise<T>): Promise<T>;
  /** An update of Faber is about to restart it. */
  held(): boolean;
}

const ENDED = 'The turn has ended.';
const ONE_ACTION = 'Use exactly one catalog action: query, install, bring, set_enabled, remove, update or repair.';
const ACTIONS = ['install', 'bring', 'set_enabled', 'remove', 'repair', 'update'];
/** Plan changes nothing by its nature, and a request of Faber itself has no say over Faber. */
export const mayChange = (mode: string): boolean => mode !== 'plan' && mode !== 'isolated';
type Kind = 'install' | 'switch' | 'remove';
interface Wanted {
  readonly kind: Kind;
  readonly item: ToolItem;
  readonly enabled?: boolean;
}

export interface Toolbox {
  readonly tools: Readonly<Record<string, CallAnswerer>>;
  /** A change an agent was allowed to make is under way. */
  busy(): boolean;
}

/** The parts that need no catalog. */
export function limitsAndOffers(s: Services): Toolbox['tools'] {
  /** At most once in a conversation: the code counts it, the agent's own judgment cannot. A refusal leaves it for later. */
  const bigger: CallAnswerer = (turn, { id: call, input }, reply) => {
    const { conversation } = turn;
    const c = s.conversations.get(conversation);
    if (c?.area !== 'project') return reply(false, box.BIGGER_NOT_HERE);
    if (c.biggerOffered) return reply(true, box.BIGGER_ONCE);
    const message = c.messages.find((m) => m.id === turn.reply && m.status === 'streaming');
    if (!message || !s.turns.stands(turn)) return reply(false, ENDED);
    if (c.keepGoing) return reply(true, box.BIGGER_AWAY);
    if (message.permissions?.length) return reply(true, box.BIGGER_WAITING);
    const card = box.biggerCard(input);
    if (!card) return reply(false, box.BIGGER_INPUT);
    const put = s.approvals.own(turn, {
      requestId: call,
      tool: 'AskUserQuestion',
      input: card,
      answered: ({ allow, answers }) => reply(true, box.biggerReply(card, allow ? box.pickedOf(card, answers) : undefined)),
    });
    if (!put) return reply(false, ENDED);
    s.conversations.edit(conversation, 'tools', (record) => void (record.biggerOffered = true));
  };
  return {
    [box.QUOTA_TOOL]: (_, __, reply) => reply(true, box.quota(s.routing.usage(), s.clock.now() / 1000)),
    [box.OFFER_BIGGER_TOOL]: bigger,
  };
}

export function toolbox(s: Services, parts: ToolboxParts): Toolbox {
  const { kits, own, installer, computer, log, reader, search, outside, away } = parts;
  const { store } = kits;
  let running = 0;
  let restarting = false;
  s.news.on('held', ({ on }) => void (restarting = on));

  const desk: Desk = {
    kits,
    installer,
    pluginOf: (item) => store.plugins.find((plugin) => plugin.id === item.id),
    held: () => restarting,
    closed({ conversation, reply, sid }) {
      const c = s.conversations.get(conversation);
      const live = s.sessions.live(conversation);
      if (c?.area !== 'project') return box.NOT_HERE;
      if (c.stopped) return 'The turn was stopped.';
      if (live?.sid !== sid) return box.NOT_HERE;
      if (!mayChange(live.permissions)) return box.PLAN;
      const message = c.messages.find((m) => m.id === reply && m.status === 'streaming');
      if (!message || !s.turns.stands({ conversation, reply, sid })) return ENDED;
      if (message.permissions?.some((card) => box.isSelfChange(card.tool))) return box.WAITING;
      return undefined;
    },
    target: (turn, id) => desk.closed(turn) ?? (own?.base ?? store).items.find((item) => item.id === id) ?? box.UNKNOWN,
    standing: (conversation, tool) => (faberTrust(s.store.settings.now()) ? 'trust' : s.approvals.granted(conversation, tool) ? 'always' : undefined),
    ask(turn, { call, tool, item, input }, answer, decided) {
      const put = s.approvals.own(turn, {
        requestId: call,
        tool,
        input,
        answered({ allow, always }) {
          const now = desk.target(turn, item.id);
          if (typeof now === 'string') {
            answer(false, now);
            throw stale();
          }
          const remember = allow && always;
          if (remember) s.approvals.remember(turn.conversation, tool);
          // The person's click is over; what it started tells the agent by itself.
          void decided(allow, remember ? 'always' : 'once').catch(() => {
            s.log('a change of the catalog broke off');
            answer(false, box.FAILED);
          });
        },
      });
      if (!put) answer(false, ENDED);
    },
    record: (change) => log(box.changeLine({ at: s.clock.now(), ...change })),
    async working(work) {
      running += 1;
      try {
        return await work();
      } finally {
        running -= 1;
      }
    },
  };

  // ---- Installing, switching and removing ----

  /** Asked before the card and again after it: the store may have changed while it waited. */
  const refusedBy = async ({ kind, item }: Wanted): Promise<Refused | undefined> => {
    const said = (text: string | undefined): Refused | undefined => (text === undefined ? undefined : { ok: false, text });
    // An instruction the person wrote is in force, or not, by their hand alone (R640).
    const theirs = kind === 'install' ? undefined : (await own?.records())?.get(item.id);
    if (theirs && theirs.removedAt === undefined) return said(box.PERSONS_SKILL);
    if (kind === 'remove') return said(await installer.whyNotRemove(item.id));
    if (kind === 'switch') return said(await installer.whyNotSwitch(item.id));
    return (await installer.held(item)) ?? said((await installer.lacksNode(item)) ? box.NO_NODE : undefined);
  };
  const act: Readonly<Record<Kind, (wanted: Wanted) => Promise<readonly [ok: boolean, text: string, result: string]>>> = {
    async remove({ item }) {
      const { id } = item;
      try {
        await installer.remove(id, 'agent');
        return [true, `Removed ${id}. Undo is available in Catalog until Faber restarts. ${serves(item) ? SERVER_OFF : 'New conversations receive the change; this conversation keeps its existing tools.'}`, 'removed'];
      } catch {
        return [false, 'Could not remove the tool. Check its state in Catalog.', 'failed'];
      }
    },
    async switch({ item, enabled = false }) {
      const { id } = item;
      try {
        await installer.setEnabled(id, enabled, 'agent');
        if (enabled) await kits.seat(id).catch(() => {});
        return [true, `${enabled ? 'Enabled' : 'Disabled'} ${id}. ${!enabled && serves(item) ? SERVER_OFF : 'The change applies to new conversations; this conversation keeps its existing tools.'}`, enabled ? 'enabled' : 'disabled'];
      } catch {
        return [false, 'Could not change the catalog switch. Check its state in Catalog.', 'failed'];
      }
    },
    async install({ item }) {
      try {
        await installer.install(item, 'agent');
        await kits.seat(item.id).catch(() => {});
        return [true, box.installed(item, desk.pluginOf(item) !== undefined), 'installed'];
      } catch (e) {
        if (e instanceof InstallRefused && e.why === 'node') return [false, box.NO_NODE, 'failed'];
        if (e instanceof InstallRefused && e.why === 'held') return [e.message === box.ALREADY, e.message, 'refused'];
        s.log(`the agent's install of ${item.id} failed`);
        return [false, box.FAILED, 'failed'];
      }
    },
  };
  /** The decision is written first: a change the person can read about never happened unrecorded, however it was allowed. */
  const run = async (turn: TurnRef, wanted: Wanted, how: How, answer: Answer): Promise<void> => {
    const { kind, item, enabled } = wanted;
    const removing = kind === 'remove';
    const now = desk.target(turn, item.id);
    if (typeof now === 'string') return answer(false, now);
    if (restarting) return answer(false, removing ? 'Faber is about to restart for an update, so nothing was removed. Ask again afterwards.' : box.UPDATING);
    const change = { kind, item, how, conversation: turn.conversation, ...(enabled === undefined ? {} : { enabled }) };
    const [ok, text] = await desk.working(async () => {
      const refused = await refusedBy(wanted);
      if (refused) return [refused.ok, refused.text] as const;
      // The person may have stopped it, or gone to Plan, while the store was read.
      const still = desk.target(turn, item.id);
      if (typeof still === 'string') return [false, still] as const;
      if (!(await desk.record({ ...change, result: 'allowed' }))) return [false, removing ? 'Nothing was changed: Faber could not write its record of the removal.' : box.NO_RECORD] as const;
      const [done, said, result] = await act[kind](wanted);
      await desk.record({ ...change, result });
      if (kind !== 'install') computer?.revoke();
      if (done && kind !== 'install' && enabled !== true) serverLost(s, item);
      return [done, said] as const;
    });
    answer(ok, text);
  };
  const change = async (turn: TurnRef, call: string, kind: Kind, id: unknown, enabled: boolean | undefined, answer: Answer): Promise<void> => {
    const item = desk.target(turn, id);
    if (typeof item === 'string') return answer(false, item);
    if (kind !== 'remove' && enabled !== false && isComputer(item)) return answer(false, box.PERSON_ONLY);
    const wanted: Wanted = { kind, item, ...(enabled === undefined ? {} : { enabled }) };
    const refused = await refusedBy(wanted);
    if (refused) return answer(refused.ok, refused.text);
    // The turn may have ended, the mode changed or a second call come in while the store was read.
    const still = desk.target(turn, id);
    if (typeof still === 'string') return answer(false, still);
    const tool = box.changeTool(kind);
    const checked = kind === 'install' && installer.shipped(item) && s.sessions.live(turn.conversation)?.permissions === 'dontAsk' ? 'full_access' : undefined;
    const how = desk.standing(turn.conversation, tool) ?? checked;
    if (how) return run(turn, wanted, how, answer);
    const input = { ...box.installCard(item, desk.pluginOf(item)), ...(enabled === undefined ? {} : { enabled }), ...(kind === 'remove' ? { remove: true } : {}) };
    desk.ask(turn, { call, tool, item, input }, answer, async (allow, by) => {
      if (allow) return run(turn, wanted, by, answer);
      await desk.record({ ...wanted, how: 'once', result: 'declined', conversation: turn.conversation });
      answer(false, kind === 'install' ? box.NOT_ALLOWED : 'The person said no. Do not retry; they can change it in Catalog.');
    });
  };

  // ---- Looking for a tool ----

  const find = async (turn: TurnRef, query: string): Promise<string> => {
    const { conversation, sid } = turn;
    const c = s.conversations.get(conversation);
    const live = s.sessions.live(conversation);
    const project = c?.area === 'project' ? c.projectId : undefined;
    const words = await box.english();
    const online = project !== undefined && live?.sid === sid && live.permissions !== 'isolated' && (s.store.settings.now().webSearch ?? 'live') === 'live';
    const rows = async (): Promise<(readonly [string, string])[]> => {
      if (project === undefined || !live) return [];
      const lists = await reader(true, async () => [await nativeInventory(live.vendor, undefined, live.folder)]);
      const own = lists.find((list) => list.vendor === live.vendor)?.rows ?? [];
      return [...outside(project, live.vendor, live.folder).map((name) => [name, 'server'] as const), ...own.map((row) => [row.name, row.kind] as const)];
    };
    const [open, native] = await Promise.all([online ? search(query).catch(() => undefined) : [], rows()]);
    const [installed, { disabled }] = await Promise.all([kits.installed(), kits.selection()]);
    const entries = store.items.map((item) => {
      const here = installed.has(item.id);
      return { item, plugin: desk.pluginOf(item) !== undefined, installed: here, on: here && !disabled.includes(item.id) };
    });
    return box.catalog(query, { entries, kits: installer.goals, native, open, words: (key) => words.get(key) });
  };

  // ---- What the person has outside Faber ----

  /** Always by a click: no trust or earlier answer brings one in. The agent names it and hears nothing else of what is there. */
  const bring = async (turn: TurnRef, call: string, name: unknown, answer: Answer): Promise<void> => {
    if (typeof name !== 'string' || alike(name) === '') return answer(false, 'bring takes the name of one skill or tool server.');
    const before = desk.closed(turn);
    if (before !== undefined || !away) return answer(false, before ?? box.FAILED);
    const found = (await away.rows()).filter(({ tool }) => alike(tool.name) === alike(name));
    const one = found.find(({ here }) => here !== undefined) ?? found.find((row) => row.path !== undefined || row.server !== undefined) ?? found[0];
    if (!one) return answer(false, box.NOWHERE);
    const { tool, here } = one;
    if (here !== undefined) return answer(true, box.isHere(here));
    if (one.path === undefined && one.server === undefined) return answer(false, box.STAYS_OUT);
    if (tool.needs.length > 0) return answer(false, box.needsValues(tool));
    const seal = await away.seal(one);
    const still = desk.closed(turn);
    if (still !== undefined) return answer(false, still);
    const put = s.approvals.own(turn, {
      requestId: call,
      tool: box.changeTool('bring'),
      input: { kind: tool.kind, name: tool.name, programs: tool.programs },
      answered({ allow }) {
        const now = desk.closed(turn);
        if (now !== undefined) {
          answer(false, now);
          throw stale();
        }
        if (!allow) return answer(false, 'The person said no. Do not retry; they can bring it from Catalog.');
        void desk.working(async () => {
          const now = (await away.rows()).find((row) => row.tool.id === tool.id);
          if (!now || (await away.seal(now)) !== seal) throw new Error('it changed since the card');
          return away.handlers.outside_bring({ id: tool.id }, { outside: false, checkRevoked: () => {} });
        }).then(async ({ skill, server }) => {
          if (skill === undefined) return answer(true, box.broughtServer(server ?? tool.name));
          const folder = await own?.folder(skill);
          answer(true, box.broughtSkill(skill, folder, folder === undefined ? undefined : await textOf(folder, 'SKILL.md')));
        }).catch(() => {
          s.log('something from outside could not be brought in');
          answer(false, box.NOT_BROUGHT);
        });
      },
    });
    if (!put) answer(false, ENDED);
  };

  const replace = replacement(s, desk);
  const catalog: CallAnswerer = async (turn, { id: call, input }, reply) => {
    const args = isRecord(input) ? input : {};
    const [action] = ACTIONS.filter((name) => Object.hasOwn(args, name));
    if (action !== undefined && Object.keys(args).length !== 1) return reply(false, ONE_ACTION);
    const asked = action === undefined ? undefined : args[action];
    switch (action) {
      case 'repair':
      case 'update':
        return replace(turn, call, action, asked, reply);
      case 'set_enabled':
        if (!isRecord(asked) || Object.keys(asked).length !== 2 || typeof asked['id'] !== 'string' || typeof asked['enabled'] !== 'boolean') return reply(false, 'set_enabled requires only a catalog id and a boolean enabled state.');
        return change(turn, call, 'switch', asked['id'], asked['enabled'], reply);
      case 'bring':
        return bring(turn, call, asked, reply).catch(() => reply(false, box.NOT_BROUGHT));
      case 'install':
      case 'remove':
        return change(turn, call, action, asked, undefined, reply);
      default: {
        const query = typeof args['query'] === 'string' ? args['query'] : '';
        const text = await find(turn, query).catch(() => undefined);
        return text === undefined ? reply(false, 'Faber could not read the catalog.') : reply(true, text);
      }
    }
  };
  return { tools: { [box.CATALOG_TOOL]: catalog }, busy: () => running > 0 };
}
