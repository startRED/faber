// Edit a message or redo an answer: a new conversation keeps everything before that message, with the chat workspace
// copied, and sends the new text; "Branch from here" keeps that message too and sends nothing. The original stays.
import { copyFile, mkdir, readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { appKey, ownAccess } from '../core/model.ts';
import { allows } from '../store/permissions.ts';
import type { TranscriptStore } from '../store/transcript.ts';
import type { Services } from '../contract/ports.ts';
import { cloned } from '../shared/codec/codec.ts';
import { Fail } from '../shared/failure.ts';
import type { BranchRequest } from '../shared/engine.ts';
import type { Conversation, Message, WorkCopy } from '../shared/model.ts';
import type { Attachment } from '../shared/store.ts';
import type { SendRequest } from '../shared/engine.ts';
import type { Wake } from '../shared/model.ts';
import { settle } from './conversations/load.ts';
import { nativePath } from '../projects/project/git.ts';
import { folderOf } from './library/folder.ts';
import { copyProjectAttachments } from './move_chat.ts';
import { researchPhase } from './research.ts';
import type { RoutingPlus } from './routing.ts';
import { lessonsOf } from './lessons.ts';
import { inherit } from './native_fork.ts';
import { partsOf } from './parts.ts';
import { sentTexts } from './sent.ts';

const isFolder = async (path: string): Promise<boolean> => readdir(path).then(() => true, () => false);

/** The chat folder without Faber's and git's own, links, and names the rules never let be read. */
async function copyFolder(from: string, to: string): Promise<void> {
  await mkdir(to, { recursive: true }).catch(() => {});
  for (const entry of await readdir(from, { withFileTypes: true }).catch(() => [])) {
    const { name } = entry;
    if (name === '.faber' || name === '.git' || entry.isSymbolicLink() || !(await allows(from, 'Read', { file_path: name }))) continue;
    if (entry.isDirectory()) await copyFolder(join(from, name), join(to, name));
    else await copyFile(join(from, name), join(to, name)).catch(() => {});
  }
}

/** The send of a retried request that keeps the approval it carried (the lane of turns gives it). */
export type Resend = (request: SendRequest, wake: Wake) => Promise<string>;

/** Both commands of the screen; wired by the lane of turns. */
export async function branch(s: Services, req: BranchRequest, here: boolean, resend?: Resend): Promise<string> {
  const source = await s.conversations.open(req.conversationId).catch(() => {
    throw new Fail('error.messageGone');
  });
  if (source.temporary) throw new Fail('error.messageGone');
  const at = source.messages.findIndex((m) => m.id === req.messageId);
  if (at < 0) throw new Fail('error.messageGone');
  const id = s.newId();
  const retained = source.messages.slice(0, here ? at + 1 : at);
  const tools = retained.flatMap((m) => m.tools ?? []);
  // contract-request: `Store.transcripts`.
  const transcripts = (s.store as unknown as { readonly archive: { readonly transcripts: TranscriptStore } }).archive.transcripts;
  const calls = tools.flatMap((t): [string, number][] => (t.transcript ? [[t.id, t.transcript.pages]] : []));
  const details = tools.flatMap((t): [string, number][] => (t.detail ? [[t.id, t.detail.pages]] : []));
  const apps = tools.flatMap((t): [string, number][] => (t.app?.result ? [[appKey(t.id), t.app.result.pages]] : []));
  const attachments = join(s.dataDir, 'attachments', id);
  const undo = async (): Promise<void> => {
    await rm(attachments, { recursive: true, force: true }).catch(() => {});
    await transcripts.removeConversation(id).catch(() => {});
  };
  try {
    await transcripts.copyCalls(source.id, id, calls);
    await transcripts.copyDetails(source.id, id, details);
    await partsOf(s).copy(source.id, id, retained);
    await sentTexts(s.dataDir).copy(source.id, id, retained);
    if (source.area === 'project') await copyProjectAttachments(s, source, id, source.messages.slice(0, at));
  } catch (e) {
    await undo();
    throw e;
  }

  const messages = cloned(retained) as Message[];
  const now = s.clock.now();
  for (const m of messages) {
    settle(m, now, s.newId);
    // A copy never ran, so nothing in it was cut by a close; the pull request stays the source's to follow, and the lesson's
    // line and card stay under the answer they came from.
    delete m.closed;
    delete m.follow;
    delete m.lesson;
  }
  let title = source.title;
  while (title.startsWith('↳ ')) title = title.slice(2);
  const draft = {
    title: `↳ ${title}`,
    branchOf: { conversationId: source.id, messageId: req.messageId },
    messages,
    ...(source.workingFolder === undefined ? {} : { workingFolder: source.workingFolder }),
    // The offer was made on the way to these messages; a copy, retry or edit does not get a second one.
    ...(source.biggerOffered === undefined ? {} : { biggerOffered: source.biggerOffered }),
    // A branch keeps the source's own level, never its grants (board F08).
    ...(source.access ? { access: ownAccess(source.access.level) } : {}),
  } as unknown as Conversation;
  const vendor = req.choice.vendor === 'claude' || req.choice.vendor === 'codex' ? req.choice.vendor : messages.at(-1)?.vendor;
  if (vendor) inherit(source as Conversation, draft, vendor);
  const pieces = source.pieceValues?.filter((v) => messages.some((m) => m.id === v.messageId));
  if (pieces?.length) draft.pieceValues = pieces;

  const { id: _none, ...fields } = draft;
  const create = async (copy: WorkCopy | null): Promise<void> => {
    s.conversations.create({ ...fields, id, area: source.area, ...(source.projectId === undefined ? {} : { projectId: source.projectId }), ...(copy ? { copy } : {}) });
  };
  try {
    // A project's conversation gets a copy of its own, from the work of its source.
    await (source.area === 'project' ? s.copies.branched(source.id, { id, title: req.text }, create) : create(null));
  } catch (e) {
    await undo();
    throw e;
  }
  if (source.area === 'chat') {
    await s.store.groups.change((all) =>
      all.some((g) => g.conversationIds.includes(source.id)) ? all.map((g) => (g.conversationIds.includes(source.id) ? { ...g, conversationIds: [...g.conversationIds, id] } : g)) : all,
    );
  }
  const from = folderOf(s, { ...source, workingFolder: source.workingFolder }) as string;
  const to = join(s.chatDir, id);
  // A moved project's earlier file cards still belong to its Chat workspace.
  if (source.workingFolder === undefined && (await isFolder(join(s.chatDir, source.id)))) await copyFolder(nativePath(join(s.chatDir, source.id)), nativePath(to));
  if (source.area === 'project') {
    const names = messages.flatMap((m) => m.attachments ?? []);
    if (names.length) {
      await mkdir(attachments, { recursive: true }).catch(() => {});
      for (const name of names) await copyFile(join(s.dataDir, 'attachments', source.id, name), join(attachments, name)).catch(() => {});
    }
  }
  // Apps' results may be large: copied behind. No app of the copy is drawn before its own session runs.
  if (apps.length) void transcripts.copyDetails(source.id, id, apps).catch(() => {});
  await s.conversations.saved(id);
  s.news.say('listed', { conversation: id });
  if (here) return id;

  // The resend carries what the selected message carried: its images and attached files. A chat workspace copy already holds
  // the files, so they are taken out of it and saved again under the same names by the send.
  const picked = source.messages[at]!;
  const kept = source.area === 'chat' ? join(from, 'attachments') : join(s.dataDir, 'attachments', source.id);
  const files: Attachment[] = [];
  for (const name of picked.attachments ?? []) {
    const bytes = await readFile(join(kept, name)).catch(() => undefined);
    if (!bytes) continue;
    if (source.area === 'chat') await rm(join(to, 'attachments', name), { force: true }).catch(() => {});
    files.push({ name, base64: bytes.toString('base64') });
  }
  const request: SendRequest = {
    conversationId: id,
    area: source.area,
    ...(source.projectId === undefined ? {} : { projectId: source.projectId }),
    text: req.text,
    images: picked.images ? [...picked.images] : [],
    files,
    choice: req.choice,
  };
  // A retry keeps the research approval; an edited request or an ordinary plan retry is not research.
  const wake = req.text === picked.text && researchPhase(source.messages.slice(0, at + 1), 'ask') === 'report' ? picked.wake : undefined;
  if (wake && !resend) throw new Fail('error.host.notPorted', 'retry of an approved research');
  const sent = await (wake && resend ? resend(request, wake) : s.turns.send(request));
  const answer = source.messages[at + 1];
  // contract-request: `redone` in the port `routing`.
  if (picked.role === 'user' && answer?.role === 'assistant') (s.routing as Partial<RoutingPlus>).redone?.(answer, at === 0 && req.text === picked.text, req.choice);
  // The same request asked again says the answer was not the one to learn from.
  if (answer?.lesson) void lessonsOf(s).retried(source.id, answer.id).catch(() => s.log('a lesson was not taken back'));
  return sent;
}

/** "Branch from here": the answer's messages, and the title as the text that is never sent. */
export async function branchHere(s: Services, conversationId: string, messageId: string): Promise<string> {
  const title = (await s.conversations.open(conversationId).catch(() => undefined))?.title;
  if (title === undefined) throw new Fail('error.messageGone');
  return branch(s, { conversationId, messageId, text: title, choice: { vendor: 'auto' } }, true);
}
