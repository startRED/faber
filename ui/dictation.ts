// Voice input in the message field (docs/design/voice.md): what happens between the microphone and the draft, with no DOM in it so
// the checks can drive it with a fake input and a fake recogniser. The pieces: a pause detector that cuts speech into phrases,
// the words that go to the draft (spacing, capital letters, spoken file names), the hint list for the recogniser, and the
// controller that holds the states of the mic button.
import { batch, createSignal, type Accessor } from 'solid-js';
import { CaptureError, type Capture, type CaptureProblem, type Input } from './capture.ts';

export const RATE = 16000;
/** Five minutes at most, with a warning in the last 30 seconds. */
export const MAX_SECONDS = 300;
export const WARN_SECONDS = 270;
/** A press held at least this long is push to talk (it ends on release); a shorter one is a toggle. */
export const HOLD_MS = 350;

const FRAME = 320;
// A pause of this many frames (20 ms each) closes a phrase; after 20 seconds a shorter one does, and 30 seconds is the hard end.
const PAUSE = 35;
const SHORT_PAUSE = 15;
const LONG_PHRASE = 1000;
const MOST = 1500;
const ONSET = 3;
const LEAD = 10;
const TRAIL = 8;
const LEAST_VOICE = 6;

/** The loudness of a block, 0 to 1. */
export function rms(block: Int16Array): number {
  if (!block.length) return 0;
  let sum = 0;
  for (let i = 0; i < block.length; i++) sum += (block[i]! / 32768) ** 2;
  return Math.sqrt(sum / block.length);
}

/** Cuts a stream of 20 ms blocks into phrases at the pauses (a voice activity detector on loudness, with a floor that follows
 * the room's noise), so each phrase can be transcribed as soon as it closes. A noise too short to be speech is dropped. */
export class Segmenter {
  private floor = 0.01;
  private lead: Int16Array[] = [];
  private phrase: Int16Array[] = [];
  private run: Int16Array[] = [];
  private speaking = false;
  private quiet = 0;
  private voiced = 0;
  private carry = new Int16Array(0);

  /** Takes samples; returns each phrase that closed and the level of the last 20 ms (0 to 1) for the meter. */
  push(samples: Int16Array): { closed: Int16Array[]; level: number } {
    const closed: Int16Array[] = [];
    let level = 0;
    const all = new Int16Array(this.carry.length + samples.length);
    all.set(this.carry);
    all.set(samples, this.carry.length);
    let at = 0;
    for (; at + FRAME <= all.length; at += FRAME) {
      const frame = all.subarray(at, at + FRAME).slice();
      const loud = rms(frame);
      level = loud;
      const done = this.frame(frame, loud);
      if (done) closed.push(done);
    }
    this.carry = all.slice(at);
    return { closed, level };
  }

  private frame(frame: Int16Array, loud: number): Int16Array | undefined {
    const voice = loud > Math.max(0.015, this.floor * 3);
    if (!this.speaking) {
      if (!voice) {
        this.floor = Math.min(0.05, Math.max(0.003, this.floor * 0.98 + loud * 0.02));
        this.lead.push(frame);
        if (this.lead.length > LEAD) this.lead.shift();
        this.run = [];
        return undefined;
      }
      this.run.push(frame);
      if (this.run.length < ONSET) return undefined;
      this.speaking = true;
      this.phrase = [...this.lead, ...this.run];
      this.voiced = this.run.length;
      this.lead = [];
      this.run = [];
      this.quiet = 0;
      return undefined;
    }
    this.phrase.push(frame);
    if (voice) {
      this.voiced++;
      this.quiet = 0;
    } else {
      this.quiet++;
    }
    const pause = this.phrase.length >= LONG_PHRASE ? SHORT_PAUSE : PAUSE;
    if (this.quiet >= pause || this.phrase.length >= MOST) return this.close();
    return undefined;
  }

