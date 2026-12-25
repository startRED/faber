// Ephemeral command rows. They never enter a conversation's saved messages. `S` is the engine's handle of the CLI session
// that runs a command: it is only kept and given back.
import { randomUUID } from 'node:crypto';
import type { BackgroundCommand, BackgroundList, BackgroundState, Vendor } from '../shared/model.ts';

export const MAX_COMMANDS = 32;
export const MAX_LINES = 20;
export const MAX_BYTES = 8192;
const FINISHED_LIMIT = 32;
const LABEL_BYTES = 512;
const ID_BYTES = 256;

export type Capture = 'delta' | 'snapshot' | 'terminal';

export type Update =
  | { kind: 'start'; id: string; command: string; stoppable: boolean; turnEnded: boolean }
  | { kind: 'output'; id: string; text: string; capture: Capture; sourceTruncated: boolean }
  | { kind: 'end'; id: string; state: BackgroundState };

export interface CommandRecord {
  id: string;
  conversationId: string;
  vendor: Vendor;
  command: string | null;
  started: number;
  ended: number | null;
  state: BackgroundState | null;
  output: string;
  outputTruncated: boolean;
  terminalOutput: boolean;
}

interface Entry<S> {
  row: BackgroundCommand;
  native: string;
  sid: number;
  session: S;
  turnEnded: boolean;
  outputTruncated: boolean;
  terminalOutput: boolean;
  retainResult: boolean;
}

interface FinishedEntry {
  row: CommandRecord;
  native: string;
  sid: number;
}

/** A UTF-8 tail, bounded before allocating even when a delta is very large. A trailing newline belongs to its last line. */
export function tail(text: string): string {
  let at = text.length;
  for (let bytes = 0; at > 0; ) {
    const low = text.charCodeAt(at - 1);
    const pair = low >= 0xdc00 && low <= 0xdfff && at > 1 && (text.charCodeAt(at - 2) & 0xfc00) === 0xd800;
    const size = pair ? 4 : low < 0x80 ? 1 : low < 0x800 ? 2 : 3;
    if (bytes + size > MAX_BYTES) break;
    bytes += size;
    at -= pair ? 2 : 1;
  }
  const kept = text.slice(at);
  let from = kept.endsWith('\n') ? kept.length - 1 : kept.length;
  for (let seen = 0; seen < MAX_LINES; seen++) {
    from = from > 0 ? kept.lastIndexOf('\n', from - 1) : -1;
    if (from < 0) return kept;
  }
  return kept.slice(from + 1);
}

interface Captured {
  output: string;
  outputTruncated: boolean;
  terminalOutput: boolean;
}

/** Adds one capture to what is kept; true when the output itself changed. */
function appendOutput(kept: Captured, text: string, capture: Capture, sourceTruncated: boolean): boolean {
  if (capture === 'delta' && text === '' && !sourceTruncated) return false;
  const last = tail(text);
  const whole = last.length === text.length;
  let next = last;
  let truncated = sourceTruncated || !whole;
  if (capture === 'delta' && !sourceTruncated) {
    const joined = (whole ? kept.output : '') + last;
    next = tail(joined);
    truncated = kept.outputTruncated || !whole || next.length < joined.length;
  }
  kept.outputTruncated = truncated;
  kept.terminalOutput = capture === 'terminal';
  if (kept.output === next) return false;
  kept.output = next;
  return true;
}

const label = (command: string): string | null => (Buffer.byteLength(command) <= LABEL_BYTES ? command : null);

export class Commands<S> {
  private revision = 0;
  private entries: Entry<S>[] = [];
  private finished: FinishedEntry[] = [];
  private version = 0;
  private readonly newId: () => string;

  constructor(newId: () => string = randomUUID) {
    this.newId = newId;
  }

  finishedVersion(): number {
    return this.version;
  }

  /** Terminal metadata and bounded capture, kept only in memory. The caller authorizes and masks before display. */
  recent(conv: string, id: string | null, limit: number): CommandRecord[] {
    return this.finished
      .filter((e) => e.row.conversationId === conv && (id === null || e.row.id === id))
      .reverse()
      .slice(0, limit)
      .map((e) => ({ ...e.row }));
  }

  /** Active metadata only. Partial capture is not copied into project reads. */
  running(conv: string, id: string | null, limit: number): CommandRecord[] {
    return this.entries
      .filter((e) => e.retainResult && e.row.conversationId === conv && e.row.state === 'running' && (id === null || e.row.id === id))
      .reverse()
      .slice(0, limit)
      .map((e) => ({
        id: e.row.id,
        conversationId: e.row.conversationId,
        vendor: e.row.vendor,
        command: label(e.row.command),
        started: e.row.started,
        ended: null,
        state: 'running',
        output: '',
        outputTruncated: false,
        terminalOutput: false,
      }));
  }

  private remember(entry: Entry<S>, ended: number, state: BackgroundState | null): void {
    const row = entry.row;
    if (!entry.retainResult || Buffer.byteLength(entry.native) > ID_BYTES || Buffer.byteLength(row.conversationId) > ID_BYTES) return;
    const old = this.finished.find((e) => e.row.id === row.id);
    if (old) {
      old.row.state = state;
      return;
    }
    if (this.finished.length === FINISHED_LIMIT) this.finished.shift();
    this.finished.push({
      row: {
        id: row.id,
        conversationId: row.conversationId,
        vendor: row.vendor,
        command: label(row.command),
        started: row.started,
        ended,
        state,
        output: row.output,
        outputTruncated: entry.outputTruncated,
        terminalOutput: entry.terminalOutput,
      },
      native: entry.native,
      sid: entry.sid,
    });
  }

