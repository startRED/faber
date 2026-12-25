// What a subagent did, kept as pages on the disk while it works: its words, the steps it started and what each one answered.
// The record only counts the pages, so a long run never makes the conversation heavy, and what Faber had no time to count is
// found again beside the call at the next start.
import type { Services } from '../../contract/ports.ts';
import type { Read } from '../../contract/state.ts';
import type { Message, ToolUse } from '../../shared/model.ts';
import type { TranscriptEntry } from '../../shared/store.ts';
import { splitText, type TranscriptStore } from '../../store/transcript.ts';
import { messageLater } from '../conversations/later.ts';
import { changeTool, toolIn } from './reply.ts';

export interface ChildPages {
  /** One thing the subagent of `call` said or did. `tool`: the step it is about. A call without pages keeps nothing. */
  keep(conversation: string, call: string, kind: TranscriptEntry['kind'], text: string, tool?: string): void;
  /** Everything kept so far is on the disk, or known to be missing. */
  settled(): Promise<void>;
}

export interface WithChildPages {
  readonly keepChild: ChildPages['keep'];
}

const holding = (c: Read | undefined, call: string) => c?.messages.findLast((m) => toolIn(m, call));

export const childPages = (s: Services): ChildPages => {
  // contract-request: `Store.transcripts`.
  const pages = (): TranscriptStore => (s.store as unknown as { readonly archive: { readonly transcripts: TranscriptStore } }).archive.transcripts;
  /** The pages of one call are written in order, one at a time; those of another call never wait for them. */
  const last = new Map<string, Promise<void>>();

  const write = async (conversation: string, call: string, message: string, begun: ToolUse, step: ToolUse | undefined, entry: TranscriptEntry): Promise<void> => {
    const known = toolIn(holding(s.conversations.get(conversation), call), call)?.transcript;
    // Deleted meanwhile: nothing may come back to the disk.
    if (!known) return;
    let { pages: page, failed } = known;
    try {
      // The first page can reach the disk before the record holds the call: the call goes beside it. One a helper started is
      // placed by the page of that helper.
      if (page === 0 && begun.parent === undefined) await pages().appendCall(conversation, message, begun);
      if (entry.kind === 'tool') {
        if (!step) throw new Error('its step is gone');
        await pages().appendTool(conversation, call, page, step);
      }
      const pieces = entry.text === '' ? [''] : splitText(entry.text);
      for (const text of pieces) {
        await pages().appendPage(conversation, call, page, [{ ...entry, text }]);
        page += 1;
      }
    } catch (e) {
      if (!failed) s.log(`the work of a subagent is not kept whole: ${e instanceof Error ? e.message : 'unknown'}`);
      failed = true;
    }
    // Held in memory until here, so it is gone only when it was deleted: a page written meanwhile goes too.
    if (!s.conversations.get(conversation)) return pages().removeConversation(conversation);
    const count = (m: Message): void => changeTool(m, call, (tool) => ({ ...tool, transcript: { ...tool.transcript, pages: page, failed } }));
    // That the history is not whole is said at once.
    if (failed && !known.failed) s.conversations.message(conversation, message, count);
    else messageLater(s, conversation, message, count);
    s.turns.show(conversation, message);
  };

  return {
    keep(conversation, call, kind, text, tool) {
      const c = s.conversations.get(conversation);
      const m = holding(c, call);
      const begun = toolIn(m, call);
      if (!c || !m || !begun?.transcript) return;
      const at = (m.tools ?? []).filter((t) => t.parent === call).length;
      const step = tool === undefined ? undefined : toolIn(holding(c, tool), tool);
      const entry: TranscriptEntry = { at, kind, ...(tool === undefined ? {} : { tool }), text };
      const key = `${conversation} ${call}`;
      const release = s.conversations.hold(conversation);
      const work = (last.get(key) ?? Promise.resolve())
        .then(() => write(conversation, call, m.id, begun, step, entry))
        .catch((e: unknown) => s.log(`the work of a subagent was not counted: ${e instanceof Error ? e.message : 'unknown'}`))
        .finally(() => {
          release();
          if (last.get(key) === work) last.delete(key);
        });
      last.set(key, work);
    },
    async settled() {
      while (last.size > 0) await Promise.all(last.values());
    },
  };
};
