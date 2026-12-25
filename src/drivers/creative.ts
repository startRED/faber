// Bounded, blind creative comparisons: the judge reads two drafts as A and B and never learns whose they are. No CLI starts here.
import { isRecord } from '../lib/json.ts';
import { byteLength, isBlank } from '../lib/text.ts';

const LIMITS = { request: 8192, rubric: 4096, first: 65_536, second: 65_536 } as const;
export type Request = Readonly<Record<keyof typeof LIMITS, string>>;
export interface Score {
  readonly a: number;
  readonly b: number;
  readonly reason: string;
}
/** Numbers refer to the original drafts; the reason keeps the labels the judge saw. */
export interface Revealed {
  readonly first: number;
  readonly second: number;
  readonly a_is: 'first' | 'second';
  readonly reason: string;
}

/** Exactly these fields, none blank and none over its size in bytes; else null. */
export const parseRequest = (input: unknown): Request | null => {
  if (!isRecord(input) || Object.keys(input).length !== 4) return null;
  const text = (key: keyof typeof LIMITS): string | null => {
    const value = Object.hasOwn(input, key) ? input[key] : undefined;
    return typeof value === 'string' && !isBlank(value) && byteLength(value) <= LIMITS[key] ? value : null;
  };
  const [request, rubric, first, second] = [text('request'), text('rubric'), text('first'), text('second')];
  return request === null || rubric === null || first === null || second === null ? null : { request, rubric, first, second };
};
export const prompt = ({ request, rubric, first, second }: Request, swapped: boolean): string =>
  JSON.stringify({ A: swapped ? second : first, B: swapped ? first : second, request, rubric });

const mark = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 10;
/** The judge's answer, which is one JSON object and nothing else; null when it is not. */
export const parseScore = (text: string): Score | null => {
  if (byteLength(text) > 4096) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(value) || Object.keys(value).length !== 3) return null;
  // JSON.parse collapses repeated keys and loses the spelling of numbers.
  const syntax = text.replace(/"(?:[^"\\]|\\.)*"/g, '');
  if (syntax.split(':').length !== 4 || /[.eE]/.test(syntax)) return null;
  const { a, b, reason } = value;
  return mark(a) && mark(b) && typeof reason === 'string' && !isBlank(reason) && byteLength(reason) <= 2000 ? { a, b, reason } : null;
};
export const reveal = ({ a, b, reason }: Score, swapped: boolean): Revealed =>
  swapped ? { first: b, second: a, a_is: 'second', reason } : { first: a, second: b, a_is: 'first', reason };
