// How large a step of a plan is: a pure reading of the request, with the links on the way looked up by `planProbe`.
import { byteLength } from '../../lib/text.ts';
import type { PlanSize } from '../../shared/model.ts';
import type { Trouble } from './disk.ts';
import { isFile } from './disk.ts';
import { WINDOWS, join, parts, spelled, type Part } from './path.ts';
import { absolute, credentialPiece, folded, inside, onDriveOf, resolve, secret, withoutDevice } from './places.ts';
import { asciiLower, bare, commandLine, field, has, textField, trimEndOf, trimStartOf } from './text.ts';
import { PLAN_FILES, PLAN_SHELLS, programOf, words } from './words.ts';

export type Why = 'outside' | 'credentials' | 'data' | 'unknown' | 'publish' | 'delete';
export type Demand = readonly [size: PlanSize, why: Why | null];
const RANK: Record<PlanSize, number> = { small: 0, normal: 1, risky: 2 };
const SMALL: Demand = ['small', null];
const risky = (why: Why): Demand => ['risky', why];
const higher = (a: Demand, b: Demand): Demand => (RANK[b[0]] > RANK[a[0]] ? b : a);

const DELETES: readonly string[] = ['rm', 'rmdir', 'unlink', 'remove-item', 'del'];
const PLAIN_READS: readonly string[] = ['cat', 'type', 'get-content', 'ls', 'pwd', 'rg', 'grep', 'head', 'tail'];
const PUBLISHES: readonly string[] = ['push', 'release', 'publish', 'reset', 'clean', 'rebase'];
const PACKAGERS: readonly string[] = ['npm', 'pnpm', 'yarn', 'cargo', 'dotnet'];
const SENDS: readonly string[] = ['curl', 'wget', 'scp', 'rsync'];
const FILE_TOOLS: readonly string[] = ['Read', 'Glob', 'Grep', 'LS', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit'];
const WRITERS: readonly string[] = ['Write', 'Edit', 'MultiEdit', 'NotebookEdit'];
const SEARCHES: readonly string[] = ['Glob', 'Grep', 'LS'];

const hasDrive = (path: string): boolean => /^[^]:/.test(path);
const filePath = (input: unknown): string | null => textField(input, 'file_path') ?? textField(input, 'path') ?? textField(input, 'notebook_path');
const inGit = (path: string): boolean => path.split('/').some((part) => asciiLower(part) === '.git');
/** The changes of a request that edits files, or null when it lists none. */
const changesOf = (input: unknown): unknown[] | null => {
  const changes = has(input, 'changes') ? field(input, 'changes') : input;
  return Array.isArray(changes) ? (changes as unknown[]) : null;
};
const changeKind = (change: unknown): string | null => textField(change, 'kind') ?? textField(field(change, 'kind'), 'type');

/** The spelling two places of a plan are compared in: no trailing slash but a root's. */
function plain(path: string): string {
  const device = withoutDevice(path.replaceAll('\\', '/'));
  const text = WINDOWS ? device.toLowerCase() : device;
  const cut = trimEndOf(text, '/');
  if (cut === text) return text;
  return cut === '' || (cut.endsWith(':') && byteLength(cut) === 2) ? `${cut}/` : cut;
}
function from(cwd: string, raw: string): string {
  const text = onDriveOf(cwd, plain(raw));
  if (!absolute(text)) return plain(resolve(cwd, text));
  const place = folded(text);
  if (place === '') return '/';
  return plain(place.endsWith(':') ? `${place}/` : text.startsWith('//') ? `/${place}` : place);
}

/** A spelling whose place only the disk or a shell knows. */
function unsure(raw: string, place: string, root: string, windows: boolean): boolean {
  const oddColon = raw.includes(':') && !(/^[A-Za-z]:[\\/]/.test(raw) && !raw.includes(':', 2));
  return (
    raw.includes('::') ||
    raw.startsWith('\\') ||
    raw.startsWith('//') ||
    (hasDrive(root) && raw.startsWith('/')) ||
    (windows && raw.split(/[\\/]/).some((part) => part !== '.' && part !== '..' && part !== bare(part))) ||
    oddColon ||
    place.includes('~') ||
    /^\/[A-Za-z]\//.test(raw) ||
    raw.startsWith('/cygdrive/')
  );
}

export interface Boundary {
  root: string;
  cwd: string;
  /** Faber's data folders, and the places that hold credentials. */
  data: readonly string[];
  credentials: readonly string[];
  /** Whether the work happens in a copy Faber made. */
  inCopy: boolean;
  tool: string;
  input: unknown;
  /** Whether admission found a link on the way. */
  throughLink: boolean;
}

/** Pure risk classification using link facts from admission, not a sandbox or an execution hook. */
export function planBoundary(asked: Boundary): Demand {
  const { tool, input } = asked;
  if (asked.throughLink) return risky('outside');
  const windows = WINDOWS || hasDrive(asked.root) || hasDrive(asked.cwd);
  const start = textField(input, 'cwd') ?? asked.cwd;
  if (!windows && [asked.root, asked.cwd, start].some((raw) => raw.includes('\\'))) return risky('outside');
  const root = plain(asked.root);
  const cwd = plain(start);
  const credentials = asked.credentials.map(plain);
  const data = asked.data.map(plain);
  const judge = (raw: string): Demand => {
    // On Unix a backslash is a filename character, not a separator the native probe can resolve.
    if (!windows && raw.includes('\\')) return risky('outside');
    const place = from(cwd, raw);
    const within = inside(place, root);
    const relative = within ? trimStartOf(place.slice(trimEndOf(root, '/').length), '/') : place;
    if (relative !== '' && (secret(relative, true) || relative.split('/').some(credentialPiece))) return risky('credentials');
    if (credentials.some((dir) => inside(place, dir))) return risky('credentials');
    if (data.some((dir) => inside(place, dir)) && !(asked.inCopy && within)) return risky('data');
    if (unsure(raw, place, root, windows)) return risky('outside');
    return !within || /^[~$%]/.test(raw) ? ['normal', 'outside'] : SMALL;
  };
  const here = { root, cwd, inCopy: asked.inCopy, tool, windows, judge };
  const demand = judge(cwd);
  if (PLAN_SHELLS.includes(tool)) return shellStep(here, input, demand);
  if (PLAN_FILES.includes(tool)) return changeStep(here, input, demand);
  if (!FILE_TOOLS.includes(tool)) return risky('unknown');
  const raw = filePath(input) ?? (SEARCHES.includes(tool) ? '.' : null);
  if (raw === null || tool === 'Glob' || (WRITERS.includes(tool) && inGit(from(cwd, raw)))) return risky('unknown');
  return higher(demand, judge(raw));
}

interface Here {
  root: string;
  cwd: string;
  inCopy: boolean;
  tool: string;
  windows: boolean;
  judge: (raw: string) => Demand;
}

const COMMON_FLAGS: readonly string[] = [
  '-n', '-l', '-a', '-r', '-f', '-rf', '-fr', '--recursive', '--force', '-Recurse', '-Force', '-LiteralPath', '-Path', '--no-pager', '--no-ext-diff',
];
function flagsOf(program: string, { tool, windows }: Here): readonly string[] {
  if (program === 'grep') return ['-n', '-l', '-a', '-r', '--recursive'];
  if (program === 'rg') return ['-n', '-l', '-a'];
  if (program !== 'ls') return COMMON_FLAGS;
  return tool === 'PowerShell' || (windows && tool !== 'Bash') ? [] : ['-n', '-l', '-a', '-r', '-f', '--recursive'];
}

function shellStep(here: Here, input: unknown, start: Demand): Demand {
  const line = commandLine(input);
  const args = line === null || line.includes('\\') ? null : words(line, true);
  if (!args) return risky('unknown');
  const program = programOf(args);
  if (
    (['git', 'gh'].includes(program) && args.some((arg) => PUBLISHES.includes(arg))) ||
    (PACKAGERS.includes(program) && args.includes('publish')) ||
    SENDS.includes(program)
  ) {
    return risky('publish');
  }
  const deletes = DELETES.includes(program);
  // Repository configuration can run helpers even for status or diff. No overrides are forced by this layer.
  // shortcut: only literal operands of known commands; scripts, wrappers and unknown flags require a risky contract.
  if (!deletes && !PLAIN_READS.includes(program)) return risky('unknown');
  const flags = flagsOf(program, here);
  let demand = start;
  let options = true;
  for (const arg of args.slice(1)) {
    if (options && arg === '--') options = false;
    else if (options && arg.startsWith('-')) {
      if (!flags.includes(arg)) return risky('unknown');
    } else {
      const place = from(here.cwd, arg);
      if (deletes && (place === here.root || inGit(place))) return risky('delete');
      demand = higher(demand, here.judge(arg));
    }
  }
  if (!deletes) return demand;
  return here.inCopy && demand[0] === 'small' ? SMALL : risky('delete');
}

function changeStep(here: Here, input: unknown, start: Demand): Demand {
  const changes = changesOf(input);
  if (!changes?.length) return risky('unknown');
  let demand = start;
  for (const change of changes) {
    const raw = textField(change, 'path');
    const kind = changeKind(change);
    if (raw === null || kind === null || !['add', 'update', 'delete'].includes(kind)) return risky('unknown');
    const place = from(here.cwd, raw);
    if (inGit(place)) return risky('unknown');
    const found = here.judge(raw);
    if (kind === 'delete' && (!here.inCopy || found[0] !== 'small' || place === here.root)) return risky('delete');
    const how = field(change, 'kind');
    // Codex writes `move_path: null` on a change that moves nothing.
    if (has(how, 'movePath') || (has(how, 'move_path') && field(how, 'move_path') !== null)) return risky('unknown');
    demand = higher(demand, found);
  }
  return demand;
}

/** Literal path candidates shared with the engine's existing-link probe; never includes file contents. */
export function planPaths(cwd: string, tool: string, input: unknown): string[] {
  const paths = [textField(input, 'cwd') ?? cwd];
  if (PLAN_SHELLS.includes(tool)) {
    const args = words(commandLine(input) ?? '', true);
    if (!args) return paths;
    let options = true;
    for (const arg of args.slice(1)) {
      if (options && arg === '--') options = false;
      else if (!options || !arg.startsWith('-')) paths.push(arg);
    }
    const program = programOf(args);
    if ((program === 'ls' && paths.length === 1) || (['rg', 'grep'].includes(program) && paths.length < 3)) paths.push('.');
  } else if (PLAN_FILES.includes(tool)) {
    for (const change of changesOf(input) ?? []) {
      const path = textField(change, 'path');
      if (path !== null) paths.push(path);
    }
  } else paths.push(filePath(input) ?? '.');
  return paths;
}

const MAX_PROBES = 64;
/** The path itself and each folder on the way to it, outermost first, with `..` taken as a step back. */
function* prefixes(path: string): Generator<string> {
  const way: Part[] = [];
  for (const part of parts(path)) {
    if (part.kind === 'up') {
      if (way.length && way.at(-1)?.kind !== 'root' && way.at(-1)?.kind !== 'prefix') way.pop();
      continue;
    }
    way.push(part);
    if (part.kind !== 'prefix') yield spelled(way);
  }
}

/** Reject network names before I/O; inspect literal path prefixes, never directory contents. `linked` says how much a place
 * weighs by the link it is, if it is one. */
export function planProbe(cwd: string, tool: string, input: unknown, linked: (path: string) => PlanSize | Trouble): Demand {
  const candidates = planPaths(cwd, tool, input);
  const base = textField(input, 'cwd') ?? cwd;
  const reached = candidates.map((raw) => join(base, raw));
  const refused = (raw: string, path: string): boolean => {
    const list = parts(path);
    const first = list[0];
    return raw.startsWith('//') || raw.startsWith('\\') || list.length > 64 || (first?.kind === 'prefix' && !['disk', 'verbatimDisk'].includes(first.prefix.kind));
  };
  if (candidates.length > 64 || candidates.some((raw, i) => refused(raw, reached[i] ?? ''))) return risky('outside');
  let probes = 0;
  let demand: Demand = SMALL;
  for (const path of reached) {
    for (const prefix of prefixes(path)) {
      if (probes === MAX_PROBES) return risky('outside');
      probes++;
      const found = linked(prefix);
      if (found === 'risky') return risky('outside');
      if (found === 'failed') return risky('unknown');
      if (found === 'normal') demand = higher(demand, ['normal', 'unknown']);
    }
  }
  const program = PLAN_SHELLS.includes(tool) ? programOf(words(commandLine(input) ?? '', true) ?? []) : '';
  const search = SEARCHES.includes(tool) || ['rg', 'grep', 'ls', 'find', 'get-childitem'].includes(program);
  // shortcut: directory searches/deletes are unclassifiable (read many files); defer scanning to task 952.
  if (search || DELETES.includes(program)) {
    const targets = candidates.slice(['rg', 'grep'].includes(program) ? 2 : 1);
    const [only] = targets;
    if (targets.length !== 1 || only === undefined || !isFile(join(base, only))) return risky('unknown');
  }
  const deletesFolder = (change: unknown): boolean => {
    const path = textField(change, 'path');
    return changeKind(change) === 'delete' && (path === null || !isFile(join(base, path)));
  };
  return PLAN_FILES.includes(tool) && changesOf(input)?.some(deletesFolder) ? risky('unknown') : demand;
}
