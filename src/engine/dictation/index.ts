// The recogniser: one worker process kept a few minutes after the last word, which hears one session at a time.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { availableParallelism, freemem } from 'node:os';
import { join } from 'node:path';
import type { Clock } from '../../lib/clock.ts';
import { newId } from '../../lib/ids.ts';
import { keyedMutex } from '../../lib/mutex.ts';
import { Fail } from '../../shared/failure.ts';
import { DICTATION_LANGUAGES } from '../../core/model.ts';
import { hotwords } from './hints.ts';
import { belowFloor, choose, installed, modelDir, MODELS } from './models.ts';
import { BYTES_PER_SECOND, sweep, writeClip, type WriteUserOnly } from './wav.ts';

export const IDLE = 4 * 60_000;
export const MAX_SECONDS = 305;
export const MAX_PIECE_SECONDS = 35;
/** The kit's own model is the one inside it. */
export const KIT = 'faster-whisper';
const READY = 120_000;

/** Base64 of one piece, refused before it is decoded when it is longer than any piece may be. */
export function decodePiece(text: string): Uint8Array {
  if (text.length > Math.ceil((MAX_PIECE_SECONDS * BYTES_PER_SECOND) / 3) * 4) throw new Fail('error.dictation.tooLong');
  if (text.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) throw new Fail('error.dictation.failed');
  return Buffer.from(text, 'base64');
}

export const threads = (cores: number): number => Math.min(8, Math.max(2, Math.floor(cores / 2)));
export const machine = (): { cores: number; freeMb: number } => ({ cores: availableParallelism(), freeMb: Math.floor(freemem() / (1024 * 1024)) });

export interface Launch {
  readonly python: string;
  readonly script: string;
  readonly clips: string;
  readonly model: string;
  readonly threads: number;
}
/** The arguments the recogniser is started with. */
export const workerArgs = (l: Launch): string[] => ['-I', '-B', '-X', 'utf8', l.script, '--clips', l.clips, '--model', l.model, '--threads', String(l.threads)];
/** Only what the recogniser needs: every other inherited variable goes, and its home is a folder of Faber's. */
export const workerEnv = (names: readonly string[], home: string): Record<string, string | null> => {
  const env: Record<string, string | null> = {};
  for (const name of names) if (!['systemroot', 'path'].includes(name.toLowerCase())) env[name] = null;
  for (const name of ['HOME', 'USERPROFILE', 'TEMP', 'TMP', 'TMPDIR']) env[name] = home;
  return env;
};

/** The process as lines: one request out, one answer in. */
export interface Worker {
  send(line: string): void;
  /** The next line it says, or null once it said all it will. */
  next(): Promise<string | null>;
  end(): void;
}
export type Spawn = (launch: Launch) => Promise<Worker>;
export interface Parts {
  readonly data: string;
  readonly clock: Clock;
  /** Where the kit is installed and its Python; undefined when it is not. */
  readonly kit: () => Promise<{ readonly root: string; readonly python: string } | undefined>;
  readonly spawn: Spawn;
  readonly write: WriteUserOnly;
  readonly machine?: () => { cores: number; freeMb: number };
  readonly idle?: number;
}
export interface Wish {
  readonly language: string;
  readonly model: string | undefined;
  readonly hints: readonly string[];
}

interface Live {
  readonly worker: Worker;
  readonly model: string;
  used: number;
  asked: number;
  unwatch: () => void;
}
interface Session {
  readonly id: string;
  seconds: number;
  readonly language: string | null;
  readonly hotwords: string;
}

