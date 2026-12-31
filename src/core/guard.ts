// What Faber notices in a request's own edits, read from the edit steps' inputs and the commands the agent ran, with no
// process or model call: a test turned off or weakened, a test file deleted, a stub left in code, files changed outside the
// plan. These are facts shown with a done conclusion, never a block.
import { of as changeOf, type ChangedLine } from './change.ts';
import type { Plan, ToolUse } from '../shared/model.ts';
import { asText, field, isRecord } from '../lib/json.ts';
import { command, edited, isSource, nativePowershell, program, segments } from './nudge.ts';
import { byCodePoint } from '../lib/text.ts';

/** One thing Faber noticed. `file` is the path as the agent's tool named it, shortened to the project for the screen. */
export type Fact =
  /** A test was turned off (a skip or ignore mark) or the others were turned off by focusing one (`only`). */
  | { kind: 'skipped'; file: string }
  /** A test file lost assertions: more removed than added. */
  | { kind: 'weakened'; file: string; removed: number }
  | { kind: 'deleted'; file: string }
  /** Code that still says it is not written. */
  | { kind: 'stub'; file: string }
  /** Files changed that no plan step named and the request did not mention. */
  | { kind: 'outside'; files: string[]; count: number };

/** The files the fact is about, for "the agent already explained it". */
export const files = (fact: Fact): string[] => (fact.kind === 'outside' ? fact.files : [fact.file]);

/** The fact in the words the agent reads with a refused conclusion. */
export function told(fact: Fact): string {
  switch (fact.kind) {
    case 'skipped':
      return `a test was turned off in ${fact.file}`;
    case 'weakened':
      return `${fact.file} lost ${fact.removed} assertions`;
    case 'deleted':
      return `the test file ${fact.file} was deleted`;
    case 'stub':
      return `${fact.file} still has code marked not implemented`;
    case 'outside':
      return `${fact.count} changed files are outside the plan and the request: ${fact.files.join(', ')}`;
  }
}

/** At most this many files are named in one `outside` fact, and this many facts are kept. */
const NAMED = 5;
const KEPT = 8;

/** A test file by the usual conventions of JavaScript, Python, Go, Rust, Java and Ruby. */
export function isTest(path: string): boolean {
  const p = path.replaceAll('\\', '/').toLowerCase();
  const name = p.slice(p.lastIndexOf('/') + 1);
  const dot = name.indexOf('.');
  const stem = dot < 0 ? name : name.slice(0, dot);
  return (
    ['/test/', '/tests/', '/__tests__/', '/spec/', '/e2e/'].some((d) => `/${p}`.includes(d)) ||
    ['.test.', '.spec.', '_test.', '_tests.', '_spec.'].some((m) => name.includes(m)) ||
    stem.startsWith('test_') ||
    stem === 'tests' ||
    (stem.endsWith('test') && name.endsWith('.java'))
  );
}

const MARKS = [
  '#[ignore', 'it.skip(', 'test.skip(', 'describe.skip(', 'context.skip(', 'it.only(', 'test.only(', 'describe.only(',
  '@pytest.mark.skip', '@unittest.skip', 'pytest.skip(', '@disabled', '@ignore', 't.skip(', 'this.skip()',
];

/** A mark that turns a test off, or turns the others off by running one alone. */
function skips(line: string): boolean {
  const l = line.trim().toLowerCase();
  return (
    MARKS.some((m) => l.startsWith(m) || l.includes(` ${m}`) || l.includes(`(${m}`)) || ['xit(', 'xdescribe(', 'xtest('].some((m) => l.startsWith(m))
  );
}

const has = (line: string, marks: string[]): boolean => {
  const l = line.toLowerCase();
  return marks.some((m) => l.includes(m));
};
const asserts = (line: string): boolean => has(line, ['assert', 'expect(', '.should', 't.error', 't.fatal', 'require.', 'tobe(', 'toequal(']);
const stub = (line: string): boolean => has(line, ['todo!(', 'unimplemented!(', 'notimplementederror', 'not implemented', 'notimplementedexception']);

/** Codex's changes as [path, change] pairs, a list or keyed by path. */
function changes(input: unknown): [string, unknown][] {
  if (Array.isArray(input)) return input.flatMap((c): [string, unknown][] => (typeof field(c, 'path') === 'string' ? [[field(c, 'path') as string, c]] : []));
  return isRecord(input) ? Object.keys(input).sort(byCodePoint).map((path): [string, unknown] => [path, input[path]]) : [];
}

/** The edit tools' changed lines per file, in order. */
function changedLines(tool: ToolUse): [string, ChangedLine[]][] {
  const paths = edited(tool);
  if (paths.length === 1) {
    const change = changeOf(tool.name, tool.input);
    return change && paths[0] !== undefined ? [[paths[0], change.lines]] : [];
  }
  // Codex: one change per path, each read on its own.
  return changes(tool.input).flatMap(([path, v]): [string, ChangedLine[]][] => {
    const change = changeOf('fileChange', [v]);
    return change ? [[path, change.lines]] : [];
  });
}

/** Test paths a command deletes. */
export const deletedByCommand = (tool: ToolUse): string[] => removedByCommand(tool).filter(isTest);

