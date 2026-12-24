// contract-request: everything in this file belongs to other files of src/core (model.ts, nudge.ts, usage.ts) or to the
// contract. It is the minimum the core-a files need until those exist; delete it and re-point the imports then.
import { createHash } from 'node:crypto';

// ---- model.rs ----

export type Vendor = 'claude' | 'codex' | 'gemini' | 'local';
/** The declaration order of the Rust enum: how Rust sorts vendors. */
export const VENDOR_ORDER: readonly Vendor[] = ['claude', 'codex', 'gemini', 'local'];
export const RUNNABLE: readonly Vendor[] = ['claude', 'codex', 'gemini'];
export const vendorNamed = (name: string): Vendor | null => VENDOR_ORDER.find((v) => v === name) ?? null;
export const vendorDriver = (vendor: Vendor): Vendor => (vendor === 'local' ? 'claude' : vendor);

export type Role = 'user' | 'assistant';

export interface ToolUse {
  id: string;
  name: string;
  input: unknown;
  ok?: boolean | null;
  output?: string | null;
  declined?: boolean;
  parent?: string | null;
  detail?: { hash: string } | null;
}

export interface Message {
  role: Role;
  text: string;
  at: number;
  vendor?: Vendor | null;
  model?: string | null;
  tools?: ToolUse[] | null;
  wrapUp?: { recap: string; ask?: string | null; actions?: string[] } | null;
}

/** `Message::said`: the reply and its closing words, as another agent reads them. */
export function said(message: Message): string {
  const box = message.wrapUp;
  if (!box) return message.text;
  const words = box.ask != null ? `${box.recap}\n${box.ask} (${(box.actions ?? []).join(' / ')})` : box.recap;
  return `${message.text}\n\n${words}`.trim();
}

export interface Wake {
  why: string;
  pr?: number | null;
  checks?: string[];
}

export interface KitReport {
  ids: string[];
}

export interface Plan {
  steps: { files?: string[] }[];
}

export interface PaceNote {
  kind: string;
  vendor: Vendor;
}

// ---- Rust's text rules ----

/** Rust's `str` order (by UTF-8 bytes, so by code point), which differs from JavaScript's for astral characters. */
export function byCodePoint(a: string, b: string): number {
  const x = Array.from(a);
  const y = Array.from(b);
  for (let i = 0; i < x.length && i < y.length; i++) {
    const d = x[i].codePointAt(0)! - y[i].codePointAt(0)!;
    if (d !== 0) return d;
  }
  return x.length - y.length;
}

export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** serde's `value["key"]`: undefined when `value` is not an object or has no such field. */
export const field = (value: unknown, key: string): unknown => (isRecord(value) && Object.hasOwn(value, key) ? value[key] : undefined);

export const asText = (v: unknown): string | null => (typeof v === 'string' ? v : null);

/** serde's `Value::to_string`: compact, with object keys sorted. */
function sortedJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(sortedJson).join(',')}]`;
  if (!isRecord(value)) return JSON.stringify(value) ?? 'null';
  const keys = Object.keys(value).sort(byCodePoint);
  return `{${keys.map((k) => `${JSON.stringify(k)}:${sortedJson(value[k])}`).join(',')}}`;
}

export const inputHash = (input: unknown): string => createHash('sha256').update(sortedJson(input)).digest('hex');

// ---- nudge.rs ----

const SOURCE =
  'rs ts tsx js jsx mjs cjs py go java kt cs c h cpp hpp swift html htm css scss sass less vue svelte astro php rb'.split(' ');

export function isSource(path: string): boolean {
  const dot = path.lastIndexOf('.');
  return dot >= 0 && SOURCE.includes(path.slice(dot + 1).toLowerCase());
}

export function program(word: string): string {
  const name = word.split(/[/\\]/).at(-1)!.toLowerCase();
  return name.replace(/\.(exe|cmd|bat|ps1)$/, '');
}

/** A reduced `nudge::segments`: no heredocs or redirect rules. Null on syntax it does not read. */
export function segments(line: string): string[][] | null {
  const all: string[][] = [];
  let words: string[] = [];
  let word = '';
  let started = false;
  let quote = '';
  const endWord = () => {
    if (started) words.push(word);
    word = '';
    started = false;
  };
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === quote) quote = '';
      else word += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      started = true;
    } else if (c === '`' || c === '(' || c === ')' || line.startsWith('<<', i)) {
      return null;
    } else if (';|&\n'.includes(c)) {
      endWord();
      if (words.length) all.push(words);
      words = [];
    } else if (/\s/.test(c)) {
      endWord();
    } else {
      word += c;
      started = true;
    }
  }
  if (quote) return null;
  endWord();
  if (words.length) all.push(words);
  return all;
}

export function command(tool: ToolUse): string | null {
  if (tool.name === 'Bash' || tool.name === 'PowerShell') return asText(field(tool.input, 'command'));
  if (tool.name === 'commandExecution') return asText(tool.input) ?? asText(field(tool.input, 'command'));
  return null;
}

