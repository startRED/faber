// The two tools a lead agent draws with: `show_view`, which puts one view inside the reply and updates or removes it by id,
// and `view_guide`, how to draw well there. A call's input is stored with the reply like any tool call and the screen draws
// from it (docs/design/visual-answers.md); the engine only checks it and answers one line, or an error the model can fix.
import { readFileSync } from 'node:fs';
import type { Helper } from '../contract/driver.ts';
import { at } from './json.ts';
import { byteLength, charCount, trim } from '../lib/text.ts';
import { byteOrder } from '../shared/codec/codec.ts';

export const NAME = 'show_view';
export const GUIDE_NAME = 'view_guide';
/** The names both drivers give the calls, whatever the CLI calls them. */
export const TOOL = 'ShowView';
export const GUIDE_TOOL = 'ViewGuide';

export const GUIDE = readFileSync(new URL('./view_guide.md', import.meta.url), 'utf8');
/** Bytes of one view's fragment: a drawing, not a page. */
export const MAX_HTML = 64 * 1024;
const MAX_ID = 24;
const MAX_TITLE = 80;
/** Faber's own facts a view can show; the screen fills and refreshes them. */
export const SOURCES: readonly string[] = ['plan', 'team', 'changes', 'checks', 'before_after'];
const FIELDS = ['id', 'title', 'html', 'source', 'remove'];

const DESCRIPTION = 'Draws one view inside your reply, or updates one you drew before. Reach for it when a picture is understood faster than the words: three or more numbers to compare, a trend, numbers before and after; how parts connect or the order things happen in; looks to choose from; a screen before and after your change; something to adjust and watch. A short answer, a small fix, a plain list or a status needs none. One idea per view, drawn before the text that explains it: the reply then says what it means, without repeating its content. Give a short id and title. The same id again updates that view; when it is no longer true, update it or send remove: true. For this app\'s own facts send source (plan, team, changes, checks, before_after) and never type them yourself: Faber fills and refreshes them. Anything else: html, an HTML or SVG fragment, fluid in width (320 to 720 px), with no network, no background or outer margin and only these colors, right in light and dark: text var(--ink), quieter var(--ink-2), lines var(--line), data var(--series-1) to var(--series-5). Bars are plain HTML: label, bar, value at its end, starting at zero. Before a diagram, a before and after or anything interactive, call view_guide once. Do not mention these tools to the person.';

const GUIDE_DESCRIPTION = 'How to draw well with show_view inside Faber: theme variables, sizes, diagrams, charts, comparisons, interactive explainers and accessibility. Read it once before your first diagram, before and after, or interactive view.';

export const schema = () => ({
  type: 'object',
  properties: {
    id: { type: 'string', description: 'Short stable id: letters, digits, - or _.' },
    title: { type: 'string', description: "A few words naming the view, in the person's language. Required unless removing." },
    html: { type: 'string', description: 'An HTML or SVG fragment.' },
    source: { type: 'string', enum: SOURCES, description: "One of Faber's own facts, instead of html." },
    remove: { type: 'boolean', description: 'Take the view away.' },
  },
  required: ['id'],
  additionalProperties: false,
});

const guideSchema = () => ({ type: 'object', properties: {}, additionalProperties: false });

/** Claude Code defers MCP tools behind a search unless a tool says to stay loaded; a tool not seen is rarely reached for. */
export const mcpTools = () => {
  const meta = { 'anthropic/alwaysLoad': true };
  return [
    { name: NAME, description: DESCRIPTION, inputSchema: schema(), _meta: meta },
    { name: GUIDE_NAME, description: GUIDE_DESCRIPTION, inputSchema: guideSchema(), _meta: meta },
  ];
};

export const codexTools = () => [
  { type: 'function', name: NAME, description: DESCRIPTION, inputSchema: schema() },
  { type: 'function', name: GUIDE_NAME, description: GUIDE_DESCRIPTION, inputSchema: guideSchema() },
];

export const toolOf = (name: string): string | undefined => (name === NAME ? TOOL : name === GUIDE_NAME ? GUIDE_TOOL : undefined);

/** The person's own agent draws: a helper, a reviewer, a quick question and Faber's own requests do not. */
export const offered = (ownRequest: boolean, helper: Helper): boolean => !ownRequest && (helper === 'off' || helper === 'offers');

/** What one accepted call did. */
export type Call = { kind: 'draw'; id: string; source?: string } | { kind: 'remove'; id: string };

const unknown = (id: string, views: readonly string[]): string =>
  views.length === 0 ? `There is no view ${id}: none is shown.` : `There is no view ${id}. Shown now: ${views.join(', ')}.`;

/** Checks a call against the views shown now (`views`: id of each view still on screen). A string says what to fix. */
export function check(input: unknown, views: readonly string[]): Call | string {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return 'Send an object with id, title and one of html, source or remove.';
  const extra = Object.keys(input).find((key) => !FIELDS.includes(key));
  if (extra !== undefined) return `Unknown field ${extra}: use id, title, html, source or remove.`;
  const asked = at(input, 'id');
  const id = typeof asked === 'string' ? asked : '';
  if (!/^[A-Za-z0-9_-]+$/.test(id) || id.length > MAX_ID) return `id needs 1 to ${MAX_ID} letters, digits, - or _.`;
  const html = at(input, 'html') ?? undefined;
  const source = at(input, 'source') ?? undefined;
  const remove = at(input, 'remove') === true;
  if (Number(html !== undefined) + Number(source !== undefined) + Number(remove) !== 1) return 'Send exactly one of html, source or remove: true.';
  if (remove) return views.includes(id) ? { kind: 'remove', id } : unknown(id, views);
  const named = at(input, 'title');
  const title = typeof named === 'string' ? trim(named) : '';
  if (title === '' || charCount(title) > MAX_TITLE) return `title needs 1 to ${MAX_TITLE} characters.`;
  if (source !== undefined) {
    if (typeof source !== 'string' || !SOURCES.includes(source)) return `Unknown source: use one of ${SOURCES.join(', ')}.`;
    return { kind: 'draw', id, source };
  }
  const drawn = typeof html === 'string' ? html : '';
  if (trim(drawn) === '') return 'html is empty: send an HTML or SVG fragment.';
  const bytes = byteLength(drawn);
  if (bytes > MAX_HTML) return `html is ${bytes} bytes; the limit is ${MAX_HTML}. Draw less, or split it into two views.`;
  return { kind: 'draw', id };
}

/** The ids still on screen after the accepted calls of a conversation, oldest first. */
export function shown(calls: Iterable<unknown>): string[] {
  const held = new Map<string, boolean>();
  for (const input of calls) {
    const id = at(input, 'id');
    if (typeof id === 'string') held.set(id, at(input, 'remove') !== true);
  }
  return [...held].filter(([, on]) => on).map(([id]) => id).sort(byteOrder);
}