  private close(): Int16Array | undefined {
    const frames = this.phrase;
    const voiced = this.voiced;
    this.phrase = [];
    this.speaking = false;
    this.quiet = 0;
    this.voiced = 0;
    this.lead = frames.slice(-LEAD);
    if (voiced < LEAST_VOICE) return undefined;
    // The silence that closed it is mostly dropped: a little stays, so a word's end is not clipped.
    let end = frames.length;
    let quiet = 0;
    while (end > 0 && quiet < frames.length) {
      if (rms(frames[end - 1]!) > Math.max(0.015, this.floor * 3)) break;
      end--;
      quiet++;
    }
    return join(frames.slice(0, Math.min(frames.length, end + TRAIL)));
  }

  /** What is left when the person is done: the phrase under way, if it holds speech. */
  flush(): Int16Array | undefined {
    const rest = this.speaking ? this.close() : undefined;
    this.lead = [];
    this.run = [];
    this.carry = new Int16Array(0);
    return rest;
  }
}

function join(frames: Int16Array[]): Int16Array {
  const out = new Int16Array(frames.reduce((n, f) => n + f.length, 0));
  let at = 0;
  for (const f of frames) {
    out.set(f, at);
    at += f.length;
  }
  return out;
}

// --- Words into the draft ---------------------------------------------------------------------------------------------------

const EXTENSIONS = 'tsx?|jsx?|mjs|cjs|json|css|scss|html?|md|mdx|rs|py|toml|ya?ml|go|java|kt|cs|cpp|c|h|sh|ps1|sql|txt|lock|vue|svelte';
const DOT_WORDS = 'ponto|dot|punto|point|punkt';
const SPOKEN_FILE = new RegExp(`([\\p{L}\\p{N}_-]+)\\s+(?:${DOT_WORDS})\\s+(${EXTENSIONS})(?![\\p{L}\\p{N}])`, 'giu');
const FILE_NAME = new RegExp(`(?<![\\p{L}\\p{N}_./-])([\\p{L}\\p{N}_-]+\\.(?:${EXTENSIONS}))(?![\\p{L}\\p{N}])`, 'giu');

/** "sidebar ponto tsx" is the file `sidebar.tsx`, in the four languages that have a word for the dot. */
export function normalizeSpoken(text: string): string {
  return text.replace(SPOKEN_FILE, (_, name: string, extension: string) => `${name}.${extension.toLowerCase()}`);
}

/** The file names a text mentions (`Sidebar.tsx`), once each, in order. */
export function fileNames(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const match of text.matchAll(FILE_NAME)) {
    const name = match[1]!;
    if (!seen.has(name.toLowerCase())) {
      seen.add(name.toLowerCase());
      out.push(name);
    }
  }
  return out;
}

