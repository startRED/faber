// The recorded outputs of one request of the person, each checked against the file as it is now (deliveries.rs).
import { localOutputLinks } from '../../core/results.ts';
import { edited } from '../../core/nudge.ts';
import { fileReceipt, hasUnsettledChecks } from '../../core/proof.ts';
import { literal, parse } from '../../projects/fileview.ts';
import { insideFolder } from '../../store/workspace.ts';
import type { ProtectedRoot } from '../../native/types.ts';
import type { Services } from '../../contract/ports.ts';
import { Fail } from '../../shared/failure.ts';
import type { Delivery } from '../../shared/engine.ts';
import type { FileReceipt, Message, ToolUse } from '../../shared/model.ts';
import { byteOrder } from '../../shared/codec/codec.ts';
import { checked, folderOf } from './folder.ts';

export interface Candidate {
  readonly path: string;
  readonly messageId: string;
  readonly start: number;
  readonly end: number;
  readonly size: number | undefined;
  newer?: { id: string; from: number; to: number };
  proof?: FileReceipt;
}

export function candidates(root: string, messages: readonly Readonly<Message>[]): Candidate[] {
  const records: Candidate[] = [];
  let selected = true;
  const checks: ToolUse[] = [];
  for (const m of messages) {
    if (m.role === 'user' && !m.wake) selected = false;
    if (m.role !== 'assistant' || m.status === 'streaming') continue;
    const tools = m.tools ?? [];
    const ends = tools.flatMap((t) => (t.ended === undefined ? [] : [t.ended]));
    const end = m.finishedAt ?? (m.took === undefined ? undefined : m.at + m.took) ?? (ends.length ? Math.max(...ends) : m.at);
    const writes = tools.filter((t) => t.ok === true && !t.declined && !t.interrupted).flatMap(edited);
    const paths = new Map<string, { size: number | undefined; written: boolean }>();
    for (const path of [...writes, ...(m.visualFiles ?? []).map((f) => f.path)]) {
      const file = literal(root, path);
      if (file) paths.set(file.path, { size: undefined, written: true });
    }
    if (selected) {
      for (const card of m.files ?? []) {
        const file = literal(root, card.path);
        if (!file) continue;
        const known = paths.get(file.path) ?? { size: undefined, written: false };
        paths.set(file.path, { ...known, size: card.size });
      }
      if (m.status === 'done') {
        for (const link of localOutputLinks(m.text)) {
          const file = parse(root, link);
          if (file && !paths.has(file.path)) paths.set(file.path, { size: undefined, written: false });
        }
      }
    }
    for (const [path, { size, written }] of [...paths].sort(([a], [b]) => byteOrder(a, b))) {
      if (written) for (const old of records) if (old.path === path && old.end < m.at) old.newer = { id: m.id, from: m.at, to: end };
      if (selected) records.push({ path, messageId: m.id, start: m.at, end, size });
    }
    for (const tool of tools.filter((t) => !t.interrupted && !t.declined)) {
      checks.push(tool);
      for (const record of records) {
        const proof = fileReceipt(tool, root, record.path);
        if (proof) record.proof = proof;
      }
    }
  }
  if (hasUnsettledChecks(checks, root)) for (const record of records) delete record.proof;
  return records;
}

export async function resolve(record: Candidate, root: string, opened: ProtectedRoot | undefined): Promise<Delivery> {
  let size: number | undefined;
  let modified: number | undefined;
  const inside = await insideFolder(root, record.path);
  const file = inside === undefined ? undefined : await opened?.openFile(record.path).catch(() => undefined);
  if (file) {
    try {
      const meta = await file.metadata();
      size = meta.size;
      const changed = await file.changedAtMs();
      modified = Math.max(Number(meta.modifiedNs / 1_000_000n), changed);
    } catch {
      // A file that cannot be asked has no time, so it never passes for the delivered one.
    } finally {
      await file.close();
    }
  }
  const newer = record.newer && modified !== undefined && modified >= record.newer.from && modified <= record.newer.to ? record.newer : undefined;
  const current = modified !== undefined && modified >= record.start && modified <= record.end && (record.size === undefined || record.size === size);
  const state = newer ? 'superseded' : current ? 'current' : size !== undefined ? 'changed' : 'unavailable';
  const proof = record.proof && (state === 'current' || state === 'superseded') && modified !== undefined && record.proof.started > modified ? record.proof : null;
  return { path: record.path, messageId: record.messageId, state, newerMessageId: newer?.id ?? null, newerAt: newer?.from ?? null, proof };
}

export async function requestDeliveries(s: Services, id: string, request: string): Promise<Delivery[]> {
  const c = s.conversations.get(id) ?? (await s.store.conversations.read(id).catch(() => null))?.conversation;
  const root = c && (await checked(folderOf(s, c)));
  const start = c?.messages.findIndex((m) => m.id === request) ?? -1;
  const user = c?.messages[start];
  if (!c || root === undefined || user?.role !== 'user' || user.wake) throw new Fail('error.messageGone');
  const records = candidates(root, c.messages.slice(start + 1));
  const opened = await s.native.openRoot(root).catch(() => undefined);
  try {
    const answers: Delivery[] = [];
    for (const record of records) answers.push(await resolve(record, root, opened));
    return answers;
  } finally {
    await opened?.close();
  }
}
