// Requests the CLI denied because nobody could answer them. Full access starts Claude Code with `--permission-prompts none`,
// so a request that would have prompted is denied at once and comes back in the turn's result. It is kept on the reply as
// safe metadata only, shows in the running list as "needs you" until the next message, and is never allowed on its own.
import { Fail } from '../shared/failure.ts';
import { asText, field } from '../lib/json.ts';
import { byteLength, takeChars } from '../lib/text.ts';
import type { HandlersOf } from '../contract/handlers.ts';
import type { Approvals, Services } from '../contract/ports.ts';
import type { Parked } from '../shared/model.ts';
import { touchesCredentials } from '../store/permissions.ts';
import { classify, type Does, isCommand } from './parked/reading.ts';
import { environment } from './approvals/boundary.ts';

export { publication, reach } from './parked/reading.ts';

/** At most this many requests are kept per turn; the rest are only counted. */
export const MAX_PARKED = 20;
/** And at most this many bytes of metadata in all, so a turn that is denied a hundred things stays a few KB. */
export const MAX_PARKED_BYTES = 4096;
const MAX_LABEL = 160;
const MAX_TOOL = 64;

const FILE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Read', 'fileChange']);

/**
 * What may be kept of a denied request: its kind, a short label and, for a command, what it would have done; never the
 * request itself. A command line, a body or a URL query can carry a token, so none of them is stored. A file is named by its
 * path and a page by its host (no scheme, user, port, path or query); everything else has no label.
 */
export const describe = (tool: string, input: unknown): { readonly kind: Parked['kind']; readonly label: string; readonly does: Does | null } => {
  const text = (...keys: string[]): string => keys.map((key) => asText(field(input, key))).find((found) => found !== null) ?? '';
  if (isCommand(tool)) return { kind: 'command', label: '', does: classify(tool, input) };
  if (FILE_TOOLS.has(tool)) return { kind: 'file', label: takeChars(text('file_path', 'path', 'notebook_path'), MAX_LABEL), does: null };
  if (tool !== 'WebFetch') return { kind: 'other', label: '', does: null };
  const url = text('url');
  const scheme = url.indexOf('://');
  const authority = (scheme < 0 ? url : url.slice(scheme + 3)).split(/[/?#]/, 1)[0] ?? '';
  const host = authority.slice(authority.lastIndexOf('@') + 1).split(':', 1)[0] ?? '';
  return { kind: 'page', label: takeChars(host, MAX_LABEL), does: null };
};

const sizeOf = (p: Parked): number => [p.toolUseId, p.tool, p.kind, p.label, p.does ?? ''].reduce((sum, text) => sum + byteLength(text), 0);

export const parking = (s: Services): { readonly park: Approvals['parked']; readonly seen: NonNullable<HandlersOf<'approvals'>['parked_seen']> } => ({
  /** A request on a credential folder was refused for good: it is no question for the person, so it is dropped, not parked. */
  async park(turn, { toolUseId, tool, input }) {
    const { conversation, reply } = turn;
    if (!s.turns.stands(turn)) return;
    // The turn may end meanwhile: what it held back is noted on its reply all the same.
    if (await touchesCredentials(input, s.sessions.live(conversation)?.folder ?? null, environment).catch(() => true)) return;
    const { kind, label, does } = describe(tool, input);
    const item: Parked = { toolUseId, tool: takeChars(tool, MAX_TOOL), kind, label, ...(does === null ? {} : { does }), at: s.clock.now() };
    const known = s.conversations.get(conversation)?.messages.findLast((m) => m.id === reply)?.parked ?? [];
    if (known.some((p) => p.toolUseId === toolUseId)) return;
    s.conversations.message(conversation, reply, (m) => {
      // A new one needs the person again, even after they said they read the earlier ones.
      delete m.parkedSeen;
      const list = m.parked ?? [];
      if (list.length >= MAX_PARKED || list.reduce((sum, p) => sum + sizeOf(p), sizeOf(item)) > MAX_PARKED_BYTES) m.parkedMore = (m.parkedMore ?? 0) + 1;
      else m.parked = [...list, item];
    });
    // The conversation needs the person now, not only once the turn ends.
    s.turns.show(conversation, reply, true);
  },
  /** They stay on the reply as a record, and leave the "needs you" list until another request is held back. */
  async seen({ id, turnId }) {
    const c = await s.conversations.open(id).catch(() => undefined);
    const m = c?.messages.findLast((message) => message.id === turnId);
    if (!m || (!m.parked?.length && !m.parkedMore)) throw new Fail('error.permission.stale');
    s.conversations.message(id, turnId, (message) => void (message.parkedSeen = true));
    s.turns.show(id, turnId, true);
  },
});
