// Small typed visual answers. Invalid source remains an ordinary Markdown code block.
import { createHash } from 'node:crypto';
import { decode } from '../shared/codec/json.ts';
import { pieceData } from '../shared/codec/model.ts';
import type { Conversation, Message, PieceData, SavedValue, VisualPiece } from '../shared/model.ts';
import type { PieceValue } from '../shared/pieces.ts';
import { fences } from '../lib/markdown.ts';
import { charCount as count, trim } from '../lib/text.ts';

const ITEMS = 12;
const SOURCE_BYTES = 8192;

const said = (s: string, limit: number): boolean =>
  trim(s) !== '' && count(s) <= limit && s.isWellFormed() && !/[^\P{Cc}\n\t]/u.test(s);
const counted = (n: number): boolean => n >= 1 && n <= ITEMS;
const bounded = (n: number, limit: number): boolean => Number.isFinite(n) && Math.abs(n) <= limit;

function validBody(data: PieceData): boolean {
  switch (data.type) {
    case 'number':
      return counted(data.items.length) && data.items.every((i) => said(i.label, 120) && said(i.value, 500));
    case 'table':
      return (
        data.columns.length >= 1 &&
        data.columns.length <= 6 &&
        data.columns.every((c) => said(c, 120)) &&
        counted(data.rows.length) &&
        data.rows.every((row) => row.length === data.columns.length && row.every((cell) => said(cell, 500)))
      );
    case 'chart':
      return counted(data.items.length) && data.items.every((i) => said(i.label, 120) && bounded(i.value, 1e12));
    case 'calculation': {
      const { label, min, max, step, value, expression } = data;
      return (
        said(label, 120) &&
        bounded(min, 1e6) &&
        bounded(max, 1e6) &&
        min < max &&
        Number.isFinite(step) &&
        step > 0 &&
        step <= max - min &&
        (max - min) / step <= 10000 &&
        accepts(data, value) &&
        [min, value, max].every((x) => evaluate(expression, x) !== null)
      );
    }
    case 'checklist':
    case 'steps':
      return counted(data.items.length) && data.items.every((i) => said(i, 500));
    case 'tabs':
    case 'timeline':
      return counted(data.items.length) && data.items.every((i) => said(i.label, 120) && said(i.text, 500));
    case 'form':
      return counted(data.options.length) && data.options.every((o) => said(o, 500));
    case 'notice':
      return said(data.text, 500);
  }
}

/** `PieceData::parse`: a piece from its source, or null when it is not exactly one. */
export function parsePiece(source: string): PieceData | null {
  if (Buffer.byteLength(source) > SOURCE_BYTES) return null;
  let data: PieceData;
  try {
    data = decode(pieceData, source);
  } catch {
    return null;
  }
  return validBody(data) && said(data.title, 120) ? data : null;
}

export function defaultValue(data: PieceData): PieceValue {
  switch (data.type) {
    case 'checklist':
      return data.items.map(() => false);
    case 'calculation':
      return data.value;
    case 'tabs':
    case 'steps':
    case 'form':
      return 0;
    default:
      return null;
  }
}

const isIndex = (value: unknown, length: number): boolean => Number.isInteger(value) && (value as number) >= 0 && (value as number) < length;

export function accepts(data: PieceData, value: unknown): boolean {
  switch (data.type) {
    case 'checklist':
      return Array.isArray(value) && value.length === data.items.length && value.every((v) => typeof v === 'boolean');
    case 'calculation': {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < data.min || value > data.max) return false;
      const increments = (value - data.min) / data.step;
      return Math.abs(increments - Math.round(increments)) <= 1e-7;
    }
    case 'tabs':
    case 'steps':
      return isIndex(value, data.items.length);
    case 'form':
      return isIndex(value, data.options.length);
    default:
      return false;
  }
}

/** A detected piece with the digest of its source, which only this file and `saveValue` use. */
type Detected = VisualPiece & { source: string };

/** The text between the fences as a Markdown reader hands it over: `\n` alone, without the indent of the opening line. */
function inside(raw: string, indent: number): string {
  const strip = new RegExp(`^ {0,${indent}}`);
  return raw.replace(/\r\n?/g, '\n').split('\n').slice(1, -1).map((line) => `${line.replace(strip, '')}\n`).join('');
}

