// The helper's call on the lead's reply: its team name, what was said to it, and how it ended. The call is the only record of a
// helper on the disk.
import type { Services } from '../../contract/ports.ts';
import type { Read } from '../../contract/state.ts';
import { TOOL_OUTPUT_CHARS } from '../../contract/driver.ts';
import { runsInBackground } from '../../core/model.ts';
import { briefFiles, pieceOf } from '../../drivers/helper.ts';
import { asText, field } from '../../lib/json.ts';
import { isBlank, takeChars } from '../../lib/text.ts';
import { cloned } from '../../shared/codec/codec.ts';
import type { HelperTeam, Message, TeamKind, TeamMessage, Told, ToolUse } from '../../shared/model.ts';
import { keyOf } from './run.ts';
import NAMES from '../../../ui/locales/helper-names.json' with { type: 'json' };

const HANDED = new Set(['Helper', 'Agent', 'Task', 'Review']);
type Final = Pick<ToolUse, 'ok' | 'ended' | 'output'>;

export const records = (s: Services) => {
  /** Results the CLI got before the helper was over (a question, "still working"), and how each helper really ended, by `keyOf`. */
  const released = new Set<string>();
  const finals = new Map<string, Final & { readonly conversation: string }>();

  const messageOf = (conversation: string, call: string): Readonly<Message> | undefined => s.conversations.get(conversation)?.messages.findLast((m) => m.tools?.some((t) => t.id === call));
  const tool = (conversation: string, call: string): ToolUse | undefined => messageOf(conversation, call)?.tools?.find((t) => t.id === call);
  const change = (conversation: string, call: string, make: (tool: ToolUse) => void): void => {
    const message = messageOf(conversation, call);
    if (message && s.conversations.tool(conversation, call, make)) s.turns.show(conversation, message.id, true);
  };
  const team = (conversation: string, call: string): HelperTeam | undefined => tool(conversation, call)?.team;
  const name = (conversation: string, call: string): string => team(conversation, call)?.name ?? call;
  const changeTeam = (conversation: string, call: string, make: (team: HelperTeam) => void): void => {
    if (!team(conversation, call)) return;
    change(conversation, call, (t) => {
      const next = cloned(t.team as HelperTeam);
      make(next);
      t.team = next;
    });
  };
  const newName = (record: Read | undefined, title: string, number: number): string => {
    const language = s.store.settings.now().language ?? 'en';
    const numbered = (n: number): string => ((NAMES as Record<string, string>)[language] ?? NAMES.en).replaceAll('{n}', String(n));
    const used = (one: string): boolean => record?.messages.some((m) => m.tools?.some((t) => t.team?.name === one)) ?? false;
    let found = language === 'en' && !isBlank(title) && !used(title) ? title : numbered(number);
    for (let n = number + 1; used(found); n += 1) found = numbered(n);
    return found;
  };
  const said = (conversation: string, call: string, make: (told: Told[]) => void): void =>
    change(conversation, call, (t) => {
      const told = (t.told ?? []).map((one) => ({ ...one }));
      make(told);
      t.told = told;
    });

  return {
    tool,
    team,
    name,
    changeTeam,
    said,
    /** Gives the call its team name, once. */
    join(conversation: string, call: string, input: unknown): void {
      const found = tool(conversation, call);
      if (!found || found.team) return;
      const title = asText(field(input, 'title')) ?? 'A piece of work';
      const reply = s.turns.current(conversation)?.reply;
      const calls = s.conversations.get(conversation)?.messages.find((m) => m.id === reply)?.tools?.filter((t) => HANDED.has(t.name)) ?? [];
      const mine = newName(s.conversations.get(conversation), title, Math.max(calls.findIndex((t) => t.id === call), 0) + 1);
      const files = briefFiles(asText(field(input, 'brief')) ?? '');
      change(conversation, call, (t) => void (t.team = { name: mine, job: pieceOf(input).job, title, files, state: 'running', messages: [] }));
    },
    /** One message between the lead and a helper, or two helpers, on the call of each. */
    message(conversation: string, [from, to]: readonly [string, string], kind: TeamKind, text: string, question?: string): void {
      const plain = (id: string): boolean => id === 'lead' || id === 'engine';
      const named = (id: string): string => (plain(id) ? id : name(conversation, id));
      const message: TeamMessage = {
        id: s.newId(), from, to, fromName: named(from), toName: named(to), kind, text, at: s.clock.now(),
        ...(question === undefined ? {} : { question }),
        ...(kind === 'ask' ? { state: 'waiting' } : {}),
      };
      for (const call of [from, to].filter((id) => !plain(id))) {
        changeTeam(conversation, call, (its) => {
          if (kind === 'ask') its.state = 'waitingLead';
          if (kind === 'answer' || kind === 'noAnswer') {
            its.state = 'running';
            const ask = its.messages.find((m) => m.kind === 'ask' && m.question === question);
            if (ask) ask.state = kind === 'answer' ? 'answered' : 'lapsed';
          }
          its.messages.push({ ...message });
        });
      }
    },
    /** A message still on its way when the helper ended never reached it. */
    neverRead(conversation: string, call: string, ids: readonly string[]): void {
      if (ids.length) said(conversation, call, (told) => told.filter((t) => ids.includes(t.id)).forEach((t) => (t.taken = false)));
    },
    /** Cut off by a Stop or a close, not broken: the screen says stopped. */
    stopped: (conversation: string, call: string): void => change(conversation, call, (t) => void (t.interrupted = true)),
    /** How the helper really ended. What its CLI's wrapper says later cannot replace it. */
    ended(conversation: string, call: string, ok: boolean, text: string): void {
      const key = keyOf({ conversation, call });
      released.delete(key);
      const final: Final = { ok, ended: s.clock.now(), output: takeChars(text, TOOL_OUTPUT_CHARS) };
      if (finals.size >= 256) for (const old of [...finals.keys()].slice(0, 128)) finals.delete(old);
      finals.set(key, { ...final, conversation });
      change(conversation, call, (t) => void Object.assign(t, final));
    },
    /** The lead heard something of this call, and its helper goes on. */
    release: (conversation: string, call: string): void => void released.add(keyOf({ conversation, call })),
    /**
     * The CLI said the call has its result. Ours was only a question or "still working", or the helper's end came first: the
     * step says what is true of the helper.
     */
    echoed(conversation: string, call: string, works: boolean): void {
      const final = finals.get(keyOf({ conversation, call }));
      if (final) {
        const { conversation: _, ...kept } = final;
        return change(conversation, call, (t) => void Object.assign(t, kept));
      }
      if (!works) return;
      change(conversation, call, (t) => {
        delete t.ok;
        delete t.ended;
        delete t.output;
        delete t.facts;
      });
    },
    /**
     * The lead's own steps under way: until they return it cannot think. A command it left in the background counts too.
     */
    open(conversation: string): readonly string[] {
      const reply = s.turns.current(conversation)?.reply;
      const tools = s.conversations.get(conversation)?.messages.find((m) => m.id === reply)?.tools ?? [];
      return tools.filter((t) => t.parent === undefined && t.ok === undefined && !released.has(keyOf({ conversation, call: t.id })) && !runsInBackground(t)).map((t) => t.id);
    },
    forget(conversation: string): void {
      for (const [key, final] of finals) if (final.conversation === conversation) finals.delete(key);
    },
  };
};
export type Records = ReturnType<typeof records>;