const SENTENCE_END = /[.!?…:]["')\]]*$|\n$/;

/** Where `spoken` goes in `value` over the selection `start`..`end`: with one space from the word before it (none at the start,
 * after a space or an opening bracket), a capital letter where a sentence starts and a small one inside a sentence, and the caret
 * after it. Words the person typed are never changed. */
export function insertSpoken(value: string, start: number, end: number, spoken: string): { value: string; caret: number } {
  const before = value.slice(0, start);
  const after = value.slice(end);
  let words = normalizeSpoken(spoken.trim()).replace(/\s+/g, ' ');
  if (!words) return { value, caret: start };
  const prior = before.trimEnd();
  const startsSentence = prior === '' || SENTENCE_END.test(prior);
  words = startsSentence ? upperFirst(words) : lowerFirst(words);
  const gapBefore = before === '' || /[\s([{"'“‘¿¡-]$/.test(before) ? '' : ' ';
  const gapAfter = after === '' || /^[\s.,;:!?)\]}"”’…]/.test(after) ? '' : ' ';
  const put = gapBefore + words + gapAfter;
  return { value: before + put + after, caret: before.length + gapBefore.length + words.length + gapAfter.length };
}

const upperFirst = (s: string) => s.replace(/^(\P{L}*)(\p{L})/u, (_, lead: string, c: string) => lead + c.toUpperCase());
// A word that is a name or an acronym keeps its capitals: only a plain word with just its first letter in capitals is lowered.
const lowerFirst = (s: string) => s.replace(/^(\P{L}*)(\p{Lu})(\p{Ll}+)(?![\p{L}\p{N}._/-])/u, (_, lead: string, c: string, rest: string) => lead + c.toLowerCase() + rest);

// --- The hint list --------------------------------------------------------------------------------------------------------

const TECHNICAL = /[._/\\-][\p{L}\p{N}]|\p{Ll}\p{Lu}|\p{L}\p{N}|\p{N}\p{L}/u;

/** Names worth telling the recogniser, from a piece of text: file names, identifiers, anything with an inner capital or digit,
 * newest first (the end of a draft is what the person is saying now). */
export function namesIn(text: string, limit: number): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const match of [...text.matchAll(/[\p{L}\p{N}_][\p{L}\p{N}_./\\-]{2,}/gu)].reverse()) {
    const word = match[0].replace(/[./\\-]+$/u, '');
    if (word.length < 3 || !TECHNICAL.test(word) || seen.has(word.toLowerCase())) continue;
    seen.add(word.toLowerCase());
    out.push(word);
    if (out.length >= limit) break;
  }
  return out;
}

/** The hints: the draft's names, the open project's file and folder names, and the names in the last messages. The person's own
 * dictionary is added by the engine, first. The engine cuts the list to a few hundred characters. */
export function buildHints(parts: { draft: string; entries: string[]; earlier: string[] }): string[] {
  const entries = parts.entries.map((e) => e.replace(/\/+$/, '').split('/').pop() ?? '').filter(Boolean);
  const all = [...namesIn(parts.draft, 12), ...entries.slice(0, 25), ...parts.earlier.slice(0, 5).flatMap((m) => namesIn(m, 5))];
  const seen = new Set<string>();
  return all.filter((word) => !seen.has(word.toLowerCase()) && !!seen.add(word.toLowerCase()));
}

// --- The controller -------------------------------------------------------------------------------------------------------

export type VoiceState = 'idle' | 'starting' | 'recording' | 'finishing';

/** What the strip under the box says when it is not recording: nothing was heard, something failed, the kit is missing. */
export type VoiceNotice =
  | { kind: 'nothing' }
  | { kind: 'problem'; key: string }
  | { kind: 'install' }
  | { kind: 'long' }
  /** A bigger speech model would hear this language better than the one that ran. */
  | { kind: 'better' };

/** The recogniser behind the engine's commands; the checks give it a fake one. */
export interface Recogniser {
  /** `better`: a larger model than the one that ran would hear this language better. */
  start(hints: string[]): Promise<{ session: string; better?: boolean }>;
  piece(session: string, seq: number, pcm: Int16Array): Promise<{ text: string; heard: boolean }>;
  end(session: string, release: boolean): Promise<void>;
}

export interface VoiceDeps {
  capture: Capture;
  recogniser: Recogniser;
  /** Puts a phrase into the draft at the caret; returns nothing, and never overwrites what the person typed. */
  insert(words: string): void;
  hints(): Promise<string[]>;
  deviceId?(): string | undefined;
  now?(): number;
  /** The kind of failure a command gave, as its error key. */
  onFile?(text: string): void;
}

const PROBLEM: Record<CaptureProblem, string> = {
  blocked: 'voice.error.blocked',
  noDevice: 'voice.error.noDevice',
  busy: 'voice.error.busy',
  failed: 'voice.error.failed',
};

/** The key of the notice for an engine refusal. */
export function failureKey(error: unknown): VoiceNotice {
  const key = typeof error === 'object' && error && 'key' in error ? String((error as { key: unknown }).key) : String(error ?? '');
  if (key === 'error.dictation.notInstalled') return { kind: 'install' };
  if (key === 'error.dictation.tooLong') return { kind: 'long' };
  if (key === 'error.dictation.noModel') return { kind: 'problem', key: 'error.dictation.noModel' };
  if (key === 'error.dictation.start' || key === 'error.dictation.session') return { kind: 'problem', key: 'voice.error.start' };
  return { kind: 'problem', key: 'voice.error.failed' };
}

export function createVoice(deps: VoiceDeps) {
  const now = deps.now ?? (() => performance.now());
  const [state, setState] = createSignal<VoiceState>('idle');
  const [level, setLevel] = createSignal(0);
  const [seconds, setSeconds] = createSignal(0);
  const [notice, setNotice] = createSignal<VoiceNotice>();
  const [loading, setLoading] = createSignal(false);
  let run = 0;
  let input: Input | undefined;
  let session: Promise<string> | undefined;
  let segmenter = new Segmenter();
  let samples = 0;
  let seq = 0;
  let next = 0;
  let sent = 0;
  let heard = 0;
  let better: boolean | undefined;
  let failed: VoiceNotice | undefined;
  let results = new Map<number, string | null>();
  // Whoever waits for every phrase to be answered: ending, and sending. Cancelling lets them all go.
  const waiters: Array<() => void> = [];
  let holding = false;
  let heldAt = 0;
  let endWhenReady = false;

  const reset = () => {
    segmenter = new Segmenter();
    samples = 0;
    seq = 0;
    next = 0;
    sent = 0;
    heard = 0;
    better = undefined;
    failed = undefined;
    results = new Map();
    endWhenReady = false;
    batch(() => {
      setLevel(0);
      setSeconds(0);
    });
  };

  // Phrases arrive from the recogniser in any order; they go into the draft in the order they were spoken.
  const deliver = () => {
    while (results.has(next)) {
      const text = results.get(next);
      results.delete(next);
      next++;
      if (text) {
        heard++;
        deps.insert(text);
        deps.onFile?.(text);
      }
    }
    if (next === sent) letGo();
  };

  const letGo = () => waiters.splice(0).forEach((done) => done());
  const send = (mine: number, pcm: Int16Array) => {
    const at = seq++;
    sent++;
    void (session ?? Promise.reject(new Error('no session')))
      .then((id) => deps.recogniser.piece(id, at, pcm))
      .then((piece) => {
        if (mine === run) results.set(at, piece.heard ? piece.text : null);
      })
      .catch((error) => {
        if (mine !== run) return;
        failed ??= failureKey(error);
        results.set(at, null);
        // The first failure ends the dictation: what came before stays in the draft.
        if (state() === 'recording') void finish(mine);
      })
      .finally(() => mine === run && deliver());
  };

  const settle = () => new Promise<void>((done) => {
    if (next === sent) return done();
    waiters.push(done);
  });

  const stopInput = () => {
    input?.stop();
    input = undefined;
  };

  const finish = async (mine: number): Promise<void> => {
    if (mine !== run || (state() !== 'recording' && state() !== 'starting')) return;
    if (state() === 'starting') {
      endWhenReady = true;
      return;
    }
    setState('finishing');
    stopInput();
    const rest = segmenter.flush();
    if (rest) send(mine, rest);
    await settle();
    if (mine !== run) return;
    const id = await session?.catch(() => undefined);
    if (id) void deps.recogniser.end(id, false).catch(() => undefined);
    session = undefined;
    batch(() => {
      setLoading(false);
      setState('idle');
      if (failed) setNotice(failed);
      else if (heard === 0) setNotice({ kind: 'nothing' });
      else if (better) setNotice({ kind: 'better' });
    });
  };

  const begin = async (): Promise<void> => {
    if (state() !== 'idle') return;
    const mine = ++run;
    reset();
    batch(() => {
      setNotice(undefined);
      setState('starting');
    });
    // The model opens while the microphone does, and the speech is kept from the first moment: phrases wait for the session and
    // go out, in order, once it is open. A first start can take many seconds, which the strip says.
    const opening = deps.hints().catch(() => [] as string[]).then((hints) => deps.recogniser.start(hints)).then((s) => {
      if (mine === run) batch(() => { better = s.better; setLoading(false); });
      return s.session;
    });
    session = opening;
    setLoading(true);
    opening.catch((error) => {
      if (mine !== run) return;
      failed ??= failureKey(error);
      setLoading(false);
      // The first failure ends the dictation; one still opening the microphone ends when it is open.
      if (state() === 'recording') void finish(mine);
    });
    const take = (block: Int16Array) => {
      if (mine !== run || state() === 'finishing') return;
      samples += block.length;
      const { closed, level: loud } = segmenter.push(block);
      batch(() => {
        setLevel(Math.min(1, loud * 5));
        setSeconds(Math.floor(samples / RATE));
      });
      for (const phrase of closed) send(mine, phrase);
      if (samples / RATE >= MAX_SECONDS) void finish(mine);
    };
    let microphone: Input;
    try {
      microphone = await deps.capture.start({
        deviceId: deps.deviceId?.(),
        onSamples: take,
        onEnded: () => {
          if (mine !== run) return;
          failed ??= { kind: 'problem', key: 'voice.error.lost' };
          void finish(mine);
        },
      });
    } catch (error) {
      if (mine !== run) return;
      session = undefined;
      batch(() => {
        setLoading(false);
        setState('idle');
        setNotice(error instanceof CaptureError ? { kind: 'problem', key: PROBLEM[error.problem] } : failureKey(error));
      });
      void opening.then((id) => deps.recogniser.end(id, false)).catch(() => undefined);
      return;
    }
    if (mine !== run) return microphone.stop();
    input = microphone;
    setState('recording');
    if (endWhenReady || failed) {
      endWhenReady = false;
      await finish(mine);
    }
  };

  const cancel = () => {
    if (state() === 'idle') return;
    run++;
    stopInput();
    letGo();
    const id = session;
    session = undefined;
    void id?.then((s) => deps.recogniser.end(s, false)).catch(() => undefined);
    reset();
    batch(() => {
      setLoading(false);
      setNotice(undefined);
      setState('idle');
    });
  };

  return {
    state: state as Accessor<VoiceState>,
    level,
    seconds,
    notice,
    /** The speech model is still opening (the first phrases wait for it). */
    loading,
    /** The last 30 seconds before the limit. */
    warning: () => state() === 'recording' && seconds() >= WARN_SECONDS,
    active: () => state() !== 'idle',
    dismiss: () => setNotice(undefined),
    /** The mic button: starts, or ends and keeps the words. */
    toggle() {
      if (state() === 'idle') void begin();
      else if (state() === 'recording' || state() === 'starting') void finish(run);
    },
    /** The shortcut went down: starts, or ends a dictation a short press left on. */
    press() {
      if (state() === 'idle') {
        void begin();
        // After `begin` has reset the last dictation's counters, which it does before its first wait.
        holding = true;
        heldAt = now();
      } else if (!holding && (state() === 'recording' || state() === 'starting')) {
        void finish(run);
      }
    },
    /** The shortcut came up: a long hold ends the dictation (push to talk); a short one leaves it on (toggle). */
    release() {
      if (!holding) return;
      holding = false;
      if (now() - heldAt >= HOLD_MS) void finish(run);
    },
    cancel,
    /** Ends it and resolves when every phrase is in the draft: sending waits for this. */
    async confirm() {
      if (state() === 'idle') return;
      await finish(run);
      await settle();
      while (state() === 'finishing' || state() === 'starting') await new Promise((r) => setTimeout(r, 20));
    },
  };
}

export type Voice = ReturnType<typeof createVoice>;
