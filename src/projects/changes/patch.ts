// One file's changes, line by line. Git compares two private snapshots, never the working file itself.
import { isUtf8 } from 'node:buffer';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join as beside } from 'node:path';
import type { ChangePatch } from '../../shared/projects.ts';
import type { WorkCopy } from '../../shared/model.ts';
import { asciiLower, byteLength, lines, trim, words } from '../../lib/text.ts';
import { missing } from '../../lib/files.ts';
import { nativePath, validOid, type Executor } from '../project/git.ts';
import { plainSize, read, safe } from './files.ts';
import { FILE_BYTES, PATCH_BYTES, baseOf } from './list.ts';
import { countLines, entry, records } from './records.ts';
import { over, reading, requestFor, whole, type Request } from './request.ts';

export const PATCH_LINES = 4_000;
const nothing: ChangePatch = { text: '', tooLarge: false, binary: false, error: null };
export const failedPatch = (): ChangePatch => ({ ...nothing, error: 'error.changes.read' });
const tooLarge = (): ChangePatch => ({ ...nothing, tooLarge: true });

/** Text git and the screen can compare. */
const isText = (bytes: Buffer): boolean => !bytes.includes(0) && isUtf8(bytes);

const AUTOCRLF: ReadonlyMap<string, string> = new Map([
  ...['true', 'yes', 'on', '1'].map((word) => [word, 'true'] as const), ['input', 'input'], ...['false', 'no', 'off', '0', ''].map((word) => [word, 'false'] as const),
]);
const RULES: Readonly<Record<string, { text?: string; eol?: string }>> = {
  'text set': { text: 'text' }, 'text unset': { text: '-text' }, 'text auto': { text: 'text=auto' }, 'eol lf': { eol: ' eol=lf' }, 'eol crlf': { eol: ' eol=crlf' },
};
interface Policy {
  readonly autocrlf: string;
  /** What `.gitattributes` would say of the two snapshots. */
  readonly attributes: string;
}
/** The repository's own line-ending rules for this file, so that a line git would not call changed is not shown as one. */
async function lineEndings(request: Request, root: string, path: string, index: Buffer): Promise<Policy | null> {
  const config = await reading(request, root, ['config', '--default', 'false', '--get', 'core.autocrlf'], 128);
  if (!config || !isUtf8(config)) return null;
  const autocrlf = AUTOCRLF.get(asciiLower(trim(config.toString())));
  if (autocrlf === undefined) return null;
  const said = (await reading(request, root, ['check-attr', '-z', 'text', 'eol', '--', path], 64 * 1024))?.toString().split('\0');
  if (said?.length !== 7 || said[6] !== '' || said[0] !== path || said[3] !== path) return null;
  const rules = [RULES[`${said[1]} ${said[2]}`], RULES[`${said[4]} ${said[5]}`]];
  let text = rules.map((rule) => rule?.text).findLast((rule) => rule !== undefined) ?? '!text';
  let eol = rules.map((rule) => rule?.eol).findLast((rule) => rule !== undefined) ?? '';
  // Git's automatic conversion keeps the CRLF already in the index, even with autocrlf on.
  if (text === 'text=auto' || (text === '!text' && eol === '' && autocrlf !== 'false')) {
    const oid = words(index.toString())[1];
    if (oid !== undefined && validOid(oid)) {
      const indexed = await whole(request, root, ['cat-file', 'blob', oid], FILE_BYTES);
      if (!indexed) return null;
      if (indexed.includes('\r\n')) [text, eol] = ['-text', ''];
    }
  }
  return { autocrlf, attributes: `before -text\nafter ${text}${eol}\n` };
}