function detected(message: Message, saved: readonly SavedValue[]): Detected[] {
  // Most answers hold none, and the reading of a long one is not free.
  if (message.role !== 'assistant' || !message.text.includes('piece')) return [];
  const bytes = Buffer.from(message.text);
  const result: Detected[] = [];
  let block = 0;
  let [read, units] = [0, 0];
  /** The place in the message of a byte of it, asked in order. */
  const unitAt = (at: number): number => {
    units += bytes.toString('utf8', read, at).length;
    read = at;
    return units;
  };
  for (const { start, end, top, closed, info } of fences(bytes)) {
    if (info.replace(/\\(?=[!-/:-@[-`{-~])/g, '') !== 'faber-piece') continue;
    const ordinal = block++;
    if (!top || !closed) continue;
    const indent = start - 1 - bytes.lastIndexOf(0x0a, start - 1);
    const source = end - start > SOURCE_BYTES * 2 ? '' : inside(bytes.toString('utf8', start, end), start === 0 ? 0 : indent);
    const data = parsePiece(source);
    if (data === null) continue;
    const digest = createHash('sha256').update(source).digest('hex');
    const kept = saved.find(
      (e) => e.messageId === message.id && e.block === ordinal && e.source === digest && accepts(data, e.value),
    );
    result.push({
      messageId: message.id,
      block: ordinal,
      start: unitAt(start),
      end: unitAt(end),
      data,
      value: kept ? (kept.value as PieceValue) : defaultValue(data),
      source: digest,
    });
    if (result.length === ITEMS) break;
  }
  return result;
}

/** Detection is independent of which CLI supplied the assistant message. */
export function detect(message: Message, saved: readonly SavedValue[]): VisualPiece[] {
  return detected(message, saved).map(({ source: _, ...piece }) => piece);
}

/** Prepares a bounded, validated update and answers the error's key when it is refused. The caller persists it. */
export function saveValue(conversation: Conversation, messageId: string, block: number, value: unknown): 'error.messageGone' | null {
  const message = conversation.messages.find((m) => m.id === messageId);
  const pieces = message ? detected(message, []) : [];
  const piece = pieces.find((p) => p.block === block);
  if (!piece || !accepts(piece.data, value)) return 'error.messageGone';
  const present = new Set(conversation.messages.map((m) => m.id));
  const kept = (conversation.pieceValues ?? []).filter(
    (e) =>
      present.has(e.messageId) &&
      (e.messageId !== messageId || pieces.some((p) => p.block === e.block && p.source === e.source)) &&
      !(e.messageId === messageId && e.block === block),
  );
  kept.push({ messageId, block, source: piece.source, value });
  conversation.pieceValues = kept;
  return null;
}

/** Decimal literals, x, unary +/- and arithmetic only; no names, calls or runtime execution. */
export function evaluate(expression: string, x: number): number | null {
  if (Buffer.byteLength(expression) > 128 || !bounded(x, 1e6)) return null;
  let at = 0;
  let tokens = 0;
  const space = (): void => {
    while (at < expression.length && ' \t\n\f\r'.includes(expression[at] as string)) at++;
  };
  const token = (): boolean => ++tokens <= 64;
  const limited = (n: number): number | null => (bounded(n, 1e12) ? n : null);
  const chain = (next: (depth: number) => number | null, ops: string, depth: number): number | null => {
    let value = next(depth);
    while (value !== null) {
      space();
      const op = expression[at];
      if (op === undefined || !ops.includes(op)) break;
      at++;
      if (!token()) return null;
      const right = next(depth);
      if (right === null) return null;
      value = limited(op === '+' ? value + right : op === '-' ? value - right : op === '*' ? value * right : value / right);
    }
    return value;
  };
  const sum = (depth: number): number | null => chain(product, '+-', depth);
  const product = (depth: number): number | null => chain(atom, '*/', depth);
  const atom = (depth: number): number | null => {
    if (depth > 16) return null;
    space();
    if (!token()) return null;
    const first = expression[at];
    if (first === undefined) return null;
    at++;
    let value: number | null = null;
    if (first === '+') {
      value = atom(depth + 1);
    } else if (first === '-') {
      const inner = atom(depth + 1);
      value = inner === null ? null : -inner;
    } else if (first === 'x') {
      value = x;
    } else if (first === '(') {
      value = sum(depth + 1);
      if (value === null) return null;
      space();
      if (expression[at] !== ')') return null;
      at++;
      if (!token()) return null;
    } else if (/[0-9.]/.test(first)) {
      const start = at - 1;
      while (/[0-9.]/.test(expression[at] ?? '')) at++;
      value = Number(expression.slice(start, at));
    }
    return value === null ? null : limited(value);
  };
  const value = sum(0);
  space();
  return at === expression.length ? value : null;
}
