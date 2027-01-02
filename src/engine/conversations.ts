// The conversations in memory and their files. The one record of each lives here: everybody reads it, and changes it through
// `edit`, `message`, `tool` and `append`, which also save it. What a change means belongs to the module that asked for it.
//
// A conversation is written from its first message on: one still being typed is only in memory, and goes with its session.
import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdir, realpath } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { runState } from '../core/conversation_state.ts';
import { cleanName, endedCurrent } from '../core/model.ts';
import { VERSION } from '../drivers/persona.ts';
import { within } from '../drivers/runner.ts';
import { coalesced } from '../lib/coalesce.ts';
import { validId } from '../lib/ids.ts';
import { keyedMutex } from '../lib/mutex.ts';
import type { Call, HandlersOf } from '../contract/handlers.ts';
import { setArchived } from './archive.ts';
import { installHold } from './install_gate.ts';
import { checked as checkedFolder, folderOf } from './library/folder.ts';
import { moveToProject } from './move_chat.ts';
import { keepFamily } from './versions.ts';
import type { Conversations, ModuleFactory } from '../contract/ports.ts';
import type { LiveConversation, Read } from '../contract/state.ts';
import { Fail } from '../shared/failure.ts';
import type { ConversationRow } from '../shared/host.ts';
import type { Conversation, Message, RunState, Summary, ToolUse } from '../shared/model.ts';
import { editable } from '../store/messages.ts';
import type { Newest } from '../store/records.ts';
import { summary } from '../store/row.ts';
import { ownedFiles } from './conversations/attachments.ts';
import { LATER } from './conversations/later.ts';
import { leftoversOf } from './conversations/leftovers.ts';
import { afterReading, atRest, freezeTools } from './conversations/load.ts';
import { conversationReads, readRunState } from './conversations/reads.ts';
import { rowsOf } from './conversations/rows.ts';
import { typedTitle } from './conversations/title.ts';
import { PAGE, shownConversation, shownMessage } from './conversations/view.ts';
import { unlessMissing } from './not_ported.ts';
import { waitsForCommand } from './plans/members.ts';
import { besideOf } from './side.ts';

const SAVE_AFTER = 100;
/** What was read or written this recently is likely to be asked for again. */
const RECENT = 15 * 60_000;
const LET_GO_EVERY = 5 * 60_000;
const CLOSING = 3_000;
const WRITE_LIMIT = 20_000;
/** A save that failed is tried again by itself: until it goes through, only memory has the change. */
const RETRY_AFTER = 5_000;
/** The longest the list is kept with no news of a change: a done card leaves it by the clock alone. */
const LIST_KEPT = 1_000;

interface Entry {
  readonly record: LiveConversation;
  holds: number;
  /** It has a file, or is to have one: false while it is only being typed. */
  kept: boolean;
}

const gone = (): Fail => new Fail('error.conversationGone');
const isGone = (e: unknown): boolean => e instanceof Fail && e.key === 'error.conversationGone';
/** Why a deletion was refused, when the screen has something to say or ask about it. */
const KEPT_WHY = new Set(['error.copy.unsaved', 'error.rewind.deleteRecovery', 'reason.runApp.stopFailed', 'error.host.notPorted']);
const saveKey = (e: unknown): string => (e instanceof Fail && e.key === 'error.store.full' ? 'error.chat.saveFull' : 'error.chat.saveFailed');

