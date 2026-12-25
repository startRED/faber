// Moving a Chat into a project. Its next turn starts a project session with the visible history.
import { mkdir, open, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { writeFault } from '../lib/files.ts';
import { checkedFolder, hostWriteAllowed } from '../store/permissions.ts';
import { exists } from '../store/records.ts';
import { insideFolder } from '../store/workspace.ts';
import type { Services, Turns } from '../contract/ports.ts';
import type { Read } from '../contract/state.ts';
import { Fail } from '../shared/failure.ts';
import type { Conversation, Message } from '../shared/model.ts';
import { nativePath } from '../projects/project/git.ts';
import { folderOf } from './library/folder.ts';
import type { WithAsking } from './helpers.ts';
import { unlessMissing } from './not_ported.ts';

const fault = (e: unknown): never => {
  throw writeFault(e);
};

/** Copies referenced attachments before a move or branch publishes their new project locations; the originals stay. */
export async function copyProjectAttachments(s: Services, source: Read, id: string, messages: readonly Readonly<Message>[]): Promise<void> {
  const chat = source.area === 'chat';
  // The rules read plain paths, and the chat folder may come in Windows' long form.
  const root = nativePath(chat ? (folderOf(s, source) as string) : s.dataDir);
  const target = join(s.dataDir, 'attachments', id);
  for (const name of new Set(messages.flatMap((m) => m.attachments ?? []))) {
    const from = await insideFolder(root, chat ? `attachments/${name}` : `attachments/${source.id}/${name}`);
    const relative = `attachments/${id}/${name}`;
    // Faber's own folder of the chat is made at its first turn: without it the file is lost, and no place was refused.
    if (chat && source.workingFolder === undefined && !(await exists(root))) throw new Fail('error.store.read');
    if (from === undefined || !hostWriteAllowed(nativePath(s.dataDir), relative)) throw new Fail('error.projectSandbox');
    await mkdir(target, { recursive: true }).catch(fault);
    const temporary = join(target, `${s.newId()}.tmp`);
    const file = await open(temporary, 'wx').catch(fault);
    try {
      try {
        const input = await open(from, 'r').catch(() => {
          throw new Fail('error.store.read');
        });
        await file.writeFile(input.createReadStream()).catch(fault).finally(() => input.close());
        await file.sync().catch(fault);
      } finally {
        await file.close().catch(fault);
      }
      await mkdir(dirname(join(s.dataDir, relative)), { recursive: true }).catch(fault);
      await rename(temporary, join(s.dataDir, relative)).catch(fault);
    } finally {
      await rm(temporary, { force: true });
    }
  }
}

// contract-request: `Turns.moving`.
export interface WithMoves {
  /** Has the conversation until the answer is called: a message sent meanwhile waits. */
  moving(conversation: string): () => void;
}

/** In the running list too: a request the person has not answered, or a wait the agent declared. */
const busy = (s: Services, c: Read): boolean =>
  unlessMissing(() => (s.helpers as Partial<WithAsking>).asking?.(c.id) ?? false, false) ||
  s.turns.running().items.some((item) => item.conversationId === c.id) || s.turns.busy(c.id) || s.turns.current(c.id) !== undefined || Boolean(c.queued?.length) || Boolean(c.keepGoing) || c.messages.some((m) => m.status === 'streaming') || s.changes.writing(c.id);

/** Wired by the lane of turns as the `move_to_project` command. Its second argument is checked as it was. */
export async function moveToProject(s: Services, id: string, projectId: string): Promise<Read> {
  const record = await s.conversations.open(id);
  if (record.temporary || record.area !== 'chat' || record.archivedAt !== undefined) throw new Fail('error.moveChat.unavailable');
  if (s.changes.blocked(id)) throw new Fail('error.rewind.busy');
  if (busy(s, record)) throw new Fail('error.moveChat.busy');
  // No turn starts while its files are copied: what is said meanwhile waits, and goes out in the project.
  const over = (s.turns as Turns & WithMoves).moving(id);
  try {
    return await move(s, id, projectId);
  } finally {
    over();
  }
}

async function move(s: Services, id: string, projectId: string): Promise<Read> {
  const project = s.store.projects.now().find((p) => p.id === projectId);
  if (!project) throw new Fail('error.projectGone');
  if ((await checkedFolder(project.path)) === null) throw new Fail('error.workingFolder');
  // contract-request: `Store.moveChatToProject` and the generation of the next write.
  const store = s.store as unknown as {
    readonly archive: { nextGeneration(id: string): number };
    moveChatToProject(c: Conversation, generation: number, ready: () => Promise<void>): Promise<boolean>;
  };
  // Its own folder is made when it is first needed, as before every turn: a file that is not there is told as such.
  await s.conversations.folder(id).catch(() => {});
  // What is in memory is on disk before the new record is written over it.
  await s.conversations.saved(id);
  for (let attempt = 0; ; attempt++) {
    const generation = store.archive.nextGeneration(id);
    const source = await s.conversations.open(id);
    const moved = { ...source, messages: [...source.messages] } as unknown as Conversation;
    change(moved, project.id);
    if (await store.moveChatToProject(moved, generation, () => copyProjectAttachments(s, source, id, source.messages))) break;
    if (attempt === 1) throw new Fail('error.store.write');
  }
  s.sessions.retire(id, true);
  s.conversations.edit(id, 'conversations', (c) => change(c as unknown as Conversation, project.id));
  // Written last, so nothing saved meanwhile from the old record stands over the move.
  await s.conversations.saved(id);
  s.news.say('listed', { conversation: id });
  return s.conversations.get(id) as Read;
}

/** The old folder stays for file cards; project sessions resolve their folder by themselves. */
function change(c: Conversation & { commands?: unknown; reported?: unknown }, projectId: string): void {
  c.area = 'project';
  c.projectId = projectId;
  c.projectStartPending = true;
  c.sessions = {};
  delete c.sessionKits;
  delete c.tentative;
  if (c.nativeFork !== undefined) {
    delete c.nativeFork;
    c.rewindNotice = 'note.rewind.savedMessages';
  }
  delete c.costBase;
  delete c.commands;
  delete c.context;
  delete c.reported;
  delete c.commandGate;
}