const within = async <T>(clock: Clock, ms: number, work: Promise<T>): Promise<T | undefined> => {
  let cancel = (): void => {};
  const late = new Promise<undefined>((done) => (cancel = clock.after(ms, () => done(undefined))));
  try {
    return await Promise.race([work, late]);
  } finally {
    cancel();
  }
};
const parse = (line: string): Record<string, unknown> | undefined => {
  try {
    const value = JSON.parse(line) as unknown;
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
};

export class Dictation {
  readonly #parts: Parts;
  readonly #lock = keyedMutex();
  #live: Live | undefined;
  #session: Session | undefined;

  constructor(parts: Parts) {
    this.#parts = parts;
  }
  get loaded(): string | null {
    return this.#live?.model ?? null;
  }
  get #clips(): string {
    return join(this.#parts.data, 'dictation', 'clips');
  }
  #one<T>(work: () => Promise<T>): Promise<T> {
    return this.#lock.run('dictation', work);
  }
  #stop(): void {
    this.#live?.unwatch();
    this.#live?.worker.end();
    this.#live = undefined;
  }

  async installed(kit?: boolean): Promise<string[]> {
    const there = kit ?? (await this.#parts.kit()) !== undefined;
    const found = await Promise.all(MODELS.map((m) => (m.files.length === 0 ? there : installed(this.#parts.data, m))));
    return MODELS.filter((_, i) => found[i]).map((m) => m.id);
  }

  start(wish: Wish): Promise<{ session: string; model: string; language: string; better: boolean }> {
    return this.#one(async () => {
      const found = await this.#parts.kit();
      const there = await this.installed(found !== undefined);
      if (!found) throw new Fail('error.dictation.notInstalled');
      const { cores, freeMb } = (this.#parts.machine ?? machine)();
      if (!DICTATION_LANGUAGES.includes(wish.language)) throw new Fail('error.dictation.language');
      const model = choose(wish.model, there, cores, freeMb, wish.language);
      if (!model) throw new Fail('error.dictation.noModel');
      if (this.#live && this.#live.model !== model.id) this.#stop();
      if (!this.#live) {
        const launch: Launch = {
          python: found.python,
          script: join(this.#parts.data, 'dictation', 'worker.py'),
          clips: this.#clips,
          model: model.files.length === 0 ? join(found.root, 'weights') : modelDir(this.#parts.data, model),
          threads: threads(cores),
        };
        await this.#prepare(launch).catch(() => {
          throw new Fail('error.dictation.start');
        });
        this.#live = { worker: await this.#boot(launch), model: model.id, used: this.#parts.clock.steady(), asked: 0, unwatch: () => {} };
        this.#watch(this.#live, this.#parts.idle ?? IDLE);
      }
      const id = newId().replaceAll('-', '');
      this.#session = { id, seconds: 0, language: wish.language === 'auto' ? null : wish.language, hotwords: hotwords(wish.hints) };
      this.#live.used = this.#parts.clock.steady();
      return { session: id, model: model.id, language: wish.language, better: wish.model !== model.id && belowFloor(model, wish.language) };
    });
  }

  async #prepare(launch: Launch): Promise<void> {
    await mkdir(launch.clips, { recursive: true });
    const script = await readFile(new URL('./worker.py', import.meta.url), 'utf8');
    if ((await readFile(launch.script, 'utf8').catch(() => '')) === script) return;
    const part = join(launch.script, '..', `.worker-${newId().replaceAll('-', '')}.py`);
    await writeFile(part, script);
    await rename(part, launch.script);
  }

  async #boot(launch: Launch): Promise<Worker> {
    let worker: Worker;
    try {
      worker = await this.#parts.spawn(launch);
    } catch {
      throw new Fail('error.dictation.start');
    }
    const line = await within(this.#parts.clock, READY, worker.next().catch(() => null));
    if (line && parse(line)?.['event'] === 'ready') return worker;
    worker.end();
    throw new Fail('error.dictation.start');
  }

  #watch(live: Live, wait: number): void {
    live.unwatch = this.#parts.clock.after(wait, () => {
      if (this.#live !== live) return;
      const idle = this.#parts.idle ?? IDLE;
      const quiet = this.#parts.clock.steady() - live.used;
      if (quiet >= idle && !this.#session) return this.#stop();
      this.#watch(live, Math.max(1000, idle - quiet));
    });
  }

  piece(session: string, seq: number, pcm: Uint8Array): Promise<{ seq: number; text: string; heard: boolean; language: string | null }> {
    const seconds = pcm.length / BYTES_PER_SECOND;
    return this.#one(async () => {
      if (pcm.length === 0 || pcm.length % 2 !== 0) throw new Fail('error.dictation.failed');
      if (seconds > MAX_PIECE_SECONDS) throw new Fail('error.dictation.tooLong');
      const live = this.#live;
      const current = this.#session;
      if (!live || current?.id !== session) throw new Fail('error.dictation.session');
      if (current.seconds + seconds > MAX_SECONDS) throw new Fail('error.dictation.tooLong');
      current.seconds += seconds;
      const clip = await writeClip(this.#clips, pcm, this.#parts.write).catch(() => {
        throw new Fail('error.dictation.failed');
      });
      const id = ++live.asked;
      const answer = async (): Promise<Record<string, unknown> | undefined> => {
        live.worker.send(`${JSON.stringify({ id, op: 'transcribe', clip: clip.name, language: current.language, hotwords: current.hotwords })}\n`);
        for (let line = await live.worker.next(); line !== null; line = await live.worker.next()) {
          const reply = parse(line);
          if (!reply) return undefined;
          if (reply['id'] === id) return reply;
        }
        return undefined;
      };
      const reply = await within(this.#parts.clock, Math.min(150, 20 + seconds * 4) * 1000, answer().catch(() => undefined));
      await clip.remove();
      live.used = this.#parts.clock.steady();
      if (!reply) {
        this.#stop();
        throw new Fail('error.dictation.failed');
      }
      if (reply['ok'] !== true) throw new Fail('error.dictation.failed');
      const text = typeof reply['text'] === 'string' ? reply['text'].trim() : '';
      return { seq, text, heard: text !== '', language: typeof reply['language'] === 'string' ? reply['language'] : null };
    });
  }

  end(session: string, release: boolean): Promise<void> {
    return this.#one(async () => {
      if (this.#session?.id === session) this.#session = undefined;
      if (this.#live) this.#live.used = this.#parts.clock.steady();
      if (release && !this.#session) this.#stop();
    });
  }

  /** Ends the worker now, without waiting for a piece under way, and drops what a stopped Faber left. */
  async shutdown(): Promise<void> {
    this.#session = undefined;
    this.#stop();
    await sweep(this.#clips);
  }
}
