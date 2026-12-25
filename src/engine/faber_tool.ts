// Answers the `faber` tool (R585) in the conversation's scope: Plan and Isolated, which change nothing, run only true reads,
// and a Chat never reaches a project's own commands. The host applies each command's reach for this conversation (R499).
import type { CallAnswerer, Services } from '../contract/ports.ts';
import { ranUnasked } from '../core/act.ts';
import type { Commands } from '../core/commands.ts';
import { request } from '../drivers/faber_tool.ts';
import { charCount, nthAt } from '../lib/text.ts';
import { Fail, failureOnWire } from '../shared/failure.ts';
import { mayChange } from './toolbox.ts';

/** The longest the agent waits for a command. Only the wait ends: what the command began runs to its end. */
const PATIENCE = 120_000;
/** The most characters of an answer the agent reads. */
const MAX_ANSWER = 20_000;

/** Whole up to `MAX_ANSWER`, else valid JSON with its start, cut before a data address it would split: half a picture misleads. */
export async function bounded(text: string): Promise<string> {
  const at = text.length > MAX_ANSWER ? nthAt(text, MAX_ANSWER) : null;
  if (at === null) return text;
  const start = text.slice(0, at);
  let characters = MAX_ANSWER;
  for (let from = at; from < text.length;) {
    let end = Math.min(from + 128 * 1024, text.length);
    if (text.codePointAt(end - 1)! > 0xffff) end--;
    characters += charCount(text.slice(from, end));
    from = end;
    if (from < text.length) await new Promise<void>((done) => setImmediate(done));
  }
  const data = start.lastIndexOf('data:');
  const kept = data >= 0 && !start.includes('"', data) ? start.slice(0, data) : start;
  return JSON.stringify({ truncated: true, characters, text: kept, note: 'The answer was too long; narrow the arguments (a smaller limit or range) to read the rest.' });
}
/** The refusal as the command line reads it: its key alone, or with what it is about, such as the request a person must answer. */
const refusal = (e: unknown): string => JSON.stringify(e instanceof Fail ? failureOnWire(e) : 'error.host.badReply');

export const faberCall = (s: Services, commands: Commands): CallAnswerer => async ({ conversation, sid }, { input }, reply) => {
  const live = s.sessions.live(conversation);
  if (live?.sid !== sid) return;
  const asked = request(input);
  if (typeof asked === 'string') return reply(false, asked);
  const scope = { readOnly: !mayChange(live.permissions), project: s.conversations.get(conversation)?.area === 'project' };
  if ('find' in asked) {
    const found = commands.find(asked.find, scope);
    return reply(true, found.length === 0 ? 'No Faber command matches these words here; try others.' : await bounded(JSON.stringify(found)));
  }
  const waited = Promise.withResolvers<readonly [boolean, string]>();
  const cancel = s.clock.after(PATIENCE, () => waited.resolve([false, `The command took longer than ${PATIENCE / 1000} seconds; it may still finish.`]));
  const ran = commands.run(conversation, asked.run, asked.args, scope).then((value) => [true, JSON.stringify(value ?? null)] as const, (e: unknown) => [false, refusal(e)] as const);
  const [ok, text] = await Promise.race([ran, waited.promise]).finally(cancel);
  reply(ok, await bounded(text));
};

/** The line that says Faber ran one of the agent's commands without asking, on the reply under way, else on the last one.
 * `label`: the group its card would have named. A conversation with no reply yet gets none. */
export async function noteRanUnasked(s: Services, conversation: string, label: string, ok: boolean): Promise<void> {
  const { messages } = await s.conversations.open(conversation);
  const reply = s.turns.current(conversation)?.reply ?? messages.findLast((m) => m.role === 'assistant')?.id;
  if (reply === undefined) return;
  s.conversations.message(conversation, reply, (m) => void (m.acts = [...(m.acts ?? []), ranUnasked(label, ok)]));
  s.turns.show(conversation, reply);
}
