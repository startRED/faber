// The person's own terminals: one pseudo-terminal per project conversation, which dies with it and with Faber. Only the screen
// sends the commands that reach it: the AI cannot start, type into or read one, and what it prints never enters a model's
// context. The shell is started directly, never through a command line built from input.
import { stat } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { splitPath } from '../store/permissions/guarded.ts';
import { shownSettings } from '../core/model.ts';
import { CLAUDE_SESSION_VARS } from '../core/signals.ts';
import { openTerminalWindow, terminateHidden, type TerminalCommand } from '../host/terminal.ts';
import { pathWithin } from '../projects/project/git.ts';
import type { LeafFactory, Services } from '../contract/ports.ts';
import { Fail } from '../shared/failure.ts';
import type { TerminalOpened } from '../shared/engine.ts';

/** What a terminal keeps to repaint itself when the person comes back to the tab. */
export const REPLAY_BYTES = 256 * 1024;
/** The most one write may carry. */
export const WRITE_MAX = 64 * 1024;
/** The most one event carries; a burst larger than this goes out in several. */
export const EVENT_MAX = 256 * 1024;
/** Output reaches the screen at most once per frame. */
const FRAME = 16;
/** Past this much waiting for the screen, the shell itself is made to wait. */
const HELD_MAX = 512 * 1024;
/** How long closing waits for the whole tree to be gone. */
const CLOSE_WAIT = 2000;

export const clampSize = (cols: number, rows: number): [number, number] => [Math.min(500, Math.max(2, cols)), Math.min(200, Math.max(1, rows))];

export interface Shell {
  readonly program: string;
  readonly args: readonly string[];
  readonly name: string;
}

