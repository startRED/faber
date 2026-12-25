// Which of the agent's edits make the visible local page reload: a file it wrote inside the conversation's own copy.
import type { Services } from '../../contract/ports.ts';
import { copyFolder } from '../../core/model.ts';
import type { ToolUse, WorkCopy } from '../../shared/model.ts';
import { hostWriteAllowed, planPaths } from '../../store/permissions.ts';
import { resolve } from 'node:path';

const EDITS: ReadonlySet<string> = new Set(['Write', 'Edit', 'MultiEdit', 'fileChange']);
const object = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export function editInCopy(copy: WorkCopy, tool: Pick<ToolUse, 'name' | 'input'>): boolean {
  if (!EDITS.has(tool.name)) return false;
  const [cwd = '', ...paths] = planPaths(copyFolder(copy), tool.name, tool.input);
  const inside = (path: string): boolean => path !== '.' && hostWriteAllowed(copy.path, resolve(cwd, path));
  // One of the CLIs says its changes as a map from the file to what happened to it.
  const mapped = tool.name === 'fileChange' && object(tool.input) ? Object.entries(tool.input).filter(([, change]) => object(change)) : [];
  return paths.some(inside) || mapped.some(([path]) => inside(path));
}

/** Tells the browser of each edit in a project's copy that went through. */
export const followEdits = (s: Services, edited: (conversation: string) => void): (() => void) =>
  s.news.on('toolEnded', ({ conversation, reply, call, ok }) => {
    const record = s.conversations.get(conversation);
    if (!ok || !record?.copy || record.area !== 'project' || record.temporary || record.stopped || record.archivedAt !== undefined) return;
    const tool = record.messages.find((m) => m.id === reply)?.tools?.find((t) => t.id === call);
    if (tool && !tool.declined && editInCopy(record.copy, tool)) edited(conversation);
  });
