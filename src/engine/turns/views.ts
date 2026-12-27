// `show_view` and `view_guide`: a call is stored with the reply like any other step and the screen draws from it, so all that
// happens here is its check against the views the conversation shows, and one line of answer.
import type { CallAnswerer, Services } from '../../contract/ports.ts';
import type { HandlersOf } from '../../contract/handlers.ts';
import type { Read } from '../../contract/state.ts';
import { check, GUIDE, GUIDE_TOOL, shown, TOOL } from '../../drivers/show_view.ts';

const ONLY_PROJECTS = new Set(['plan', 'team', 'before_after']);
interface Said {
  readonly ok: boolean;
  readonly text: string;
}
const no = (text: string): Said => ({ ok: false, text });

export const drawn = (c: Read | undefined, call: string, input: unknown): Said => {
  if (!c) return no('The conversation is gone.');
  const steps = c.messages.flatMap((m) => m.tools ?? []);
  // A CLI's own subagent inherits Faber's tools, but only the person's own agent's calls are drawn.
  if (steps.some((t) => t.id === call && t.parent !== undefined)) return no('Only the main agent can show a view: describe it in your report.');
  const asked = check(input, shown(steps.filter((t) => t.name === TOOL && t.ok === true && t.parent === undefined).map((t) => t.input)));
  if (typeof asked === 'string') return no(asked);
  if (asked.kind === 'remove') return { ok: true, text: `Removed view ${asked.id}.` };
  const { source } = asked;
  if (source !== undefined && ONLY_PROJECTS.has(source) && c.area !== 'project') return no('This source exists only in a Project: draw it with html.');
  if (source === 'plan' && !c.plan?.steps?.length && !c.plan?.parts?.length) return no('There is no plan to show yet: call plan first.');
  return { ok: true, text: `The person sees view ${asked.id}.` };
};

/** How long the screen has to say it is drawing this view, and then to say how it came out. With nobody looking at the
 * conversation nothing says so, and the agent goes on after the first. */
const STARTS_IN = 700;
const DRAWS_IN = 4000;

export function viewTools(s: Services): { tools: Readonly<Record<string, CallAnswerer>>; handlers: Pick<HandlersOf<'turns'>, 'view_drawn'> } {
  const waiting = new Map<string, { said(trouble: readonly string[] | null): void }>();
  const key = (conversation: string, call: string): string => `${conversation}\n${call}`;
  /** What the person's screen saw: its problems, none, or null when it did not say. */
  const seen = (conversation: string, call: string): Promise<readonly string[] | null> => new Promise((done) => {
    const at = key(conversation, call);
    // A stopped reply may leave its wait behind, and an agent may number its calls from the start again in the next one: only its own wait ends.
    const mine = {
      said(trouble: readonly string[] | null) {
        if (trouble) return end(trouble);
        cancel();
        cancel = s.clock.after(DRAWS_IN, () => end(null));
      },
    };
    const end = (trouble: readonly string[] | null): void => {
      cancel();
      if (waiting.get(at) === mine) waiting.delete(at);
      done(trouble);
    };
    let cancel = s.clock.after(STARTS_IN, () => end(null));
    waiting.set(at, mine);
  });
  return {
    tools: {
      async [TOOL](turn, call, answer) {
        const { ok, text } = drawn(s.conversations.get(turn.conversation), call.id, call.input);
        const input = call.input as { id: string; html?: unknown };
        if (!ok || typeof input.html !== 'string') return answer(ok, text);
        const trouble = await seen(turn.conversation, call.id);
        if (trouble === null) answer(true, `View ${input.id} is in your reply. It was not on the person's screen yet, so nobody checked how it came out.`);
        else if (!trouble.length) answer(true, text);
        else answer(true, `The person sees view ${input.id}, but it came out wrong: ${trouble.join('; ')}. Fix it now and send it again with the same id.`);
      },
      async [GUIDE_TOOL](_turn, _call, answer) {
        answer(true, GUIDE);
      },
    },
    handlers: {
      async view_drawn({ id, call, trouble }) {
        waiting.get(key(id, call))?.said(trouble?.slice(0, 5).map((each) => each.replace(/\s+/g, ' ').slice(0, 240)) ?? null);
      },
    },
  };
}
