// What modules tell each other without knowing who listens. Said through the one `Bus<EngineNews>` of `Services`, at once and
// in order. News says that something happened; when the order of the reactions matters, or an answer is needed, the module
// calls a port instead (the end of a turn is `turns`' own list of calls, never news).
import type { EndKind, RunningItem, Settings, Vendor } from '../shared/model.ts';
import type { TurnRef } from './state.ts';

export interface EngineNews {
  /** The conversation left memory or was removed: every module drops what it holds for it. */
  gone: { conversation: string; removed: boolean };
  titled: { conversation: string };
  /** A row of the list changed (title, pin, archive, a new one). The screen's `list` event follows, coalesced. */
  listed: { conversation?: string };
  /** The project changed or went (`removed`), or its folder's state was read again. No id: any of them. */
  projects: { project?: string; removed?: boolean };
  settings: {
    before: Settings;
    after: Settings;
    /** The names the person picked in that save, whether or not their value moved. Without it, any of them may have been. */
    picked?: readonly string[];
  };
  /** A CLI was installed, updated, removed, or its account changed. */
  clis: { vendors: readonly Vendor[] };

  sessionStarted: { conversation: string; sid: number; vendor: Vendor };
  /** The session is over for the conversation. Its process may still be ending: `writersGone` follows. */
  sessionEnded: { conversation: string; sid: number; vendor: Vendor };
  /** Every process of that session is known to have stopped. */
  writersGone: { conversation: string; sid: number };

  answerKept: { reason: string };
  turnStarted: TurnRef & { vendor: Vendor };
  /** Every step after the turn was decided and nothing went on by itself. `end` is null when a new turn already waits. */
  turnEnded: TurnRef & { ok: boolean; stopped: boolean; end: EndKind | null };
  /** A tool's result is in the reply. */
  toolEnded: { conversation: string; reply: string; call: string; ok: boolean; output: string };

  /**
   * Work of a conversation began or ended: a turn, checks, a helper, a background command, an app's call, a compaction.
   * `turns` reads the running list again, `sessions` its idle clocks, `changes` its rewind points.
   */
  work: { conversation: string };
  queueChanged: { conversation: string };
  /** The running list differs from the last one. `moved`: the conversations that entered, left or changed. */
  running: { items: readonly RunningItem[]; moved: readonly string[] };

  /** A limit window was read, ran out or has room again. `spent`: paid credit went away since the CLI last said how much is left. */
  quota: { vendor: Vendor; spent?: boolean };
  /** An install or an update of Faber holds new work, or let it go. */
  held: { on: boolean };
  /** The files of the conversation's project folder may have changed. */
  files: { conversation: string };
  /** The person took a tool server back: off, removed or changed. No project: everywhere. */
  serverGone: { name: string; project?: string };
  /** The window came to the front: what the person may have changed outside Faber is looked at again. */
  focused: Record<string, never>;
}