/** Git's own comparison of two texts. Null: it did not answer. */
async function compare(request: Request, before: Buffer, after: Buffer, { autocrlf, attributes }: Policy): Promise<Buffer | null> {
  const folder = await mkdtemp(beside(tmpdir(), 'faber-changes-')).catch(() => null);
  if (folder === null) return null;
  try {
    const rules = beside(folder, 'attributes');
    await Promise.all([writeFile(beside(folder, 'before'), before), writeFile(beside(folder, 'after'), after), writeFile(rules, attributes)]);
    return await reading(request, folder, [
      '-c', `core.autocrlf=${autocrlf}`, '-c', `core.attributesFile=${nativePath(rules)}`, 'diff', '--no-index', '--no-ext-diff', '--no-textconv', '--no-color',
      '-U3', '--', 'before', 'after',
    ], PATCH_BYTES);
  } catch {
    return null;
  } finally {
    await rm(folder, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}

/** A new file as a patch that adds every line. */
function addition(path: string, bytes: Buffer): string {
  const text = bytes.toString();
  if (text === '') return `--- /dev/null\n+++ b/${path}\n`;
  const body = text.replace(/\n(?!$)/g, '\n+');
  const last = text.endsWith('\n') ? '' : '\n\\ No newline at end of file\n';
  return `--- /dev/null\n+++ b/${path}\n@@ -0,0 +1,${countLines(bytes)} @@\n+${body}${last}`;
}

interface Tracked {
  readonly from: string;
  readonly path: string;
  readonly index: Buffer;
  readonly tree: Buffer;
  /** Null when the file was deleted. */
  readonly current: Buffer | null;
}
async function modification(request: Request, root: string, { from, path, index, tree, current }: Tracked): Promise<string | ChangePatch> {
  const base = tree.length === 0 ? Buffer.alloc(0) : await reading(request, root, ['cat-file', 'blob', `${from}:${path}`], FILE_BYTES);
  if (!base) return failedPatch();
  if (base.length > FILE_BYTES) return tooLarge();
  if (!isText(base)) return { ...nothing, binary: true };
  const bytes = current ?? Buffer.alloc(0);
  const policy = bytes.includes(13) ? await lineEndings(request, root, path, index) : { autocrlf: 'false', attributes: 'before -text\nafter -text\n' };
  const diff = policy && (await compare(request, base, bytes, policy));
  if (!diff) return failedPatch();
  if (diff.length > PATCH_BYTES || countLines(diff) > PATCH_LINES) return tooLarge();
  const text = diff.toString();
  const start = text.indexOf('@@ ');
  if (start < 0) return '';
  return `--- ${tree.length === 0 ? '/dev/null' : `a/${path}`}\n+++ ${current === null ? '/dev/null' : `b/${path}`}\n${text.slice(start)}`;
}

/** What changed in one file of the copy. */
export async function patch(git: Executor, copy: WorkCopy, path: string): Promise<ChangePatch> {
  if (!safe(path)) return failedPatch();
  const request = requestFor(git);
  const root = copy.path;
  const from = await baseOf(request, copy);
  if (from === null || (await plainSize(root, path)) === null) return failedPatch();
  const index = await whole(request, root, ['ls-files', '--stage', '-z', '--full-name', '--', path]);
  const tree = index && (await whole(request, root, ['ls-tree', '-r', '-l', '-z', from, '--', path]));
  if (!index || !tree) return failedPatch();
  // Exactly this file on both sides: one that became a folder must never select what is below it.
  const inTree = records(tree).map((record) => entry(record, 'tree'));
  if (![...inTree, ...records(index).map((record) => entry(record, 'index'))].every((found) => found?.path === path)) return failedPatch();
  const tracked = index.length > 0 || tree.length > 0;
  if (!tracked) {
    const others = await reading(request, root, ['ls-files', '--others', '--exclude-standard', '-z', '--full-name', '--', path], 64 * 1024);
    if (!others || !records(others).some((name) => name.equals(Buffer.from(path)))) return failedPatch();
  }
  if (inTree.some((found) => (found?.size ?? 0) > FILE_BYTES)) return tooLarge();
  const limit = tracked ? FILE_BYTES : PATCH_BYTES;
  // The same checked handle supplies every byte shown, of tracked files too.
  let current: Buffer | null;
  try {
    current = await read(root, path, limit);
  } catch (e) {
    if (!tracked || !missing(e)) return failedPatch();
    current = null;
  }
  if (current && (current.length > limit || (!tracked && countLines(current) > PATCH_LINES))) return tooLarge();
  if (current && !isText(current)) return { ...nothing, binary: true };
  const text = tracked ? await modification(request, root, { from, path, index, tree, current }) : addition(path, current ?? Buffer.alloc(0));
  if (typeof text !== 'string') return text;
  if (over(request)) return failedPatch();
  return byteLength(text) > PATCH_BYTES || lines(text).length > PATCH_LINES ? tooLarge() : { ...nothing, text };
}
