// The pages, drawings and diagrams a turn writes as files are kept with its reply, where the person sees them as answers. They
// are read through the folder as it was when the turn began, so nothing put into its place later is ever read.
import type { Services } from '../../contract/ports.ts';
import { edited } from '../../core/nudge.ts';
import type { ProtectedRoot } from '../../native/types.ts';
import { capture, pin } from '../../projects/visual.ts';
import type { VisualFile } from '../../shared/model.ts';
import { toolIn } from './reply.ts';

interface Folder {
  readonly root: Promise<ProtectedRoot | undefined>;
  /** Its steps are read one after the other: the limits count what the one before kept. */
  last: Promise<void>;
}
export interface WrittenFiles {
  /** A turn begins in this folder. */
  hold(conversation: string, folder: string): void;
  /** A step of the turn ended well. */
  wrote(conversation: string, call: string): void;
  /** The turn is over: what it wrote is still read, and then the folder is let go. */
  letGo(conversation: string): void;
  settled(): Promise<void>;
}

export const writtenFiles = (s: Services): WrittenFiles => {
  const held = new Map<string, Folder>();
  const closing = new Set<Promise<void>>();

  const read = async (conversation: string, root: ProtectedRoot, call: string): Promise<void> => {
    const messages = s.conversations.get(conversation)?.messages ?? [];
    const owner = messages.findLast((m) => toolIn(m, call));
    if (!owner) return;
    // The record changes only through its own door: the files are gathered on a copy of the message.
    const { visualFiles, ...rest } = owner;
    const gathered: typeof owner & { visualFiles?: VisualFile[] } = visualFiles ? { ...rest, visualFiles: [...visualFiles] } : rest;
    if (!(await capture(messages.map((m) => (m === owner ? gathered : m)), root, call))) return;
    const files = gathered.visualFiles ?? [];
    if (s.conversations.message(conversation, owner.id, (m) => void (m.visualFiles = files))) s.turns.show(conversation, owner.id);
  };
  const letGo = (conversation: string): void => {
    const folder = held.get(conversation);
    if (!folder) return;
    held.delete(conversation);
    const done = folder.last.then(async () => (await folder.root)?.close()).finally(() => closing.delete(done));
    closing.add(done);
  };
  return {
    hold(conversation, folder) {
      letGo(conversation);
      held.set(conversation, { root: pin(folder), last: Promise.resolve() });
    },
    wrote(conversation, call) {
      const folder = held.get(conversation);
      const tool = toolIn(s.conversations.get(conversation)?.messages.findLast((m) => toolIn(m, call)), call);
      if (!folder || !tool || edited(tool).length === 0) return;
      const release = s.conversations.hold(conversation);
      folder.last = folder.last
        .then(async () => {
          const root = await folder.root;
          if (root) await read(conversation, root, call);
        })
        .catch((e: unknown) => s.log(`a file a turn wrote is not shown as an answer: ${e instanceof Error ? e.message : 'unknown'}`))
        .finally(release);
    },
    letGo,
    async settled() {
      for (const conversation of [...held.keys()]) letGo(conversation);
      await Promise.all(closing);
    },
  };
};
