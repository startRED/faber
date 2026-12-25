// What a subagent did, as facts (R161 step 4): the files it changed, the checks it ran and how they ended, and the files it
// changed that its brief never named. The main agent grading its own helper is not trusted, so the row shows these instead of
// a verdict. Pure: counted from the steps of the reply when the subagent's call ends.
import type { ToolFacts, ToolUse } from '../shared/model.ts';
import { edited, isCheck } from './nudge.ts';
import { root } from './stuck.ts';
import { trim } from './text.ts';
import { field } from './value.ts';

/** The brief the agent wrote for the subagent: Claude Code's `prompt`, a helper's `brief`. */
function briefOf(call: ToolUse): string {
  const prompt = field(call.input, 'prompt');
  const brief = field(call.input, 'brief');
  return typeof prompt === 'string' ? prompt : typeof brief === 'string' ? brief : '';
}

const forward = (path: string): string => path.toLowerCase().replaceAll('\\', '/');

/**
 * Whether the brief names a file, as a whole word in any case and either slash: its file name, or the end of its path
 * (`src/a.rs` names `C:\repo\src\a.rs`). `data.rs` and `a.rs.bak` do not name `a.rs`.
 */
export function names(brief: string, path: string): boolean {
  const whole = forward(path);
  const file = whole.slice(whole.lastIndexOf('/') + 1);
  return (
    forward(brief)
      .split(/[^\p{Alphabetic}\p{N}_\-/.]+/u)
      // A full stop after a name is not part of it; the dot that starts a dotfile is.
      .map((word) => word.replace(/^\/+|(?<!\/)\/+$/g, '').replace(/(?<!\.)\.+$/, ''))
      .some((word) => word !== '' && (word === file || (word.includes('/') && (whole === word || whole.endsWith(`/${word}`)))))
  );
}

/** The facts of a subagent's call from the reply's steps, or null for a step that does not start a subagent. */
export function of(tools: readonly ToolUse[], call: ToolUse): ToolFacts | null {
  if (call.parent !== undefined || !['Agent', 'Task', 'Helper'].includes(call.name)) return null;
  const changed: string[] = [];
  let checks = 0;
  let failed = 0;
  for (const tool of tools) {
    if (root(tools, tool) !== call.id || tool.declined) continue;
    // Only a change that ended well changed something: a failed one did not, and one still open never said.
    for (const path of tool.ok === true ? edited(tool) : []) if (!changed.includes(path)) changed.push(path);
    if (isCheck(tool) && tool.ok !== undefined) {
      checks++;
      if (!tool.ok) failed++;
    }
  }
  const brief = briefOf(call);
  const unnamed = trim(brief) === '' ? [] : changed.filter((path) => !names(brief, path));
  return { ...(changed.length ? { edited: changed } : {}), checks, failed, ...(unnamed.length ? { unnamed } : {}) };
}