export const conversations: ModuleFactory<'conversations'> = (s) => {
  const memory = new Map<string, Entry>();
  const reading = new Map<string, Promise<Read>>();
  /** The ones whose last save failed: the screen hears of the first, and of another only once all of them were saved. */
  const failing = new Set<string>();
  /** The ones whose file was not replaced at the last try. Known before anybody hears of the failure. */
  const refused = new Set<string>();
  const retries = new Map<string, () => void>();
  /** What the CLIs of one that left memory said their commands are: only a session hears it, and the file never has it. */
  const commandsOf = new Map<string, LiveConversation['commands']>();
  const installing = installHold(s);
  /** Deleted in this run. One that was being opened meanwhile must not come back without a file. */
  const removed = new Set<string>();
  const leftovers = leftoversOf(s, () => [...memory.values()].map(({ record }) => record));
  let onScreen: string | undefined;
  /** The list as last built, with the last rows made of it, until something may have changed one. */
  let built: { readonly at: number; readonly list: readonly Summary[]; last?: { readonly asked: string; readonly rows: ConversationRow[] } } | undefined;
  const changed = (): void => void (built = undefined);
  let cancelLetGo = (): void => {};

  // Drafts and piece choices stay private until their writes succeed. The next snapshot must wait for that decision too.
  const writes = keyedMutex();
  const inOrder = (id: string, work: () => Promise<void>): Promise<void> => {
    if (!writes.busy(id)) return writes.run(id, work);
    const late = Promise.withResolvers<never>();
    let expired = false;
    const cancel = s.clock.after(WRITE_LIMIT, () => {
      expired = true;
      late.reject(new Fail('error.store.write'));
    });
    const next = writes.run(id, () => {
      cancel();
      return expired ? undefined : work();
    });
    return Promise.race([next, late.promise]);
  };
  const write = async (id: string, draft?: LiveConversation): Promise<void> => {
    const entry = memory.get(id);
    if (dropping.has(id)) return;
    if (!entry || (!entry.kept && !draft)) return void failing.delete(id);
    // One that failed already is not waited for at each change: whoever clicks would wait for nothing. The retry comes by itself.
    const patient = !refused.has(id);
    refused.add(id);
    await s.store.conversations.write(draft ?? entry.record, patient);
    if (draft && failing.has(id) && saves.pending(id)) return;
    refused.delete(id);
    failing.delete(id);
    stopRetry(id);
  };
  const saveFailed = (id: string, error: unknown): void => {
    const key = saveKey(error);
    if (failing.size === 0) s.tell({ type: 'saveFailed', key });
    if (!failing.has(id)) s.log(`a conversation could not be saved: ${key}`);
    failing.add(id);
    if (retries.has(id)) return;
    const again = (): void => {
      retries.delete(id);
      // The scheduled retry can wait out a short Windows file lock again, without doing so on every edit.
      refused.delete(id);
      if (memory.has(id)) saves.mark(id);
    };
    retries.set(id, s.clock.after(RETRY_AFTER, again));
  };
  const stopRetry = (id: string): void => {
    retries.get(id)?.();
    retries.delete(id);
  };
  const saves = coalesced(s.clock, SAVE_AFTER, (id) => inOrder(id, () => write(id)), saveFailed);
  /** The conversations changed by the work that runs now, for `savedBy`. */
  const changedBy = new AsyncLocalStorage<{ ids: Set<string>; draft: boolean }>();
  const touch = (entry: Entry, wait = SAVE_AFTER): void => {
    changed();
    if (entry.record.messages.length > 0) entry.kept = true;
    if (!entry.kept) return;
    saves.mark(entry.record.id, wait);
    changedBy.getStore()?.ids.add(entry.record.id);
  };
  const saveNow: Conversations['saved'] = async (id, pieces) => {
    const entry = memory.get(id);
    if (!entry) {
      if (pieces) throw gone();
      return;
    }
    // A conversation being deleted is not written any more: whoever asked must not go on as if it were.
    if (dropping.has(id)) throw gone();
    if (pieces) return inOrder(id, async () => {
      if (memory.get(id) !== entry || dropping.has(id)) throw gone();
      const previous = entry.record.pieceValues;
      const late = Promise.withResolvers<never>();
      const cancel = s.clock.after(WRITE_LIMIT, () => late.reject(new Fail('error.store.write')));
      try {
        const saving = s.store.conversations.write({ ...entry.record, pieceValues: pieces }, true);
        await Promise.race([saving, late.promise]);
        if (memory.get(id) !== entry || entry.record.pieceValues !== previous) throw gone();
        entry.record.pieceValues = pieces;
      } finally {
        cancel();
      }
    });
    // Everything changed so far is on the disk already. Written again it would lose what a later Faber put in the file.
    if (entry.kept && !saves.pending(id)) {
      if (writes.busy(id)) await inOrder(id, async () => {});
      return;
    }
    entry.kept = true;
    changed();
    saves.mark(id);
    try {
      await saves.flush(id);
    } catch (e) {
      saveFailed(id, e);
      throw new Fail(saveKey(e));
    }
    if (dropping.has(id)) throw gone();
  };

  const savedBy: Conversations['savedBy'] = async (work, atMost, draft) => {
    const mine = { ids: new Set<string>(), draft: draft === true };
    const answer = await changedBy.run(mine, work);
    const saved = Promise.all([...mine.ids].map((id) => (mine.draft ? saveNow(id) : saves.flush(id).catch((e: unknown) => saveFailed(id, e)))));
    if (atMost === undefined) await saved;
    else {
      const late = Promise.withResolvers<void>();
      const cancel = s.clock.after(atMost, late.resolve);
      await Promise.race([saved, late.promise]);
      cancel();
    }
    return answer;
  };

  for (const name of ['listed', 'turnStarted', 'turnEnded', 'running'] as const) s.news.on(name, changed);
  // A crash right after a reply ended must not bring it back as one that was cut.
  s.news.on('turnEnded', ({ conversation }) => {
    if (saves.pending(conversation)) void saveNow(conversation).catch(() => {});
  });
  let telling = false;
  const listed = (id?: string): void => s.news.say('listed', id === undefined ? {} : { conversation: id });
  s.news.on('listed', () => {
    if (telling) return;
    telling = true;
    queueMicrotask(() => {
      telling = false;
      s.tell({ type: 'list' });
    });
  });

  const read = async (id: string, newest?: Newest): Promise<Read> => {
    let found = validId(id) ? await s.store.conversations.read(id, newest) : null;
    if (found && !(await s.store.conversations.current(id, found.version))) {
      found = await s.store.conversations.read(id);
      if (found && !(await s.store.conversations.current(id, found.version))) throw new Fail('error.store.read');
    }
    if (removed.has(id)) throw gone();
    // Made or read by someone else while the disk answered: there is only ever one record.
    const made = memory.get(id);
    if (made) return made.record;
    if (!found) throw gone();
    const record: LiveConversation = afterReading(found.conversation, s.clock.now(), s.newId);
    const commands = commandsOf.get(id);
    if (commands && commandsOf.delete(id)) record.commands = commands;
    memory.set(id, { record, holds: 0, kept: true });
    changed();
    return record;
  };

  const readOnce = (id: string, newest?: Newest): Promise<Read> => {
    const under = reading.get(id) ?? read(id, newest).finally(() => reading.delete(id));
    reading.set(id, under);
    return under;
  };

  const change = (id: string, make: (entry: Entry) => boolean, wait?: number): boolean => {
    const entry = memory.get(id);
    if (!entry || !make(entry)) return false;
    touch(entry, wait);
    return true;
  };
  const changeMessage = (id: string, message: string, make: (message: Message) => void, wait?: number): boolean =>
    change(id, ({ record }) => {
      const index = record.messages.findLastIndex((m) => m.id === message);
      if (index < 0) return false;
      make(editable(record, index));
      return true;
    }, wait);

  const summaryOf = (record: LiveConversation): Summary => {
    const { ended, state: _state, ...row } = summary(record);
    // One that left a command running (a dev server) is not at work; one that waits for its command is.
    const working = record.messages.length > 0 ? { state: runState(record, s.turns.current(record.id) !== undefined || waitsForCommand(s, record)) } : {};
    return { ...row, ...working, ...(ended && endedCurrent(ended, s.clock.now()) ? { ended } : {}) };
  };
  const build = (): Summary[] => {
    const rows = new Map(s.store.conversations.list().map((row) => [row.id, row]));
    for (const { record, kept } of memory.values()) {
      if (!kept || record.temporary) rows.delete(record.id);
      else rows.set(record.id, summaryOf(record));
    }
    return [...rows.values()]
      .filter((row) => row.title !== '')
      .map(({ followUps, ...row }) => {
        const ready = followUps?.length ? unlessMissing(() => s.plans.followUps(row.id), []) : [];
        return ready.length ? { ...row, followUps: [...ready] } : row;
      })
      // Nothing runs a conversation that is not in memory.
      .map((row) => (row.state === 'working' && !memory.has(row.id) ? { ...row, state: 'interrupted' as const } : row))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  };
  const current = (): NonNullable<typeof built> => {
    const at = s.clock.steady();
    return built && at - built.at < LIST_KEPT ? built : (built = { at, list: build() });
  };
  const list = (): readonly Summary[] => current().list;

  /** Where a session may start: what was checked is what is used, and a link put there since may lead somewhere else. */
  const checked = async (folder: string): Promise<string> => {
    const real = await checkedFolder(s, folder);
    if (real === undefined) throw new Fail('error.workingFolder');
    return real;
  };
  /** The Chat's own folder, made when it is first needed. One that a link put there leads somewhere else is refused. */
  const chatFolder = async (id: string): Promise<string> => {
    const folder = join(s.chatDir, id);
    await mkdir(folder, { recursive: true }).catch(() => {
      throw new Fail('error.projectSandbox');
    });
    try {
      const [root, real] = await Promise.all([realpath(s.chatDir), realpath(folder)]);
      if (relative(root, real) !== id || relative(root, real).includes(sep)) throw gone();
      return await checked(real);
    } catch {
      throw new Fail('error.workingFolder');
    }
  };

  const workingChatFolder = ({ id, workingFolder }: Read): Promise<string> => workingFolder === undefined ? chatFolder(id) : checked(workingFolder);

  const forget = (id: string, deleted: boolean): void => {
    memory.delete(id);
    changed();
    failing.delete(id);
    refused.delete(id);
    stopRetry(id);
    if (deleted) removed.add(id);
    if (deleted) commandsOf.delete(id);
    if (onScreen === id) onScreen = undefined;
    s.news.say('gone', { conversation: id, removed: deleted });
  };
  /** Answers how to take it back, which leaves alone what else happened to the groups meanwhile. */
  const leaveGroups = async (id: string): Promise<() => Promise<void>> => {
    const places = new Map<string, number>();
    // Recovery can put the chat back in its group before the change runs.
    await s.store.groups.change((all) => {
      for (const g of all) {
        const at = g.conversationIds.indexOf(id);
        if (at >= 0) places.set(g.id, at);
      }
      return places.size ? all.map((g) => (places.has(g.id) ? { ...g, conversationIds: g.conversationIds.filter((c) => c !== id) } : g)) : all;
    });
    if (!places.size) return async () => {};
    return async () => {
      await s.store.groups.change((all) =>
        all.some((g) => g.conversationIds.includes(id))
          ? all
          : all.map((g) => (places.has(g.id) ? { ...g, conversationIds: g.conversationIds.toSpliced(places.get(g.id)!, 0, id) } : g)),
      );
    };
  };
  /** Being deleted: nothing new begins there. A restore under way may still finish, and save. */
  const leaving = new Set<string>();
  /** Its deletion went past the last look: its record is not written any more. */
  const dropping = new Set<string>();
  const removing = new Map<string, Promise<void>>();
  const remove = (id: string, discard = false, known?: Conversation): Promise<void> => {
    const pending = removing.get(id);
    // The person's word to lose the work of its copy counts also when the first deletion stops for want of it.
    if (pending) return discard ? pending.catch(() => remove(id, true, known)) : pending;
    const task = removeOnce(id, discard, known).finally(() => removing.delete(id));
    removing.set(id, task);
    return task;
  };
  const removeOnce = async (id: string, discard: boolean, known?: Conversation): Promise<void> => {
    if (!validId(id)) return;
    const head = memory.get(id)?.record ?? known ?? (await s.store.conversations.head(id).catch(() => {
      throw new Fail('error.chat.deleteFailed');
    }));
    // A restore of it that was cut has to be finished first: only its record says how.
    const mayRemove = async (): Promise<void> => unlessMissing(() => s.changes.mayRemove(id), undefined);
    await mayRemove();
    // What still writes in its folder ends before that folder is judged.
    s.helpers.leave(id);
    // Those beside it work in the same folder, and go with it.
    const beside = besideOf(s, id).map((c) => c.id);
    // One at work there is work of its copy: the person's word comes before it is stopped.
    const besideWorks = (): boolean => !discard && head?.copy !== undefined && besideOf(s, id).some((side) => s.turns.busy(side.id));
    if (besideWorks()) throw new Fail('error.copy.unsaved');
    for (const side of beside) {
      if (s.turns.busy(side)) s.turns.interrupt(side, true);
      s.sessions.retire(side, true);
    }
    // Work found nowhere else but in its copy is never deleted without the person's word.
    const copy = head?.copy ? await s.copies.release(id, discard) : undefined;
    let putBack = async (): Promise<void> => {};
    let draft: Entry | undefined;
    try {
      if ((head?.area === 'chat' && !head.temporary) || s.store.groups.now().some((g) => g.conversationIds.includes(id))) putBack = await leaveGroups(id);
      // The app it runs has files open there, and may hold them for a moment after it was told to end.
      await s.apps.end({ conversation: id, ...(head?.copy && { copy: head.copy.path }) });
      // A restore may have begun while git looked and the app ended: that one is waited for, and no other begins.
      leaving.add(id);
      await mayRemove();
      // One may have begun there while git looked.
      if (besideWorks() || (copy && !copy.stands())) throw new Fail('error.copy.unsaved');
      dropping.add(id);
      // Its process goes first: a turn still running would write the record again.
      s.sessions.retire(id, true);
      // An unsaved draft goes with its session, before folder cleanup can yield to another start.
      const entry = memory.get(id);
      if (entry && !entry.kept && entry.holds === 0 && entry.record.area === 'chat' && !entry.record.temporary) {
        draft = entry;
        memory.delete(id);
      }
      await saves.drop(id);
      // Dropping blocks new writes. Drain the earlier ones without making shutdown wait for deletion.
      if (writes.busy(id)) await inOrder(id, async () => {});
      const c = memory.get(id)?.record ?? head;
      await s.store.conversations.remove(id, head?.temporary, c?.temporary && c.temporaryAttachments?.length ? async () => {
        const root = c.area === 'chat' ? await workingChatFolder(c) : s.dataDir;
        return ownedFiles(root, c);
      } : undefined);
    } catch (e) {
      if (draft && !memory.has(id)) memory.set(id, draft);
      leaving.delete(id);
      dropping.delete(id);
      await putBack().catch(() => {});
      // What was not saved yet when its mark was dropped still has to be.
      const entry = memory.get(id);
      if (entry && !(head?.temporary && e instanceof Fail && e.key === 'error.store.corrupt')) touch(entry);
      // Its process may be gone already: the reply it was writing ends as a stopped one.
      if (entry && !s.sessions.live(id) && s.turns.busy(id)) s.turns.interrupt(id, true);
      listed(id);
      throw e instanceof Fail && KEPT_WHY.has(e.key) ? e : new Fail('error.chat.deleteFailed');
    }
    forget(id, true);
    leaving.delete(id);
    dropping.delete(id);
    copy?.drop();
    await keepFamily(s, id, head?.branchOf);
    // Temporary chats own only listed files. An unreadable record may have chosen this folder.
    if (head && !head.temporary) await leftovers.remove(id, head.workingFolder);
    listed(id);
    for (const side of new Set([...beside, ...besideOf(s, id).map((c) => c.id)])) await remove(side).catch(() => s.log('a conversation beside a deleted one was not deleted'));
  };
  const closeTemporary = async (id: string): Promise<void> => {
    const saved = validId(id) ? await s.store.conversations.head(id, true).catch(() => {
      throw new Fail('error.chat.deleteFailed');
    }) : undefined;
    const known = memory.get(id)?.record ?? saved;
    if (!known?.temporary) return;
    // A record another program put there is not the one the person closed: what is in memory says nothing of it.
    if (saved && !saved.temporary) throw new Fail('error.chat.deleteFailed');
    await remove(id, false, known);
  };
  const closeOtherTemporary: Conversations['closeOtherTemporary'] = async (keep?: string): Promise<void> => {
    const others = [...memory.values()].filter((e) => e.record.temporary && e.record.id !== keep);
    for (const { record } of others) await closeSaying(record.id);
  };
  /** One nobody asked to close: what stays behind is said to the screen. */
  const closeSaying = (id: string): Promise<void> => closeTemporary(id).catch((e: unknown) => s.tell({ type: 'saveFailed', key: e instanceof Fail ? e.key : 'error.chat.deleteFailed' }));

  /** `needed`: at work, or the one that started a conversation still in memory, which reports to it. */
  const unused = ({ record, holds, kept }: Entry, needed: ReadonlySet<string>): boolean => {
    const { id, messages, queued, keepGoing, compacting } = record;
    // A helper or a question on the side would end with it, also in an archived one, which is on no running list.
    if (unlessMissing(() => s.helpers.running(id).length > 0 || s.helpers.asking(id), false)) return false;
    if (holds > 0 || id === onScreen || needed.has(id) || queued?.length || keepGoing || compacting || record.temporary) return false;
    const asked = messages.findLast((m) => m.role === 'user' && !m.wake);
    return !kept || !asked || s.clock.now() - asked.at >= RECENT;
  };
  /** A conversation holds every step it ever took, so one nobody uses goes back to its file. */
  const letGo = async (): Promise<void> => {
    const needed = () => new Set([...s.turns.running().items.map((item) => item.conversationId), ...[...memory.values()].flatMap(({ record }) => [record.startedBy ?? [], record.sideOf ?? []].flat())]);
    for (const entry of [...memory.values()].filter((e) => unused(e, needed()))) {
      const { id } = entry.record;
      if (!(await saves.flush(id).then(() => true, () => false))) continue;
      if (memory.get(id) === entry && !leaving.has(id) && !saves.pending(id) && !writes.busy(id) && unused(entry, needed())) {
        if (entry.record.commands) commandsOf.set(id, entry.record.commands);
        forget(id, false);
      }
    }
  };
  const letGoLater = (): void => {
    cancelLetGo = s.clock.after(LET_GO_EVERY, () => {
      void letGo();
      letGoLater();
    });
  };

  const port: Conversations = {
    closeOtherTemporary,
    get: (id) => memory.get(id)?.record,
    async open(id) {
      return memory.get(id)?.record ?? readOnce(id);
    },
    *loaded() {
      for (const { record } of memory.values()) yield record;
    },
    listed: list,
    leaving: (id) => leaving.has(id),
    hold(id) {
      const entry = memory.get(id);
      if (!entry) throw gone();
      entry.holds++;
      let held = true;
      return () => {
        if (held) entry.holds--;
        held = false;
      };
    },
    edit: (id, _owner, make) =>
      change(id, ({ record }) => {
        make(record as never);
        return true;
      }),
    message: (id, message, make) => changeMessage(id, message, make),
    messageLater: (id, message, make) => changeMessage(id, message, make, LATER),
    tool: (id, call, make) => {
      const message = memory.get(id)?.record.messages.findLast((m) => m.tools?.some((t) => t.id === call));
      if (!message) return false;
      return changeMessage(id, message.id, (m) => {
        m.tools = (m.tools ?? []).map((tool) => {
          if (tool.id !== call) return tool;
          const next: ToolUse = { ...tool };
          make(next);
          return Object.freeze(next);
        });
      });
    },
    restored: (id, saved) =>
      change(id, ({ record: c }) => {
        c.messages = saved.messages.map(freezeTools);
        if (saved.piece_values.length > 0) c.pieceValues = saved.piece_values;
        else delete c.pieceValues;
        for (const name of ['tentative', 'nativeFork', 'rewindNative', 'rewindNotice', 'reported', 'keepGoing', 'compacting', 'choice', 'plan', 'context', 'rewindSummary', 'queued'] as const) delete c[name];
        c.sessions = saved.native ? { codex: saved.native.thread } : {};
        if (saved.native) c.rewindNative = saved.native;
        else c.rewindNotice = 'note.rewind.savedMessages';
        if (saved.choice) c.choice = saved.choice;
        if (saved.plan) c.plan = saved.plan;
        if (saved.context) c.context = saved.context;
        if (saved.summary !== null) c.rewindSummary = saved.summary;
        if (saved.queued.length > 0) c.queued = saved.queued.map(({ sending: _sending, ...queued }) => queued);
        c.updatedAt = s.clock.now();
        return true;
      }),
    append: (id, messages) =>
      void change(id, ({ record }) => {
        record.messages.push(...messages.map(freezeTools));
        // Writing to an archived conversation brings it back.
        if (messages.some((m) => m.role === 'user')) delete record.archivedAt;
        return true;
      }),
    async appendSaved(id, messages) {
      const entry = memory.get(id);
      if (!entry) throw gone();
      const { kept, record } = entry;
      const { archivedAt } = record;
      port.append(id, messages);
      try {
        await saveNow(id);
      } catch (e) {
        const mine = new Set(messages);
        record.messages = record.messages.filter((m) => !mine.has(m));
        if (archivedAt !== undefined) record.archivedAt = archivedAt;
        entry.kept = kept;
        changed();
        throw e;
      }
    },
    saved: saveNow,
    async saveDraft(id, change) {
      const entry = memory.get(id);
      if (!entry) throw gone();
      const mine = changedBy.getStore();
      if (!mine?.draft) return void port.edit(id, 'turns', change);
      await inOrder(id, async () => {
        if (memory.get(id) !== entry || leaving.has(id)) throw gone();
        const before = entry.record.queued;
        const draft = { ...entry.record };
        change(draft);
        try {
          await write(id, draft);
        } catch (e) {
          saveFailed(id, e);
          throw new Fail(saveKey(e));
        }
        mine.draft = false;
        entry.kept = true;
        if (entry.record.queued !== before) return void port.edit(id, 'turns', change);
        entry.record.queued = draft.queued;
        entry.record.updatedAt = Math.max(entry.record.updatedAt, draft.updatedAt);
        changed();
      }).catch(async (e: unknown) => {
        // Stop removed the item while the draft was written. Flush only after releasing its place in the queue.
        if (!mine.draft && e instanceof Fail && e.key === 'error.queueChanged') {
          await within(saves.flush(id).catch((error: unknown) => saveFailed(id, error)), WRITE_LIMIT, undefined, s.clock);
        }
        throw e;
      });
    },
    savedBy,
    create(first) {
      const now = s.clock.now();
      const userName = cleanName(s.store.settings.now().userName ?? '');
      const record: LiveConversation = {
        title: '',
        ...(first.area === 'project' ? { projectStartPending: true } : {}),
        sessions: {},
        ...(userName === null ? {} : { userName }),
        personaVersion: VERSION,
        createdAt: now,
        updatedAt: now,
        messages: [],
        ...first,
        id: first.id ?? s.newId(),
      };
      const entry = { record, holds: 0, kept: false };
      memory.set(record.id, entry);
      touch(entry);
      return record;
    },
    remove: (id) => remove(id),
    archive: (id, on) => setArchived(s, id, on),
    async folder(id) {
      const c = await port.open(id);
      const { area, copy, projectId, sideOf } = c;
      // Beside another one, it works where that one does.
      if (sideOf !== undefined) return port.folder(sideOf);
      if (area === 'chat') return workingChatFolder(c);
      if (projectId === undefined) throw new Fail('error.projectGone');
      if (!copy) return s.projects.folder(projectId);
      const own = await folderOf(s, c);
      if (own === undefined) throw new Fail('error.projectGone');
      if (own === null) throw new Fail('error.copy.failed');
      return checked(own);
    },
    title(id, title, why) {
      const record = memory.get(id)?.record;
      if (!record || (why !== 'first' && !record.titledByFaber)) return;
      if (why === 'router' && title !== '') s.news.say('titled', { conversation: id });
      if (title === record.title) return;
      change(id, () => {
        record.title = title;
        record.titledByFaber = true;
        return true;
      });
      listed(id);
    },
    state: (id): RunState | null => s.turns.running().items.find((item) => item.conversationId === id)?.state ?? null,
  };

  const needsYou = (id: string): boolean => s.turns.needsYou(id);
  /** Long ones whose newest messages were shown and whose earlier ones then could not be read. */
  const brokenEarlier = new Set<string>();
  /** The newest messages of a long conversation, when they can be shown before the rest is read. */
  const newestOf = async (id: string): Promise<Conversation | undefined> => {
    if (memory.has(id) || reading.has(id) || brokenEarlier.has(id)) return undefined;
    const { promise, resolve } = Promise.withResolvers<Conversation | undefined>();
    // Read whole first, or not at all: `show` hears of that as if nobody had asked for less.
    void readOnce(id, { count: PAGE, hear: (c) => resolve(atRest(c) ? c : undefined) }).then(() => resolve(undefined), () => resolve(undefined));
    const newest = await promise;
    if (!newest) return undefined;
    // One beside another leaves that one on the screen.
    const beside = newest.sideOf !== undefined;
    if (!beside) await closeOtherTemporary(id);
    // Read whole meanwhile, it may have changed since; and nobody changes it before that.
    if (memory.has(id) || !reading.has(id)) return undefined;
    if (!beside) onScreen = id;
    void readOnce(id).then(
      () => {
        s.news.say('work', { conversation: id });
        void letGo();
        s.turns.shrink(id);
      },
      () => {
        if (removed.has(id)) return;
        // The screen asks again, and hears that it cannot be read.
        brokenEarlier.add(id);
        s.tell({ type: 'lagged' });
      },
    );
    const shown = shownConversation(newest, PAGE, false);
    const commands = commandsOf.get(id);
    return { ...shown, ...(commands ? { commands } : {}), earlier: (newest.earlier ?? 0) + (shown.earlier ?? 0) };
  };
  const show = async (id: string): Promise<Conversation | null> => {
    const newest = await newestOf(id);
    if (newest) return newest;
    const record = await port.open(id).catch((e: unknown) => {
      // One that cannot be read has a row of its own in the list, which says so and offers what to do.
      if (isGone(e) || (e instanceof Fail && e.key === 'error.conversationDamaged')) return undefined;
      throw e;
    });
    if (!record) return null;
    if (record.sideOf === undefined) {
      await closeOtherTemporary(id);
      onScreen = id;
    }
    // One that was closed may wait for the person since before: the running list takes it now.
    s.news.say('work', { conversation: id });
    void letGo();
    s.turns.shrink(id);
    // Nothing waits between this copy and its answer, so no update of the reply can come in between.
    return memory.get(id)?.record === record ? shownConversation(record, PAGE, needsYou(id)) : null;
  };
  const reads = conversationReads(s);
  /** What each one in the running list is doing, without those that only wait. */
  const running = (): Map<string, RunState> =>
    new Map(s.turns.running().items.flatMap((item) => {
      const state = readRunState(s, item);
      return state === undefined ? [] : [[item.conversationId, state] as const];
    }));
  const handlers: HandlersOf<'conversations'> = {
    open: ({ id }) => show(id),
    async messages_before({ id, messageId }) {
      const record = await port.open(id).catch(() => undefined);
      const at = record?.messages.findIndex((m) => m.id === messageId) ?? -1;
      return at < 0 ? null : (record?.messages.slice(Math.max(0, at - PAGE), at).map(shownMessage) ?? null);
    },
    conversations(filter) {
      const [now, states] = [current(), running()];
      const asked = JSON.stringify([filter, [...states]]);
      if (now.last?.asked !== asked) now.last = { asked, rows: rowsOf(now.list, states, filter) };
      return now.last.rows;
    },
    conversation: reads.conversation,
    conversation_headers: reads.headers,
    conversation_steps: reads.steps,
    conversation_command_results: reads.commandResults,
    tool_detail: reads.toolDetail,
    start_card: reads.startCard,
    async start_temporary_chat() {
      if (installing()) throw new Fail('error.update.activeOperations');
      const { id } = port.create({ area: 'chat', temporary: true });
      try {
        await saveNow(id);
      } catch (e) {
        forget(id, true);
        throw e;
      }
      await closeOtherTemporary(id);
      onScreen = id;
      return id;
    },
    close_chat: ({ id }) => closeTemporary(id),
    show_conversation: ({ id }) => s.shell('showConversation', { id }),
    async rename({ id, title }) {
      if (!(await port.open(id).catch(() => undefined))) return;
      const typed = typedTitle(title);
      change(id, ({ record }) => {
        if (typed === '') return true;
        record.title = typed;
        delete record.titledByFaber;
        return true;
      });
      listed(id);
    },
    async pin({ id, on, by }, { agent = by != null }: Call) {
      if (agent && !on) throw new Fail('error.session.refused', 'only the person unpins a conversation');
      const { pinnedAt, archivedAt } = await port.open(id);
      if (on === (pinnedAt !== undefined) || (on && archivedAt !== undefined)) return;
      change(id, ({ record }) => {
        if (on) record.pinnedAt = s.clock.now();
        else delete record.pinnedAt;
        return true;
      });
      listed(id);
    },
    async archive({ id, on, by }, { agent = by != null }: Call) {
      if (!agent) return setArchived(s, id, on);
      if (!on) throw new Fail('error.session.refused', 'only the person can bring an archived conversation back');
      // Without a token nobody knows whose conversation it is, so leaving the token out gives nothing.
      if (by == null) throw new Fail('error.session.agentOnly');
      return void (await s.siblings.archive(by, id));
    },
    async move_to_project({ id, projectId }) {
      const moved = await moveToProject(s, id, projectId);
      return shownConversation(moved, PAGE, needsYou(id));
    },
    remove: ({ id, discard }) => remove(id, discard ?? false),
    async seen({ id }) {
      if (!(await port.open(id)).ended) return;
      port.edit(id, 'turns', (c) => delete c.ended);
      listed(id);
    },
  };

  /** Retry a busy file and return the time left for the rest of this shutdown pass. */
  const saveAll = async (): Promise<number> => {
    const until = s.clock.steady() + CLOSING;
    const pending = Promise.all([...memory.keys()].filter(writes.busy).map((id) => writes.run(id, () => {})));
    while (s.clock.steady() < until) {
      const saved = Promise.all([saves.flushAll(), pending]).then(() => true, () => false);
      if (await within(saved, until - s.clock.steady(), false, s.clock)) return Math.max(0, until - s.clock.steady());
      const left = until - s.clock.steady();
      if (left <= 0) break;
      await new Promise<void>((again) => s.clock.after(Math.min(100, left), again));
    }
    s.log('some conversations could not be saved while closing');
    return 0;
  };
  return {
    port,
    handlers,
    async start() {
      letGoLater();
      // The previous run ended before it could remove them.
      for (const id of await s.store.conversations.temporaryIds()) await closeSaying(id);
      await leftovers.resume();
    },
    async stop() {
      cancelLetGo();
      for (const id of retries.keys()) stopRetry(id);
      // No clean-up begins while the rest is saved.
      const cleaned = leftovers.stop();
      // At once: the end of a Windows session gives a few seconds, and another module may take them all, as may a temporary
      // chat, which goes only after its app, git and a restore. A file held for a moment is tried again at once too.
      const left = await saveAll();
      // One file that is stuck does not leave the temporary chats behind.
      await within(Promise.all([closeOtherTemporary(), cleaned]), Math.max(left, 1_000), undefined, s.clock);
    },
    async last() {
      const left = await saveAll();
      await within(s.store.conversations.keepList(true).then(() => s.store.settled()), left, undefined, s.clock);
    },
  };
};