/** A shell chosen by the setting, as the program to start and its arguments. Never one found inside the project. */
export async function resolveShell(choice: string, windows: boolean, macos: boolean, env: (name: string) => string | undefined, isFile: (path: string) => Promise<boolean>, cwd: string): Promise<Shell | undefined> {
  const outside = (path: string): boolean => isAbsolute(path) && !pathWithin(path, cwd);
  const onPath = async (name: string): Promise<string | undefined> => {
    for (const dir of splitPath(env('PATH') ?? '', windows)) {
      const path = join(dir, name);
      if (dir !== '' && outside(path) && (await isFile(path))) return path;
    }
    return undefined;
  };
  if (windows) {
    const system = join(env('SystemRoot') ?? env('windir') ?? 'C:\\Windows', 'System32');
    const powershell: Shell = { program: join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe'), args: ['-NoLogo'], name: 'Windows PowerShell' };
    const seven = async (): Promise<Shell | undefined> => {
      const program = await onPath('pwsh.exe');
      return program === undefined ? undefined : { program, args: ['-NoLogo'], name: 'PowerShell 7' };
    };
    const pick = choice === 'cmd' ? { program: join(system, 'cmd.exe'), args: [], name: 'cmd' } : choice === 'powershell' ? powershell : choice === 'pwsh' ? await seven() : ((await seven()) ?? powershell);
    return pick && (await isFile(pick.program)) ? pick : undefined;
  }
  const named = async (name: string): Promise<string | undefined> => {
    for (const dir of ['/bin', '/usr/bin', '/usr/local/bin', '/opt/homebrew/bin']) {
      if (await isFile(join(dir, name))) return join(dir, name);
    }
    return undefined;
  };
  let program = ['bash', 'zsh', 'fish', 'sh'].includes(choice) ? await named(choice) : undefined;
  if (!['bash', 'zsh', 'fish', 'sh'].includes(choice)) {
    const own = env('SHELL');
    program = own !== undefined && isAbsolute(own) && (await isFile(own)) ? own : await named('sh');
  }
  if (program === undefined) return undefined;
  // macOS opens a login shell, as its own Terminal does, so the person's PATH is the one they know.
  return { program, args: macos ? ['-l'] : [], name: program.split('/').at(-1) || 'shell' };
}

/** What the shell must not inherit: a Claude Code session's marks and Faber's own switches. */
export const shellEnv = (names: readonly string[]): Record<string, string | null> => {
  const env: Record<string, string | null> = {};
  for (const name of names) {
    if (name.startsWith('FABER_') || CLAUDE_SESSION_VARS.some((own) => own.toLowerCase() === name.toLowerCase())) env[name] = null;
  }
  env['TERM'] = 'xterm-256color';
  env['COLORTERM'] = 'truecolor';
  return env;
};

// ---- the replay ----

const ESC = 0x1b;
const between = (byte: number | undefined, from: number, to: number): boolean => byte !== undefined && byte >= from && byte <= to;
const csiIsQuery = (params: Uint8Array, inter: Uint8Array, final: number): boolean => {
  const first = params[0];
  switch (String.fromCharCode(final)) {
    case 'n':
    case 'c':
      return true;
    case 't':
      return ['18', '19', '20', '21', '22', '23'].includes(Buffer.from(params).toString('latin1').split(';')[0]!);
    case 'q':
      return first === 0x3e;
    case 'p':
      return inter.includes(0x24);
    case 'u':
      return first === 0x3f;
    default:
      return false;
  }
};
const oscIsDropped = (body: Uint8Array): boolean => {
  const text = Buffer.from(body).toString('latin1');
  return /^\d*/.exec(text)![0] === '52' || text.includes(';?');
};

/**
 * Removes from stored output what would make an emulator reply into the shell or write to the clipboard when painted again:
 * reports and queries, colour queries, clipboard sequences and device control strings. Colours, cursor moves, titles that are
 * set and links stay.
 */
export function stripQueries(input: Uint8Array): Uint8Array {
  const out: number[] = [];
  const keep = (from: number, to: number): void => {
    for (let at = from; at < to; at += 1) out.push(input[at]!);
  };
  let i = 0;
  while (i < input.length) {
    // U+0080 to U+009F are the one-character forms of ESC [, ESC ] and ESC P that the emulator also reads: none is stored.
    if (input[i] === 0xc2 && between(input[i + 1], 0x80, 0x9f)) {
      i += 2;
      continue;
    }
    if (input[i] !== ESC) {
      out.push(input[i]!);
      i += 1;
      continue;
    }
    const kind = input[i + 1];
    if (kind === undefined) break;
    const letter = String.fromCharCode(kind);
    if (letter === '[') {
      let j = i + 2;
      while (between(input[j], 0x30, 0x3f)) j += 1;
      const paramsEnd = j;
      while (between(input[j], 0x20, 0x2f)) j += 1;
      const final = input[j];
      if (final === undefined) break;
      if (!between(final, 0x40, 0x7e)) {
        // Not a sequence: keep the bytes as they came.
        keep(i, j);
        i = j;
        continue;
      }
      if (!csiIsQuery(input.subarray(i + 2, paramsEnd), input.subarray(paramsEnd, j), final)) keep(i, j + 1);
      i = j + 1;
    } else if (']PX^_'.includes(letter)) {
      // A string ends at BEL or ESC \; one never closed ends the stored text.
      let j = i + 2;
      while (j < input.length && input[j] !== 0x07 && !(input[j] === ESC && input[j + 1] === 0x5c)) j += 1;
      if (j >= input.length) break;
      const next = input[j] === 0x07 ? j + 1 : j + 2;
      if (letter === ']' && !oscIsDropped(input.subarray(i + 2, j))) keep(i, next);
      i = next;
    } else if (letter === 'Z') {
      i += 2;
    } else {
      keep(i, i + 2);
      i += 2;
    }
  }
  return Uint8Array.from(out);
}

/** The last `REPLAY_BYTES` of what a terminal printed. */
export class Ring {
  #pieces: Uint8Array[] = [];
  #length = 0;
  #cut = false;

  push(bytes: Uint8Array): void {
    this.#pieces.push(Uint8Array.from(bytes));
    this.#length += bytes.length;
    while (this.#length > REPLAY_BYTES) {
      const first = this.#pieces[0]!;
      const over = Math.min(first.length, this.#length - REPLAY_BYTES);
      if (over === first.length) this.#pieces.shift();
      else this.#pieces[0] = first.subarray(over);
      this.#length -= over;
      this.#cut = true;
    }
  }
  get length(): number {
    return this.#length;
  }
  /** What to paint again: from the first whole line when the start was cut, without the sequences that answer or copy. */
  replay(): string {
    const all = Buffer.concat(this.#pieces);
    const start = this.#cut ? all.indexOf(0x0a) + 1 : 0;
    return Buffer.from(stripQueries(all.subarray(start))).toString('utf8');
  }
}

/** A text of at most `EVENT_MAX` bytes a piece, never cut inside a character. */
export const eventPieces = (text: string): string[] => {
  const bytes = Buffer.from(text);
  const out: string[] = [];
  for (let at = 0; at < bytes.length; ) {
    let end = Math.min(bytes.length, at + EVENT_MAX);
    while (end < bytes.length && (bytes[end]! & 0xc0) === 0x80) end -= 1;
    out.push(bytes.toString('utf8', at, end));
    at = end;
  }
  return out;
};

// ---- the registry ----

/** One open pseudo-terminal, however it was made. */
export interface Pty {
  write(data: string): void;
  resize(cols: number, rows: number): void;
  /** Asks for the whole process tree to end. */
  end(): void;
  /** Ends it and answers whether the whole tree is gone within `withinMs`. */
  finish(withinMs: number): Promise<boolean>;
  /** A program runs inside the shell. Throws when the system does not say. */
  busy(): boolean;
}
export interface Sink {
  data(bytes: Uint8Array): void;
  exit(code: number | null): void;
  /** Whether the screen has fallen behind: the source should wait until `drained` runs. */
  readonly held: boolean;
  drained?: () => void;
}
export interface PtySpec {
  readonly program: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly cols: number;
  readonly rows: number;
}
export type Backend = (spec: PtySpec, sink: Sink) => Promise<Pty>;

export const nativeBackend = (s: Services): Backend => async (spec, sink) => {
  const pty = await s.native.openPty({ file: spec.program, args: spec.args, cwd: spec.cwd, env: shellEnv(Object.keys(process.env)), cols: spec.cols, rows: spec.rows });
  pty.input.on('error', () => {});
  pty.output.on('error', () => {});
  pty.output.on('data', (chunk: Buffer) => {
    sink.data(chunk);
    if (!sink.held) return;
    pty.output.pause();
    sink.drained = () => void pty.output.resume();
  });
  let finishing: Promise<boolean> | undefined;
  void pty.exited.then(async (code) => {
    sink.exit(code);
    // The last tree query still needs the job handle after the shell exits.
    if (finishing) await finishing;
    pty.close();
  }, () => sink.exit(null));
  return {
    write: (data) => void pty.input.write(data),
    resize: (cols, rows) => pty.resize(cols, rows),
    end: () => pty.tree.terminate(),
    finish: (withinMs) => (finishing = pty.tree.finish(withinMs)),
    // shortcut: work the shell does by itself (a PowerShell copy or loop) is no process of its own and is not seen; read the job's processor time when that matters.
    busy: () => pty.tree.descendants().length > 0,
  };
};

interface Session {
  pty: Pty;
  readonly ring: Ring;
  attached: boolean;
  readonly shell: string;
  readonly cwd: string;
}

export interface Terminals {
  open(conversation: string, spec: PtySpec, shell: string): Promise<TerminalOpened>;
  write(conversation: string, data: string): void;
  resize(conversation: string, cols: number, rows: number): void;
  detach(conversation: string): void;
  isOpen(conversation: string): boolean;
  /** Open, or being opened: its folder is in use either way. */
  holds(conversation: string): boolean;
  /** A program runs in one, or one is being opened. */
  working(): boolean;
  close(conversation: string): Promise<void>;
  end(conversation: string): void;
  endWhere(matches: (conversation: string) => boolean): void;
  closeAll(withinMs: number): Promise<boolean>;
}

/** The query the console sends as it starts, before any output, and waits to have answered: where is the cursor. */
const CURSOR_QUERY = '\x1b[6n';

export const terminalRegistry = (s: Pick<Services, 'clock' | 'tell'>, backend: Backend): Terminals => {
  const sessions = new Map<string, Session>();
  const opening = new Map<string, Promise<TerminalOpened>>();

  const start = async (conversation: string, spec: PtySpec, shell: string): Promise<TerminalOpened> => {
    const ring = new Ring();
    const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
    let pending = '';
    let held = 0;
    let cancel: (() => void) | undefined;
    let pty: Pty | undefined;
    let early = '';
    let answered = false;
    const session: Session = { pty: undefined as unknown as Pty, ring, attached: true, shell, cwd: spec.cwd };
    const flush = (): void => {
      cancel?.();
      cancel = undefined;
      const text = pending;
      pending = '';
      held = 0;
      if (text !== '' && session.attached) for (const data of eventPieces(text)) s.tell({ type: 'terminal', conversationId: conversation, data });
      const drained = sink.drained;
      delete sink.drained;
      drained?.();
    };
    const sink: Sink = {
      get held() {
        return held > HELD_MAX;
      },
      data(bytes) {
        let text = decoder.decode(bytes, { stream: true });
        if (!answered && text.includes(CURSOR_QUERY)) {
          answered = true;
          text = text.replace(CURSOR_QUERY, '');
          if (pty) pty.write('\x1b[1;1R');
          else early = '\x1b[1;1R';
        }
        ring.push(bytes);
        pending += text;
        held += bytes.length;
        cancel ??= s.clock.after(FRAME, flush);
      },
      exit(code) {
        pending += decoder.decode();
        flush();
        if (sessions.get(conversation) === session) sessions.delete(conversation);
        s.tell({ type: 'terminalExit', conversationId: conversation, code });
      },
    };
    try {
      pty = await backend(spec, sink);
    } catch {
      throw new Fail('error.terminal.open');
    }
    session.pty = pty;
    if (early !== '') pty.write(early);
    sessions.set(conversation, session);
    return { shell, cwd: spec.cwd, replay: '', fresh: true };
  };

  const attach = (session: Session, cols: number, rows: number): TerminalOpened => {
    try {
      session.pty.resize(cols, rows);
    } catch {
      // The shell is ending: what it printed is still shown.
    }
    session.attached = true;
    return { shell: session.shell, cwd: session.cwd, replay: session.ring.replay(), fresh: false };
  };
  /** Unknown is never idle. */
  const atWork = ({ pty }: Session): boolean => {
    try {
      return pty.busy();
    } catch {
      return true;
    }
  };
  const need = (conversation: string): Session => {
    const session = sessions.get(conversation);
    if (!session) throw new Fail('error.terminal.none');
    return session;
  };

  const end = (conversation: string): void => {
    sessions.get(conversation)?.pty.end();
    sessions.delete(conversation);
  };

  return {
    async open(conversation, spec, shell) {
      const [cols, rows] = clampSize(spec.cols, spec.rows);
      await opening.get(conversation)?.catch(() => {});
      const open = sessions.get(conversation);
      if (open) return attach(open, cols, rows);
      const made = start(conversation, { ...spec, cols, rows }, shell);
      opening.set(conversation, made);
      try {
        return await made;
      } finally {
        if (opening.get(conversation) === made) opening.delete(conversation);
      }
    },
    write(conversation, data) {
      if (Buffer.byteLength(data) > WRITE_MAX) throw new Fail('error.host.badArgs');
      const session = need(conversation);
      try {
        session.pty.write(data);
      } catch {
        throw new Fail('error.terminal.none');
      }
    },
    resize(conversation, cols, rows) {
      const session = need(conversation);
      try {
        session.pty.resize(...clampSize(cols, rows));
      } catch {
        throw new Fail('error.terminal.none');
      }
    },
    detach(conversation) {
      const session = sessions.get(conversation);
      if (session) session.attached = false;
    },
    isOpen: (conversation) => sessions.has(conversation),
    holds: (conversation) => sessions.has(conversation) || opening.has(conversation),
    working: () => opening.size > 0 || [...sessions.values()].some(atWork),
    async close(conversation) {
      await opening.get(conversation)?.catch(() => {});
      const session = sessions.get(conversation);
      if (!session) return;
      sessions.delete(conversation);
      session.pty.end();
      // A tree that is not confirmed gone stays recorded, so the person can try again.
      if (await session.pty.finish(CLOSE_WAIT)) return;
      sessions.set(conversation, session);
      throw new Fail('error.terminal.close');
    },
    end,
    endWhere(matches) {
      for (const conversation of [...sessions.keys()].filter(matches)) end(conversation);
    },
    async closeAll(withinMs) {
      await Promise.allSettled(opening.values());
      const all = [...sessions.values()];
      sessions.clear();
      for (const session of all) session.pty.end();
      return (await Promise.all(all.map((session) => session.pty.finish(withinMs)))).every(Boolean);
    },
  };
};

const isFile = (path: string): Promise<boolean> => stat(path).then((s) => s.isFile(), () => false);
const isFolder = (path: string): Promise<boolean> => stat(path).then((s) => s.isDirectory(), () => false);
const temporary = async (s: Services, id: string): Promise<boolean> => s.conversations.open(id).then((c) => c.temporary === true, () => true);

/** Where the person's terminal of this conversation opens. */
async function placeOf(s: Services, id: string): Promise<string> {
  const record = await s.conversations.open(id);
  if (record.temporary) throw new Fail('error.conversationGone');
  if (record.area !== 'project') throw new Fail('error.terminal.project');
  const folder = await s.conversations.folder(id).catch(() => undefined);
  if (folder === undefined || !(await isFolder(folder))) throw new Fail('error.workingFolder');
  return folder;
}

/** What continues this conversation in its CLI's own interface; undefined when nothing does. */
export async function resumeCommand(s: Services, id: string): Promise<TerminalCommand | undefined> {
  let record;
  try {
    record = await s.conversations.open(id);
  } catch (e) {
    if (e instanceof Fail && e.key === 'error.conversationGone') return undefined;
    throw e;
  }
  if (record.temporary) return undefined;
  const vendor = record.messages.findLast((m) => m.vendor !== undefined)?.vendor;
  // The person's own terminal has neither the local server nor its key.
  if (vendor !== 'claude' && vendor !== 'codex') return undefined;
  const session = record.sessions?.[vendor];
  // Session ids are UUIDs; anything else must never reach a shell.
  if (session === undefined || !/^[A-Za-z0-9-]*$/.test(session)) return undefined;
  const cli = s.launcher.cli(vendor);
  if (!cli) return undefined;
  const folder = await s.conversations.folder(id).catch(() => undefined);
  if (folder === undefined) return undefined;
  return { command: cli.command, args: [...cli.prefix, vendor === 'claude' ? '--resume' : 'resume', session], cwd: folder };
}

export const terminals: LeafFactory<'terminals'> = (s) => {
  const registry = terminalRegistry(s, nativeBackend(s));
  /** The project of each when it opened, for a conversation that left memory and is in no list (it has no title yet). */
  const places = new Map<string, string | undefined>();
  const projectOf = (conversation: string): string | undefined => {
    const known = s.conversations.get(conversation) ?? s.conversations.listed().find(({ id }) => id === conversation);
    return known ? known.projectId : places.get(conversation);
  };
  s.news.on('gone', ({ conversation, removed }) => {
    if (!removed) return;
    registry.end(conversation);
    places.delete(conversation);
  });
  return {
    // A project's removal ends the ones of its conversations, and the sweep of copies respects the folder one stands in.
    gives: { terminals: { holds: registry.holds, working: registry.working, endOf: (project) => registry.endWhere((conversation) => projectOf(conversation) === project) } },
    handlers: {
      async open_terminal({ id }) {
        const command = await resumeCommand(s, id);
        if (!command) return false;
        await openTerminalWindow(command).catch(() => {
          throw new Fail('error.terminal.open');
        });
        return true;
      },
      async terminal_open({ id, cols, rows }) {
        const cwd = await placeOf(s, id);
        const choice = shownSettings(s.store.settings.now()).terminalShell;
        const shell = await resolveShell(choice, process.platform === 'win32', process.platform === 'darwin', (name) => process.env[name], isFile, cwd);
        if (!shell) throw new Fail('error.terminal.noShell');
        const project = s.conversations.get(id)?.projectId;
        places.set(id, project);
        const opened = await registry.open(id, { program: shell.program, args: shell.args, cwd, cols, rows }, shell.name);
        // The conversation may have been deleted while the shell started, or its project removed: both ended the terminals there
        // were before this one existed.
        const gone = (await temporary(s, id)) ? 'error.conversationGone' : project !== undefined && !s.projects.get(project) ? 'error.projectGone' : null;
        if (gone !== null) {
          registry.end(id);
          throw new Fail(gone);
        }
        return opened;
      },
      terminal_write: ({ id, data }) => registry.write(id, data),
      terminal_resize: ({ id, cols, rows }) => registry.resize(id, cols, rows),
      terminal_detach: ({ id }) => registry.detach(id),
      terminal_close: ({ id }) => registry.close(id),
      terminal_status: ({ id }) => registry.isOpen(id),
    },
    async stop() {
      terminateHidden();
      if (!(await registry.closeAll(CLOSE_WAIT))) s.log('a terminal was not confirmed closed');
    },
  };
};
