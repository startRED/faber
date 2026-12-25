// What git says of a copy whose helper was interrupted: in the middle of a merge or a rebase, and which files conflict. Read
// only from the copy's own records, whose links with its repository are checked both ways first.
import { lstat } from 'node:fs/promises';
import { missing } from '../../lib/files.ts';
import { byteLength } from '../../lib/text.ts';
import { openPlainFile } from '../../native/index.ts';
import type { WorkCopy } from '../../shared/model.ts';
import type { RecoverySnapshot } from '../../shared/projects.ts';
import { checkedFolder } from '../../store/permissions.ts';
import { canonicalizeLater } from '../../store/permissions/disk.ts';
import { fileName, isAbsolute, join, parent, parts, samePath, spelled, type Part } from '../../store/permissions/path.ts';
import { isFolder } from '../project/copy/unsaved.ts';
import { nativePath, type Executor } from '../project/git.ts';
import { realPath } from '../project/lease.ts';
import { safe } from './files.ts';
import { textOf } from './records.ts';
import { reading, requestFor, type Request } from './request.ts';

const TIME = 3000;
const STATUS_BYTES = 32 * 1024;
const CONFLICT_LIMIT = 20;
/** Bytes of the conflicts as JSON. */
const CONFLICT_BYTES = 2048;
const PATH_BYTES = 512;
const GIT_PATH_BYTES = 8192;

const unknown = (): RecoverySnapshot => ({
  state: 'unknown', mergeInProgress: null, rebaseInProgress: null, mailApplyInProgress: null, cherryPickHead: null, revertHead: null, conflicts: [],
  conflictsIncomplete: true, scope: '',
});

/** One path git wrote. */
function pathIn(bytes: Buffer | null): string | null {
  const text = bytes && bytes.length <= GIT_PATH_BYTES ? textOf(bytes)?.replace(/(?<![\r\n])[\r\n]+$/, '') : null;
  return text && !/[\0\r\n]/.test(text) ? text : null;
}
async function pathFile(folder: string, name: string): Promise<string | null> {
  try {
    const file = await openPlainFile(folder, name);
    try {
      return pathIn(await file.read(0, GIT_PATH_BYTES + 1));
    } finally {
      file.close();
    }
  } catch {
    return null;
  }
}

/** The path with its `..` folded by name alone, in the ordinary form. */
function lexical(path: string): string | null {
  const found: Part[] = [];
  for (const part of parts(nativePath(path))) {
    if (part.kind !== 'up') found.push(part);
    else if (found.at(-1)?.kind === 'name') found.pop();
    else return null;
  }
  const text = spelled(found);
  return isAbsolute(text) ? text : null;
}
/** Where a pointer of git's leads from `base`. Its relative pointers go up first: a later step up could cross a link. */
function pointed(base: string, text: string): string | null {
  const list = parts(text);
  const first = list.findIndex((part) => part.kind === 'name');
  return first >= 0 && list.slice(first).some((part) => part.kind === 'up') ? null : lexical(join(base, text));
}
const sameAs = (a: string | null, b: string | null): boolean => a !== null && b !== null && samePath(a, b);

/** The folder where the repository keeps this copy's own records, once each points at the other. */
async function linkedMetadata(request: Request, root: string, written: string): Promise<string | null> {
  const source = await checkedFolder(written);
  const said = source && pathIn(await reading(request, source, ['rev-parse', '--path-format=absolute', '--git-common-dir'], GIT_PATH_BYTES));
  const place = said && isAbsolute(said) ? await checkedFolder(said) : null;
  const [common, realRoot] = [place && (await canonicalizeLater(place)), await canonicalizeLater(root)];
  if (!common || !common.ok || !realRoot.ok) return null;
  const own = lexical(realRoot.value);
  const pointer = await pathFile(root, '.git');
  const descriptor = own && pointer?.startsWith('gitdir: ') ? pointed(own, pointer.slice('gitdir: '.length)) : null;
  const registry = join(common.value, 'worktrees');
  // The pointer is held against the known place before its target is touched: it could be a network path.
  if (own === null || descriptor === null || !sameAs(parent(descriptor), lexical(registry))) return null;
  const name = fileName(descriptor);
  const target = name && (await realPath(join(registry, name)).catch(() => null));
  if (!target || !(await isFolder(target))) return null;
  const [shared, back] = [await pathFile(target, 'commondir'), await pathFile(target, 'gitdir')];
  const pointsBack = back !== null && pointed(target, back);
  if (!pointsBack || !(sameAs(pointsBack, lexical(join(root, '.git'))) || sameAs(pointsBack, join(own, '.git')))) return null;
  return shared !== null && sameAs(pointed(target, shared), lexical(common.value)) ? target : null;
}