/** Paths a command deletes: `rm`, `del`, `git rm`, `Remove-Item`, `unlink`. */
export function removedByCommand(tool: ToolUse): string[] {
  const line = command(tool);
  if (line === null) return [];
  return (segments(nativePowershell(tool) ?? line) ?? []).flatMap((words) => {
    const [first, ...rest] = words;
    if (first === undefined) return [];
    const prog = program(first);
    let args: string[];
    if (['rm', 'del', 'erase', 'unlink', 'remove-item', 'ri'].includes(prog)) args = rest;
    else if (prog === 'git' && rest[0] === 'rm') args = rest.slice(1);
    else return [];
    return args.filter((a) => !a.startsWith('-'));
  });
}

/** Codex's deletions of tests. */
const deletedByChange = (tool: ToolUse): string[] => removedByChange(tool).filter(isTest);

/** Codex's deletions: a change whose kind is delete. */
export function removedByChange(tool: ToolUse): string[] {
  if (tool.name !== 'fileChange') return [];
  const gone = (v: unknown) =>
    field(v, 'delete') !== undefined || [field(v, 'type'), field(v, 'kind'), field(field(v, 'kind'), 'type')].some((k) => asText(k) === 'delete');
  return changes(tool.input).filter(([, v]) => gone(v)).map(([path]) => path);
}

/** Whether Codex made this file with the change. */
export function addedByChange(tool: ToolUse, path: string): boolean {
  if (tool.name !== 'fileChange') return false;
  const change = changes(tool.input).find(([p]) => p === path)?.[1];
  return field(change, 'add') !== undefined || [field(change, 'type'), field(change, 'kind'), field(field(change, 'kind'), 'type')].some((k) => asText(k) === 'add');
}

export const norm = (path: string): string => path.replaceAll('\\', '/').replace(/^(\.\/)+/, '').toLowerCase();

/** Whether a changed path is one a plan step named: the same file, or inside a named folder. */
function named(changed: string, listed: string): boolean {
  const c = norm(changed);
  const l = norm(listed);
  return l !== '' && (c === l || c.endsWith(`/${l}`) || (l.endsWith('/') && (c.startsWith(l) || c.includes(`/${l}`))));
}

/** The path as the person knows it: the part after the working folder, else as written. */
export function short(path: string, root: string): string {
  const p = path.replaceAll('\\', '/');
  const r = root.replaceAll('\\', '/').replace(/(?<!\/)\/+$/, '');
  const rest = p.startsWith(r) ? p.slice(r.length).replace(/^\/+/, '') : '';
  return rest || p;
}

/**
 * What Faber noticed in a request's tools, in order. `request` is the person's message, `root` the working folder, `scratch`
 * the files the request made and took away again: a try-out the agent cleaned up is no lost test.
 */
export function facts(tools: readonly ToolUse[], request: string, plan: Plan | null, root: string, scratch: ReadonlySet<string> = new Set()): Fact[] {
  const out: Fact[] = [];
  const weakened = new Map<string, number>();
  // Markers count net of later edits: a skip or stub added then removed again before the end is no fact.
  const marks = new Map<string, { file: string; kind: 'skipped' | 'stub'; net: number }>();
  const mark = (file: string, kind: 'skipped' | 'stub', n: number) => {
    const key = JSON.stringify([file, kind]);
    const found = marks.get(key);
    if (found) found.net += n;
    else marks.set(key, { file, kind, net: n });
  };
  const changed = new Set<string>();
  const deleted = new Set<string>();
  for (const tool of tools) {
    if (tool.declined || tool.ok === false) continue;
    for (const path of edited(tool)) changed.add(path);
    for (const [path, lines] of changedLines(tool)) {
      const file = short(path, root);
      const net = (is: (text: string) => boolean) => lines.filter((l) => is(l.text)).reduce((n, l) => n + (l.added ? 1 : -1), 0);
      mark(file, 'skipped', net(skips));
      if (isTest(path)) weakened.set(file, (weakened.get(file) ?? 0) - net(asserts));
      else if (isSource(path)) mark(file, 'stub', net(stub));
    }
    for (const path of [...deletedByCommand(tool), ...deletedByChange(tool)]) deleted.add(short(path, root));
  }
  for (const file of deleted) if (!scratch.has(norm(file))) out.push({ kind: 'deleted', file });
  for (const { file, kind, net } of marks.values()) if (net > 0) out.push({ kind, file });
  for (const [file, removed] of weakened) if (removed > 0) out.push({ kind: 'weakened', file, removed });
  const listed = plan?.steps.flatMap((s) => s.files ?? []) ?? [];
  if (listed.length > 0) {
    const asked = norm(request);
    const outside = [...changed]
      .map((p) => short(p, root))
      .filter((p) => !norm(p).startsWith('.faber/'))
      .filter((p) => !listed.some((l) => named(p, l)))
      .filter((p) => !asked.includes(norm(p)) && !asked.includes(norm(p.slice(p.lastIndexOf('/') + 1))));
    if (outside.length > 0) out.push({ kind: 'outside', files: outside.slice(0, NAMED), count: outside.length });
  }
  return out.slice(0, KEPT);
}
