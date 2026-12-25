// The pictures of Faber's browser in a conversation's attachments: Faber's own data, never the project's folder, deleted with
// the conversation. One writer at a time for each conversation, so the space they may take and a deletion never race a write.
import { lstat, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { Services } from '../../contract/ports.ts';
import type { Read } from '../../contract/state.ts';
import { ANSWER_PICTURES_DIR, MAX_PICTURES_BYTES, pictureCall, pictureFile, pictureName, TOOL, toolPictureBudget, trimPictures } from '../../core/browser.ts';
import { validId } from '../../lib/ids.ts';
import { keyedMutex } from '../../lib/mutex.ts';
import type { SitePicture } from '../../shared/engine.ts';
import { found } from './tabs.ts';

const LIVE = 'live-';
const LIVE_EVERY = 10_000;
/** The most one picture weighs when the screen asks for it, and when a live page gives it. */
const MAX_PICTURE = 2_000_000;
/** The most pictures a part of the plan names; the second oldest goes, never the first. */
const PART_PICTURES = 8;

/** A picture under the id it is kept by: a call's, or one of its sizes' (`<call>-s1`). */
export interface NewPicture {
  readonly id: string;
  readonly bytes: Uint8Array;
}
export interface Pictures {
  /** Keeps a call's pictures and links the main one to `part`. Answers whether the main one was kept. */
  publish(conversation: string, call: string, part: string | null, pictures: readonly NewPicture[]): Promise<boolean>;
  history(conversation: string): Promise<SitePicture[]>;
  /** The picture of a call, or an answer's before or after picture by its name, as a data URL. */
  shown(conversation: string, call: string): Promise<string | null>;
  /** Which part a live picture belongs to, read when its reload starts; null when the conversation keeps none. */
  livePart(conversation: string): { part: string | null } | null;
  keepLive(conversation: string, part: string | null, jpeg: Uint8Array): Promise<boolean>;
}

/** The one part of the plan under way; null when there is none or more than one. */
export function activePart(conversation: Read): string | null {
  const active = conversation.plan?.parts?.filter((p) => !p.removed && (p.state === 'now' || p.state === 'redo')) ?? [];
  return active.length === 1 ? (active[0]?.id ?? null) : null;
}

const hasApp = (input: unknown): boolean => typeof input === 'object' && input !== null && Object.hasOwn(input, 'app');
/** The calls whose pictures are the browser's own: one of Faber's own window is not a page's. */
const ownCalls = (conversation: Read | null): ReadonlySet<string> =>
  new Set((conversation?.messages ?? []).flatMap((m) => m.tools ?? []).filter((t) => t.name === TOOL && !hasApp(t.input) && t.ok !== false).map((t) => t.id));

type Kept = { at: number; call: string; path: string };
/** The main picture of every call in `dir`, oldest first. */
async function kept(dir: string, own: ReadonlySet<string>): Promise<Kept[]> {
  const main = new Map<string, Kept>();
  for (const name of await readdir(dir).catch((): string[] => [])) {
    const call = pictureCall(name);
    if (call === null || (!call.startsWith(LIVE) && !own.has(call))) continue;
    const path = join(dir, name);
    const meta = await lstat(path).catch(() => null);
    if (meta?.isFile() && meta.size > 0 && (name.startsWith('site-~') || !main.has(call))) main.set(call, { at: meta.mtimeMs, call, path });
  }
  return [...main.values()].sort((a, b) => a.at - b.at || (a.call < b.call ? -1 : 1));
}

const plain = async (path: string, folder: boolean): Promise<boolean> => {
  // A link is not followed: nothing read here leads outside the conversation's attachments.
  const meta = await lstat(path).catch(() => null);
  return meta !== null && (folder ? meta.isDirectory() : meta.isFile());
};
/** The names an answer's before and after pictures are kept under (src/engine/pictures.ts writes them). */
const answerPicture = (name: string): boolean => {
  const rest = /^(?:before|after)-([A-Za-z0-9_-]+)\.jpg$/.exec(name)?.[1];
  return rest !== undefined && rest.length <= 80 && rest.includes('-');
};

export function browserPictures(s: Services): Pictures {
  const turns = keyedMutex();
  const folder = (id: string): string => join(s.dataDir, 'attachments', id);
  const known = (id: string): boolean => validId(id) && (s.conversations.get(id) !== undefined || s.store.conversations.exists(id));

  /** One that is there already stays. */
  async function write(dir: string, conversation: string, name: string, bytes: Uint8Array): Promise<boolean> {
    const path = join(dir, name);
    if (await lstat(path).then(() => true, () => false)) return false;
    // Outside the folder that is trimmed and listed until it is whole.
    const staged = join(s.dataDir, `.picture-${s.newId()}.tmp`);
    try {
      await writeFile(staged, bytes, { flag: 'wx' });
      await rename(staged, path);
    } catch {
      await rm(staged, { force: true }).catch(() => {});
      return false;
    }
    if (known(conversation)) return true;
    // It was removed meanwhile, and its folder came back with this file.
    await rm(dir, { recursive: true, force: true }).catch(() => {});
    return false;
  }

  /** Links the call to its part and lets the oldest pictures go. Answers whether the plan changed. */
  async function link(dir: string, conversation: string, call: string | null, part: string | null, max: number): Promise<boolean> {
    // contract-request: `plan` is written by the module `plans`; this wants a `Plans.pictured(conversation, change)` of its own.
    const edit = (change: (pictures: string[], id: string) => string[]): void =>
      void s.conversations.edit(conversation, 'plans', (record) => {
        for (const one of record.plan?.parts ?? []) one.pictures = change(one.pictures ?? [], one.id);
      });
    const parts = () => s.conversations.get(conversation)?.plan?.parts ?? [];
    const target = call === null ? undefined : parts().find((p) => p.id === part && !(p.pictures ?? []).includes(call));
    if (target && call !== null) {
      edit((pictures, id) => {
        if (id !== target.id) return pictures;
        const next = [...pictures, call];
        return next.length > PART_PICTURES ? next.toSpliced(1, 1) : next;
      });
    }
    const after = structuredClone(parts()) as Parameters<typeof trimPictures>[2];
    const before = after.flatMap((p) => p.pictures ?? []);
    if (!(await trimPictures(dir, max, after))) return target !== undefined;
    const left = new Set(after.flatMap((p) => p.pictures ?? []));
    const dropped = new Set(before.filter((id) => !left.has(id)));
    edit((pictures) => pictures.filter((id) => !dropped.has(id)));
    return true;
  }

  async function publish(conversation: string, call: string, part: string | null, pictures: readonly NewPicture[]): Promise<boolean> {
    if (!known(conversation)) return false;
    const dir = folder(conversation);
    const main = pictureName(call);
    let some = false;
    let primary = false;
    let max: number;
    try {
      await mkdir(dir, { recursive: true });
      max = await toolPictureBudget(dir, MAX_PICTURES_BYTES);
    } catch {
      return false;
    }
    for (const { id, bytes } of pictures) {
      const name = pictureName(id);
      if (name === null || bytes.length === 0 || bytes.length > max || !(await write(dir, conversation, name, bytes))) continue;
      some = true;
      primary ||= name === main;
    }
    if (!some) return false;
    if (await link(dir, conversation, primary ? call : null, part, max)) s.tell({ type: 'plan', conversationId: conversation, plan: s.plans.shown(conversation) });
    s.tell({ type: 'sitePictures', conversationId: conversation });
    return primary;
  }

  const live = (id: string): Read | null => {
    const record = s.conversations.get(id);
    return record && !record.stopped && record.archivedAt === undefined && record.copy ? record : null;
  };
  /** Not within ten seconds of the last one, and never the same picture twice in a row. */
  async function fresh(dir: string, own: ReadonlySet<string>, jpeg: Uint8Array): Promise<boolean> {
    const all = await kept(dir, own);
    const last = all.findLast(({ call }) => call.startsWith(LIVE));
    if (last && s.clock.now() - last.at < LIVE_EVERY) return false;
    const newest = all.at(-1);
    return !newest || !(await readFile(newest.path).then((bytes) => bytes.equals(jpeg), () => false));
  }

  return {
    publish: (conversation, call, part, pictures) => turns.run(conversation, () => publish(conversation, call, part, pictures)),
    async history(conversation) {
      if (!known(conversation)) return [];
      const own = ownCalls(await found(s.conversations, conversation));
      return (await kept(folder(conversation), own)).map(({ call, at }) => ({ call, at: Math.floor(at) }));
    },
    async shown(conversation, call) {
      const dir = folder(conversation);
      if (!known(conversation) || !(await plain(dir, true))) return null;
      const answers = join(dir, ANSWER_PICTURES_DIR);
      const path = !answerPicture(call) ? await pictureFile(dir, call, true) : (await plain(answers, true)) ? join(answers, basename(call)) : null;
      if (path === null || !(await plain(path, false)) || (await lstat(path)).size > MAX_PICTURE) return null;
      return `data:image/jpeg;base64,${(await readFile(path)).toString('base64')}`;
    },
    livePart(conversation) {
      const record = live(conversation);
      return record && { part: activePart(record) };
    },
    keepLive: (conversation, part, jpeg) =>
      turns.run(conversation, async () => {
        const record = live(conversation);
        if (!record || record.temporary || jpeg.length === 0 || jpeg.length > MAX_PICTURE) return false;
        if (!(await fresh(folder(conversation), ownCalls(record), jpeg)) || !live(conversation)) return false;
        const call = `${LIVE}${s.newId()}`;
        return publish(conversation, call, part, [{ id: call, bytes: jpeg }]);
      }),
  };
}