/** Whether the marker is there. Null when something else has its name, or the disk does not say. */
async function present(path: string, kind: 'file' | 'folder' = 'file'): Promise<boolean | null> {
  try {
    const own = await lstat(path);
    return (kind === 'folder' ? own.isDirectory() : own.isFile()) || null;
  } catch (e) {
    return missing(e) ? false : null;
  }
}
/** `rebase-apply` serves both a rebase and patches applied from mail; only its `applying` tells them apart. */
export async function applying(dir: string): Promise<{ rebase: boolean | null; mail: boolean | null }> {
  const apply = join(dir, 'rebase-apply');
  const there = await present(apply, 'folder');
  if (there === null) return { rebase: null, mail: null };
  if (!there) return { rebase: await present(join(dir, 'rebase-merge'), 'folder'), mail: false };
  const mail = await present(join(apply, 'applying'));
  return { rebase: mail === null ? null : !mail, mail };
}

const CONFLICT = /^(?:DD|AU|UD|UA|DU|AA|UU)/;
/** What `status --porcelain=v1 -z` says. Names are given only whole: a cut one would mislead. */
export function conflictsIn(status: Buffer, scoped: boolean): Pick<RecoverySnapshot, 'state' | 'conflicts' | 'conflictsIncomplete'> {
  const complete = status.length <= STATUS_BYTES && (status.length === 0 || status.at(-1) === 0);
  let [valid, omitted] = [true, false];
  let budget = CONFLICT_BYTES - 1;
  const conflicts: string[] = [];
  // Latin-1 keeps one character for each byte, so a name that is not UTF-8 spoils only itself.
  const rows = status.toString('latin1').split('\0').slice(0, -1);
  for (const row of rows) {
    if (!/^[ MADTU?!]{2} [^]/.test(row)) {
      valid = false;
      continue;
    }
    if (!CONFLICT.test(row)) continue;
    const bytes = Buffer.from(row.slice(3), 'latin1');
    const name = bytes.length <= PATH_BYTES ? textOf(bytes) : null;
    const cost = name === null ? 0 : byteLength(JSON.stringify(name));
    if (name !== null && conflicts.length < CONFLICT_LIMIT && safe(name) && cost < budget) {
      budget -= cost + 1;
      conflicts.push(name);
    } else omitted = true;
  }
  const state = !complete || !valid ? 'unknown' : status.length === 0 ? 'clean' : 'changed';
  return { state, conflicts, conflictsIncomplete: !complete || !valid || omitted || scoped };
}

/** What a lead needs to know of an interrupted helper's copy. Anything that cannot be told is null, never a guess. */
export async function recoverySnapshot(git: Executor, copy: WorkCopy): Promise<RecoverySnapshot> {
  const scope = copy.sub ?? '';
  const source = copy.root ?? '';
  if (byteLength(scope) > PATH_BYTES || (scope !== '' && !safe(scope)) || !isAbsolute(copy.path) || !isAbsolute(source)) return unknown();
  const request = requestFor(git, TIME);
  const dir = await linkedMetadata(request, copy.path, source);
  if (dir === null) return unknown();
  const { rebase, mail } = await applying(dir);
  const markers = {
    mergeInProgress: await present(join(dir, 'MERGE_HEAD')), rebaseInProgress: rebase, mailApplyInProgress: mail,
    cherryPickHead: await present(join(dir, 'CHERRY_PICK_HEAD')), revertHead: await present(join(dir, 'REVERT_HEAD')),
  };
  // The status is read through the records just checked, even if the copy's pointer changes meanwhile.
  const status = await reading(request, copy.path, [
    `--git-dir=${nativePath(dir)}`, 'status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=normal', '--ignore-submodules=dirty', '--',
    ...(scope === '' ? [] : [scope]),
  ], STATUS_BYTES);
  return { ...unknown(), ...markers, scope, ...(status && conflictsIn(status, scope !== '')) };
}
