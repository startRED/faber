// `show_view` and `view_guide`: a call is stored with the reply like any other step and the screen draws from it, so all that
// happens here is its check against the views the conversation shows, and one line of answer.
import type { CallAnswerer, Services } from '../../contract/ports.ts';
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

export const viewTools = (s: Services): Readonly<Record<string, CallAnswerer>> => ({
  async [TOOL](turn, call, answer) {
    const { ok, text } = drawn(s.conversations.get(turn.conversation), call.id, call.input);
    answer(ok, text);
  },
  async [GUIDE_TOOL](_turn, _call, answer) {
    answer(true, GUIDE);
  },
});