  /** A late event can update its exact result. Session IDs are unique within the engine. */
  lateUpdate(conv: string | null, sid: number, update: Update): void {
    if (update.kind === 'start') return;
    const entry = this.finished.findLast(
      (e) => e.sid === sid && (conv === null || e.row.conversationId === conv) && e.native === update.id,
    );
    if (!entry) return;
    if (update.kind === 'output') appendOutput(entry.row, update.text, update.capture, update.sourceTruncated);
    else if (entry.row.state === null && update.state !== 'running') entry.row.state = update.state;
  }

  forgetFinished(conv: string): void {
    this.version++;
    this.finished = this.finished.filter((e) => e.row.conversationId !== conv);
    for (const entry of this.entries) if (entry.row.conversationId === conv) entry.retainResult = false;
  }

  list(): BackgroundList {
    return { revision: this.revision, items: this.entries.map((e) => ({ ...e.row })) };
  }

  runningIn(conv: string): boolean {
    return this.entries.some((e) => e.row.conversationId === conv && e.row.state === 'running');
  }

  /** The conversation's commands that still run, oldest first. */
  runningRows(conv: string): BackgroundCommand[] {
    return this.entries.filter((e) => e.row.conversationId === conv && e.row.state === 'running').map((e) => e.row);
  }

  /** Whether a running row of this conversation is the CLI task `id` (`task:<id>` writers name tasks by native id). */
  hasNative(conv: string, id: string): boolean {
    return this.entries.some((e) => e.row.conversationId === conv && e.row.state === 'running' && e.native === id);
  }

  runningFor(sid: number): boolean {
    return this.entries.some((e) => e.sid === sid && e.row.state === 'running');
  }

  update(conv: string, sid: number, vendor: Vendor, session: S, update: Update, now: number): boolean {
    const at = this.entries.findIndex((e) => e.row.conversationId === conv && e.sid === sid && e.native === update.id);
    const entry = this.entries[at];
    if (update.kind === 'start') {
      if (entry) {
        entry.turnEnded ||= update.turnEnded;
        if (entry.row.stoppable === update.stoppable) return false;
        entry.row.stoppable = update.stoppable;
      } else {
        if (this.entries.filter((e) => e.row.conversationId === conv).length >= MAX_COMMANDS) {
          const oldest = this.entries.findIndex((e) => e.row.conversationId === conv && e.row.state !== 'running');
          if (oldest < 0) return false;
          this.entries.splice(oldest, 1);
        }
        this.entries.push({
          row: {
            id: this.newId(),
            conversationId: conv,
            vendor,
            command: update.command,
            started: now,
            output: '',
            state: 'running',
            stoppable: update.stoppable,
          },
          native: update.id,
          sid,
          session,
          turnEnded: update.turnEnded,
          outputTruncated: false,
          terminalOutput: false,
          retainResult: true,
        });
      }
    } else if (!entry) {
      this.lateUpdate(conv, sid, update);
      return false;
    } else if (update.kind === 'output') {
      const kept = { output: entry.row.output, outputTruncated: entry.outputTruncated, terminalOutput: entry.terminalOutput };
      const changed = appendOutput(kept, update.text, update.capture, update.sourceTruncated);
      entry.row.output = kept.output;
      entry.outputTruncated = kept.outputTruncated;
      entry.terminalOutput = kept.terminalOutput;
      if (entry.row.state !== 'running') {
        const done = this.finished.find((e) => e.row.id === entry.row.id);
        if (done) Object.assign(done.row, kept);
      }
      if (!changed) return false;
    } else {
      if (entry.row.state === update.state || update.state === 'running') return false;
      entry.row.state = update.state;
      this.remember(entry, now, update.state);
      if (entry.turnEnded) this.entries.splice(at, 1);
    }
    this.revision++;
    return true;
  }

  session(conv: string, sid: number): [Vendor, S] | null {
    const e = this.entries.find((x) => x.row.conversationId === conv && x.sid === sid);
    return e ? [e.row.vendor, e.session] : null;
  }

  owner(sid: number): [string, Vendor, S] | null {
    const e = this.entries.find((x) => x.sid === sid);
    return e ? [e.row.conversationId, e.row.vendor, e.session] : null;
  }

  stop(id: string): [S, string] | null {
    const e = this.entries.find((x) => x.row.id === id && x.row.state === 'running' && x.row.stoppable);
    return e ? [e.session, e.native] : null;
  }

  endTurn(conv: string, sid: number): boolean {
    const before = this.entries.length;
    this.entries = this.entries.filter((e) => {
      if (e.row.conversationId !== conv || e.sid !== sid) return true;
      e.turnEnded = true;
      return e.row.state === 'running';
    });
    const changed = before !== this.entries.length;
    if (changed) this.revision++;
    return changed;
  }

  exited(conv: string, sid: number, now: number): boolean {
    const before = this.entries.length;
    this.entries = this.entries.filter((e) => {
      if (e.row.conversationId !== conv || e.sid !== sid) return true;
      if (e.row.state === 'running') this.remember(e, now, null);
      return false;
    });
    const changed = before !== this.entries.length;
    if (changed) this.revision++;
    return changed;
  }
}
