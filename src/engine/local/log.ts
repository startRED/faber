// What the engine of the models on this PC writes in its log, line by line, read for the line under a reply that waits.
import type { LocalState } from '../../shared/engine.ts';

export interface Said {
  readonly state: LocalState;
  /** How much of the conversation it has read, from 0 to 1. */
  readonly progress?: number;
  /** Tokens a second. */
  readonly speed?: number;
}
const said = (state: LocalState, progress?: number, speed?: number): Said => ({ state, ...(progress !== undefined && { progress }), ...(speed !== undefined && { speed }) });

/** The number a text begins with, spaces first; undefined when its first word is no plain number. */
const numberOf = (text: string | undefined): number | undefined => {
  const word = /^\s*(\S+)/.exec(text ?? '')?.[1]?.replace(/(?<!,),+$/, '') ?? '';
  return /^\d+(\.\d+)?$/.test(word) ? Number(word) : undefined;
};
const after = (line: string, name: string): number | undefined => {
  const at = line.indexOf(name);
  return at < 0 ? undefined : numberOf(line.slice(at + name.length));
};

/** What a line says it is doing now; undefined for the lines that say nothing about it. */
export function stateOf(line: string): Said | undefined {
  if (line.includes('prompt processing')) return said('reading', after(line, 'progress ='), line.includes('/') ? numberOf(line.slice(line.lastIndexOf('/') + 1)) : undefined);
  if (line.includes('n_gen =')) return said('writing', undefined, after(line, 'tg_3s =') ?? after(line, 'tg ='));
  if (line.includes('loading model')) return said('loading');
  if (line.includes('model loaded') || line.includes('stop processing')) return said('ready');
  return line.includes('entering sleeping state') ? said('off') : undefined;
}

/** The speed a finished step ended with, and whether it read or wrote. A step of a few tokens says nothing about it. */
export function speedOf(line: string): { readonly state: 'reading' | 'writing'; readonly speed: number } | undefined {
  const reads = line.includes('prompt eval time =');
  const mark = reads ? 'prompt eval time =' : ' eval time =';
  if (!line.includes(mark)) return undefined;
  const words = line.slice(line.indexOf(mark) + mark.length);
  const tokens = after(words, '/');
  const speed = words.includes(',') ? numberOf(words.slice(words.lastIndexOf(',') + 1)) : undefined;
  if (tokens === undefined || speed === undefined || tokens < (reads ? 128 : 16)) return undefined;
  return { state: reads ? 'reading' : 'writing', speed };
}