export function nativePowershell(tool: ToolUse): string | null {
  if (tool.name !== 'commandExecution') return null;
  const line = command(tool)?.trim();
  if (line === undefined) return null;
  const quoted = line.endsWith("'") ? line.indexOf(" '") : -1;
  const outer = segments(quoted >= 0 ? line.slice(0, quoted) : line);
  if (outer?.length !== 1) return null;
  const words = outer[0];
  const script = quoted >= 0 ? line.slice(quoted + 2, -1) : words.pop();
  const [shell, ...options] = words;
  const flag = options.pop()?.toLowerCase();
  if (script === undefined || !['pwsh', 'powershell'].includes(program(shell ?? '')) || (flag !== '-command' && flag !== '-c')) return null;
  for (let i = 0; i < options.length; i++) {
    const option = options[i].toLowerCase();
    if (option === '-executionpolicy' && i + 1 < options.length) i++;
    else if (!['-noprofile', '-nologo', '-noninteractive'].includes(option)) return null;
  }
  return script;
}

export function edited(tool: ToolUse): string[] {
  const paths = (list: unknown[]) => list.flatMap((c) => asText(field(c, 'path')) ?? []);
  if (tool.name === 'Edit' || tool.name === 'Write' || tool.name === 'MultiEdit') {
    const path = asText(field(tool.input, 'file_path'));
    return path === null ? [] : [path];
  }
  if (tool.name !== 'fileChange') return [];
  if (Array.isArray(tool.input)) return paths(tool.input);
  return isRecord(tool.input) ? Object.keys(tool.input).sort(byCodePoint) : [];
}

// ---- usage.rs ----

export type UsagePart =
  | 'main' | 'router' | 'clarify' | 'title' | 'plan' | 'compact' | 'review' | 'helper'
  | 'secondOpinion' | 'aside' | 'creativeJudge' | 'recovery' | 'lesson' | 'watcher';
export const USAGE_PARTS: readonly UsagePart[] = [
  'main', 'router', 'clarify', 'title', 'plan', 'compact', 'review', 'helper', 'secondOpinion', 'aside', 'creativeJudge', 'recovery', 'lesson', 'watcher',
];
export interface PartTotals {
  calls: number;
  apiValueUsd: number;
  unmetered: number;
}

export const cacheShare = (input: number, read: number): number | null => (input > 0 ? read / input : null);

/** [model prefix, input, cache read, cache write, one-hour write, output] in US$ per million tokens. */
const PRICES: [string, number, number, number, number, number][] = [
  ['gpt-6-astra', 10, 1, 12.5, 12.5, 50],
  ['gpt-6.3-astra', 8, 0.4, 10, 10, 40],
  ['gpt-6.2-astra', 8, 0.4, 10, 10, 40],
  ['gpt-6.2-sol', 2, 0.1, 2.5, 2.5, 10],
  ['gpt-6.1-sol', 2, 0.1, 2.5, 2.5, 10],
  ['gpt-6.1-terra', 1, 0.05, 1.25, 1.25, 5],
  ['gpt-6-luna', 0.1, 0.01, 0.125, 0.125, 0.5],
  ['claude-fable-5-2', 8, 0.2, 10, 16, 40],
  ['claude-opus-5-6', 4, 0.2, 5, 8, 20],
  ['claude-sonnet-5-6', 2, 0.1, 2.5, 4, 10],
  ['claude-opus-5-5', 4, 0.2, 5, 8, 20],
  ['claude-sonnet-5-5', 2, 0.1, 2.5, 4, 10],
  ['claude-haiku-5-5', 0.1, 0.01, 0.125, 0.2, 0.5],
  ['gemini-4-carbon', 4, 0.2, 4, 4, 20],
  ['gemini-4-neon', 3, 0.15, 3, 3, 15],
  ['gemini-helium', 1.5, 0.075, 1.5, 1.5, 7.5],
  ['gemini-4-hydrogen', 1.5, 0.075, 1.5, 1.5, 7.5],
];

export function apiPriceForPrompt(model: string, input: number, output: number, read: number, write: number, write1h: number, prompt: number): number | null {
  const found = PRICES.find(([prefix]) => model.startsWith(prefix));
  if (!found) return null;
  let [, base, hit, creation, hour, answer] = found;
  if (model.startsWith('claude-haiku-5-5') && prompt > 100_000) [base, hit, creation, hour, answer] = [0.5, 0.05, 0.625, 1, 2.5];
  if (model.startsWith('gpt-6') && prompt > 272_000) {
    base *= 2;
    hit *= 2;
    creation *= 2;
    hour *= 2;
    answer *= 1.5;
  }
  const fresh = input - (read + write);
  const short = write - write1h;
  if (fresh < 0 || short < 0 || (input === 0 && output === 0)) return null;
  return (fresh * base + read * hit + short * creation + write1h * hour + output * answer) / 1e6;
}

export const apiPrice = (model: string, input: number, output: number, read: number, write: number, write1h: number): number | null =>
  apiPriceForPrompt(model, input, output, read, write, write1h, input);
