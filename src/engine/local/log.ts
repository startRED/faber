// What the engine of the models on this PC writes in its log, line by line, read for the line under a reply that waits.
import type { LocalState } from '../../shared/engine.ts';

export interface Said {
  readonly state: LocalState;
  /** How much of the conversation it has read, from 0 to 1. */
  readonly progress?: number;
  /** Tokens a second. */
  readonly speed?: number;
  /** How fast a whole reply was read and written, from an engine that says both at its end. */
  readonly read?: number;
  readonly write?: number;
  /** A new process does the work. */
  readonly again?: true;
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

/** The same from Basalt's lines (0.12.0): `[server] s1 read  pp=2048/9000 410t/s 5s`. */
function basaltOf(line: string): Said | undefined {
  const read = /^\[server\] s\S+ read +pp=(\d+)(?:\/(\d+))?(?: (\d+)t\/s)?/.exec(line);
  if (read) return said('reading', read[2] ? Number(read[1]) / Number(read[2]) : undefined, read[3] ? Number(read[3]) : undefined);
  if (line.startsWith('[server] live |')) return said('writing', undefined, numberOf(/ tg=\S+ (\d+\.\d+)t\/s/.exec(line)?.[1]));
  if (/^\[server\] s\S+ done /.test(line)) {
    const [pp, tg] = [/ pp=\S+ [\d.]+s (\d+)t\/s/.exec(line)?.[1], / tg=(\d+) ([\d.]+)t\/s/.exec(line)];
    return { state: 'ready', ...(pp && { read: Number(pp) }), ...(tg && Number(tg[1]) >= 16 && { write: Number(tg[2]) }) };
  }
  if (line.startsWith('[server] engine running again')) return { state: 'ready', again: true };
  return line.startsWith('[server] model unloaded') ? said('off') : undefined;
}

/** Whether Basalt refused a request because other programs took this PC's memory since the model was loaded. */
export const outOfMemory = (line: string): boolean => /^\[server\] error: engine reported RAM (critical|low) /.test(line);

/** Whether the last words of Basalt say that it found no memory to load the model in: other programs have it, whatever the settings are. */
export const noRoomToLoad = (tail: string): boolean => tail.includes('RAM ran out loading');

/** What a line says it is doing now; undefined for the lines that say nothing about it. */
export function stateOf(line: string): Said | undefined {
  if (line.startsWith('[server] ')) return basaltOf(line);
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
