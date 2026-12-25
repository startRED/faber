// What a subagent did, as facts (R161 step 4): the files it changed, the checks it ran and how they ended, and the files it
// changed that its brief never named. The main agent grading its own helper is not trusted, so the row shows these instead of
// a verdict. Counted from the steps of the reply when the subagent's call ends.
import { asText, field } from '../lib/json.ts';
import { isAlphanumeric, isBlank } from '../lib/text.ts';
import type { ToolFacts, ToolUse } from '../shared/model.ts';
import { edited, isCheck } from './nudge.ts';
import { root } from './stuck.ts';

const slashes = (text: string): string => text.toLowerCase().replaceAll('\\', '/');

/** Whether a brief names a file, by its path, the end of its path or its name, as a whole word. */
export function names(brief: string, of: string): boolean {
  const path = slashes(of);
  const file = path.slice(path.lastIndexOf('/') + 1);
  const words: string[] = [];
  let word = '';
  for (const c of `${slashes(brief)}\n`) {
    if (isAlphanumeric(c) || '_-/.'.includes(c)) word += c;
    else {
      // A full stop after a name is not part of it; the dot that starts a dotfile is.
      words.push(word.replace(/^\/+/, '').replace(/(?<!\/)\/+$/, '').replace(/(?<!\.)\.+$/, ''));
      word = '';
    }
  }
  return words.some((w) => w !== '' && (w === file || (w.includes('/') && (path === w || path.endsWith(`/${w}`)))));
}

/** Null for a call that started no subagent. */
export function factsOf(tools: readonly ToolUse[], call: ToolUse): ToolFacts | null {
  if (call.parent !== undefined || !['Agent', 'Task', 'Helper'].includes(call.name)) return null;
  const files: string[] = [];
  let checks = 0;
  let failed = 0;
  for (const tool of tools) {
    if (tool.declined || root(tools, tool) !== call.id) continue;
    // Only a change that ended well changed something: a failed one did not, and one still open never said.
    if (tool.ok === true) files.push(...edited(tool).filter((path) => !files.includes(path)));
    if (isCheck(tool) && tool.ok !== undefined) {
      checks += 1;
      if (!tool.ok) failed += 1;
    }
  }
  const brief = asText(field(call.input, 'prompt')) ?? asText(field(call.input, 'brief')) ?? '';
  const unnamed = isBlank(brief) ? [] : files.filter((path) => !names(brief, path));
  return { ...(files.length ? { edited: files } : {}), checks, failed, ...(unnamed.length ? { unnamed } : {}) };
}
