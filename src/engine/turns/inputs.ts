// What a step was started with, when it is long (a whole file, a big command): it goes to pages on the disk and the record keeps
// a preview, so neither the memory nor the file of a conversation grows with every file an agent writes. `tool_detail` reads the
// whole again.
import { setImmediate as breath } from 'node:timers/promises';
import type { Services } from '../../contract/ports.ts';
import type { Read } from '../../contract/state.ts';
import type { Message, ToolUse } from '../../shared/model.ts';
import type { TranscriptStore } from '../../store/transcript.ts';
import { messageLater } from '../conversations/later.ts';
import { changeTool, toolIn } from './reply.ts';

/** Below this many characters no input passes the 4,096 bytes a record keeps whole: most steps are not looked at further. */
const SHORT = 4_096 / 3;
const mayBeLong = ({ detail, input }: ToolUse): boolean => detail === undefined && (JSON.stringify(input) ?? '').length > SHORT;
/** Steps looked at between two breaths of the loop. */
const AT_ONCE = 25;

export interface LongInputs {
  /** A step that just began. */
  keep(conversation: string, message: string, call: string): void;
  /** Those a conversation kept whole before Faber did this. Looked at once each time it is read from the disk. */
  shrink(conversation: string): void;
  /** What was begun is on the disk. */
  settled(): Promise<void>;
}

export const longInputs = (s: Services): LongInputs => {
  // contract-request: `Store.transcripts`.
  const pages = (): TranscriptStore => (s.store as unknown as { readonly archive: { readonly transcripts: TranscriptStore } }).archive.transcripts;
  const under = new Set<Promise<void>>();
  const looked = new WeakSet<Read>();
  let closing = false;

  const page = async (conversation: string, message: string, { id, name, input }: ToolUse): Promise<void> => {
    const kept = await pages().keepInput(conversation, id, name, input);
    // Held in memory until here, so it is gone only when it was deleted: a page written meanwhile goes too.
    if (!s.conversations.get(conversation)) return kept && pages().removeConversation(conversation);
    if (!kept) return;
    // Another call of the same name may have taken its place while the disk answered.
    const now = toolIn(s.conversations.get(conversation)?.messages.find((m) => m.id === message), id);
    if (!now || now.input !== input || now.detail) return;
    const shorten = (m: Message): void => changeTool(m, id, (tool) => ({ ...tool, input: kept.input as ToolUse['input'], detail: kept.detail }));
    if (now.parent === undefined) s.conversations.message(conversation, message, shorten);
    else messageLater(s, conversation, message, shorten);
    if (s.turns.current(conversation)?.reply === message) s.turns.show(conversation, message);
  };
  const during = (conversation: string, work: () => Promise<void>): void => {
    const release = s.conversations.hold(conversation);
    const done = work()
      .catch((e: unknown) => s.log(`a long input stays in the record: ${e instanceof Error ? e.message : 'unknown'}`))
      .finally(() => {
        release();
        under.delete(done);
      });
    under.add(done);
  };
  return {
    keep(conversation, message, call) {
      const tool = toolIn(s.conversations.get(conversation)?.messages.findLast((m) => m.id === message), call);
      if (tool && mayBeLong(tool)) during(conversation, () => page(conversation, message, tool));
    },
    shrink(conversation) {
      const c = s.conversations.get(conversation);
      if (!c || looked.has(c)) return;
      looked.add(c);
      const old = c.messages.flatMap((m) => (m.tools ?? []).filter((tool) => !tool.detail).map((tool) => ({ message: m.id, tool })));
      if (old.length === 0) return;
      during(conversation, async () => {
        for (const [n, { message, tool }] of old.entries()) {
          if (n % AT_ONCE === 0) await breath();
          const c = s.conversations.get(conversation);
          if (closing || !c) return;
          if (!mayBeLong(tool)) continue;
          // Taken fresh: the preview of a step before it made a copy of the message, with every step in it.
          const now = toolIn(c.messages.find((m) => m.id === message), tool.id);
          if (now && !now.detail) await page(conversation, message, now);
        }
      });
    },
    async settled() {
      closing = true;
      await Promise.all(under);
    },
  };
};
