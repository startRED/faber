// What a model file says about itself, read from its first bytes: never its weights, and never past the words it was taught.
// Every length in the file is checked against what is left to read, so a file that lies cannot make anything be allocated.

import { closeSync, openSync, readSync } from 'node:fs';

/** The names a file starts with sit in its first kilobytes; a file that says more is not read further. */
export const LIMIT = 16 * 1024 * 1024;
/** Below this an agent has no room for its instructions, its tools and one file. */
export const MIN_CONTEXT = 16_384;

/** What Faber needs to know to choose settings for a model. */
export interface Header {
  architecture: string;
  /** The longest conversation it was made for, in tokens. */
  context?: number;
  /** It is a mixture of experts: most of it waits in normal memory while a few parts answer. */
  experts: boolean;
  /** It can guess its next words by itself (MTP). */
  drafts: boolean;
  /** Another kind of file: an add-on, or a model that turns text into numbers. */
  silent: boolean;
  /** The name of the only tensor in the file, when there is one alone. */
  lone?: string;
}

/** Whether it can lead a conversation with room for an agent. */
export function answers(header: Header): boolean {
  return !header.silent && (header.context === undefined || header.context >= MIN_CONTEXT);
}

/** Fills `into` from `position` and says how many bytes it got; 0 at the end of the file. */
export type ByteSource = (into: Uint8Array, position: number) => number;

const CHUNK = 64 * 1024;
/** The fields and list words that are looked at before the model's own words. Real files have some dozens; empty ones cost no bytes,
 * so `LIMIT` alone let millions through. */
const STEPS = 20_000;

class Reader {
  #source: ByteSource;
  #chunk: Buffer = Buffer.alloc(CHUNK);
  /** Where the chunk begins in the file, and how much of it is filled. */
  #from = 0;
  #filled = 0;
  #at = 0;
  #steps = 0;

  constructor(source: ByteSource) {
    this.#source = source;
  }
  /** The next bytes there are in the chunk, at least one; throws at the end of the file or of what is read of it. */
  #some(most: number): Buffer {
    if (this.#at >= this.#from + this.#filled) {
      this.#from = this.#at;
      this.#filled = this.#at >= LIMIT ? 0 : this.#source(this.#chunk.subarray(0, Math.min(CHUNK, LIMIT - this.#at)), this.#at);
      if (this.#filled === 0) throw new Error('unexpected end of a GGUF file');
    }
    const start = this.#at - this.#from;
    const some = this.#chunk.subarray(start, Math.min(this.#filled, start + most));
    this.#at += some.length;
    return some;
  }
  bytes(length: bigint): Buffer {
    if (length > BigInt(LIMIT - this.#at)) throw new Error('unexpected end of a GGUF file');
    const whole = Buffer.alloc(Number(length));
    for (let done = 0; done < whole.length; ) {
      const some = this.#some(whole.length - done);
      some.copy(whole, done);
      done += some.length;
    }
    return whole;
  }
  skip(length: bigint): void {
    if (length > BigInt(LIMIT - this.#at)) throw new Error('unexpected end of a GGUF file');
    for (let left = Number(length); left > 0; ) left -= this.#some(left).length;
  }
  /** One more field or word. */
  step(): void {
    if (++this.#steps > STEPS) throw new Error('invalid data in a GGUF file');
  }
  u32(): number {
    return this.bytes(4n).readUInt32LE();
  }
  u64(): bigint {
    return this.bytes(8n).readBigUInt64LE();
  }
  text(): string {
    return this.bytes(this.u64()).toString('utf8');
  }
}

type Value = { whole: bigint } | { text: string } | undefined;

const TEXT = 8;
const LIST = 9;

/** The bytes one plain value takes, by the format's own number for its kind. */
function width(kind: number): bigint {
  if (kind === 0 || kind === 1 || kind === 7) return 1n;
  if (kind === 2 || kind === 3) return 2n;
  if (kind >= 4 && kind <= 6) return 4n;
  if (kind >= 10 && kind <= 12) return 8n;
  throw new Error('invalid data in a GGUF file');
}

function value(reader: Reader, kind: number): Value {
  if (kind === 4) return { whole: BigInt(reader.u32()) };
  if (kind === 10) return { whole: reader.u64() };
  if (kind === TEXT) return { text: reader.text() };
  if (kind !== LIST) {
    reader.skip(width(kind));
    return undefined;
  }
  const of = reader.u32();
  const count = reader.u64();
  if (of === TEXT) {
    for (let i = 0n; i < count; i += 1n) {
      reader.step();
      reader.skip(reader.u64());
    }
  }
  else reader.skip(width(of) * count);
  return undefined;
}

export function read(source: ByteSource | Uint8Array): Header {
  const reader = new Reader(
    typeof source === 'function' ? source : (into, position) => {
      const part = source.subarray(position, position + into.length);
      into.set(part);
      return part.length;
    },
  );
  if (reader.bytes(4n).toString('latin1') !== 'GGUF') throw new Error('not a GGUF file');
  reader.u32();
  const tensors = reader.u64();
  const fields = reader.u64();
  const header: Header = { architecture: '', experts: false, drafts: false, silent: false };
  for (let i = 0n; i < fields; i += 1n) {
    reader.step();
    const key = reader.text();
    // The model's own words follow, megabytes of them.
    if (key.startsWith('tokenizer.')) return header;
    const found = value(reader, reader.u32());
    const own = key.startsWith(header.architecture) ? key.slice(header.architecture.length) : key;
    const whole = found !== undefined && 'whole' in found ? found.whole : undefined;
    const text = found !== undefined && 'text' in found ? found.text : undefined;
    if (key === 'general.architecture' && text !== undefined) {
      header.silent ||= text.includes('bert') || text === 'clip';
      header.architecture = text;
    } else if (key === 'general.type' && text !== undefined) {
      header.silent ||= text !== 'model';
    } else if (own === '.context_length' && whole !== undefined) {
      if (whole <= 0xffff_ffffn) header.context = Number(whole);
      else delete header.context;
    } else if (own === '.expert_count' && whole !== undefined) {
      header.experts = whole > 1n;
    } else if (own === '.nextn_predict_layers' && whole !== undefined) {
      header.drafts = whole > 0n;
    } else if (own === '.pooling_type') {
      header.silent = true;
    }
  }
  if (tensors === 1n) header.lone = reader.text();
  return header;
}

export function of(file: string): Header {
  const handle = openSync(file, 'r');
  try {
    return read((into, position) => readSync(handle, into, 0, into.length, position));
  } finally {
    closeSync(handle);
  }
}
