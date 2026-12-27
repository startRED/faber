import type { Message, ToolUse } from './api.ts';

// Which views a conversation shows, folded from its stored `show_view` calls: the same id again updates a view and
// `remove` takes it away.

export interface ViewState {
  /** The reply that draws it: the last one that called it. */
  messageId: string;
  /** The last call that drew it, whose input is shown. */
  draw: ToolUse;
  removed: boolean;
  title: string;
}

export interface ViewCallInput { id?: string; title?: string; html?: string; source?: string; remove?: boolean }
export const viewInput = (tool: ToolUse): ViewCallInput => (tool.input ?? {}) as ViewCallInput;

/** The calls that count: the agent's own, not refused by Faber. One still being answered draws already: the answer says how it
 * came out. */
const counts = (tool: ToolUse) => tool.name === 'ShowView' && tool.ok !== false && !tool.parent && !!viewInput(tool).id;

export function foldViews(messages: Message[]): Map<string, ViewState> {
  const views = new Map<string, ViewState>();
  for (const message of messages) {
    for (const tool of message.tools ?? []) {
      if (!counts(tool)) continue;
      const { id, title, remove } = viewInput(tool);
      const had = views.get(id!);
      if (remove) {
        if (had) views.set(id!, { ...had, removed: true });
      } else {
        views.set(id!, { messageId: message.id, draw: tool, removed: false, title: title ?? had?.title ?? '' });
      }
    }
  }
  return views;
}

/** The titles of the views a reply drew, one each, for a reply read without its frames (Copy). */
export function viewTitles(message: Message): string[] {
  const titles = new Map<string, string>();
  for (const tool of message.tools ?? []) {
    if (!counts(tool)) continue;
    const { id, title, remove } = viewInput(tool);
    if (remove) titles.delete(id!);
    else titles.set(id!, title ?? titles.get(id!) ?? '');
  }
  return [...titles.values()];
}

/** Old replies hold living-view programs as code blocks; no one asked to copy those. */
export const withoutOldViews = (text: string) =>
  text.replace(/^ {0,3}(`{3,}|~{3,})[ \t]*faber-view\b[^\n]*(\n[\s\S]*?)??(\n {0,3}\1[`~]*[ \t]*(?=\r?\n|$)|$(?![\s\S]))/gm, '');

/** A view's place in a reply is its first drawing call there; a later call in the same reply updates that place. */
export function viewPlace(message: Message, tool: ToolUse): boolean {
  if (!counts(tool) || viewInput(tool).remove) return false;
  const id = viewInput(tool).id;
  return message.tools!.find((each) => counts(each) && !viewInput(each).remove && viewInput(each).id === id)?.id === tool.id;
}

export const sameViews = (a: Map<string, ViewState>, b: Map<string, ViewState>) =>
  a.size === b.size && [...a].every(([id, view]) => {
    const other = b.get(id);
    return !!other && other.messageId === view.messageId && other.draw.id === view.draw.id && other.removed === view.removed;
  });
