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
import { coalesced } from '../lib/coalesce.ts';
import { validId } from '../lib/ids.ts';
import type { Call, HandlersOf } from '../contract/handlers.ts';
import { setArchived } from './archive.ts';
import type { WithAsking, WithClose } from './helpers.ts';
import { installHold } from './install_gate.ts';
import type { SiblingsPlus } from './siblings.ts';
import type { WithInputs } from './turns.ts';
import { moveToProject } from './move_chat.ts';
import { keepFamily } from './versions.ts';
import type { Changes, Conversations, ModuleFactory } from '../contract/ports.ts';
import type { ConversationFiles } from '../contract/store.ts';
import type { LiveConversation, Read } from '../contract/state.ts';
import { Fail } from '../shared/failure.ts';
import type { ConversationRow } from '../shared/host.ts';
import type { Conversation, Message, RunState, Summary, ToolUse } from '../shared/model.ts';
import { editable } from '../store/messages.ts';
import type { Newest } from '../store/records.ts';
import { checkedFolder } from '../store/permissions.ts';
import { summary } from '../store/row.ts';
import { appsOf } from './apps.ts';
import { removeOwned } from './conversations/attachments.ts';
import { LATER, type WithLater } from './conversations/later.ts';
import { type Leaving, leftoversOf } from './conversations/leftovers.ts';
import { afterReading, atRest, freezeTools } from './conversations/load.ts';
import { conversationReads, readRunState } from './conversations/reads.ts';
import { rowsOf } from './conversations/rows.ts';
import { typedTitle } from './conversations/title.ts';
import { PAGE, shownConversation, shownMessage } from './conversations/view.ts';
import { unlessMissing } from './not_ported.ts';
import { waitsForCommand } from './plans/members.ts';

const SAVE_AFTER = 100;
/** What was read or written this recently is likely to be asked for again. */
const RECENT = 15 * 60_000;
const LET_GO_EVERY = 5 * 60_000;
const CLOSING = 3_000;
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

// contract-request: `Conversations.closeOtherTemporary`.
export interface WithTemporary {
  /** Closes the temporary chats but this one. One that cannot be deleted stays, and the screen is told. */
  closeOtherTemporary(keep?: string): Promise<void>;
}
// contract-request: `Conversations.savedBy`.
export interface WithSavedBy {
  /**
   * Answers what `work` answers, once every conversation it changed is on the disk: only what it changed itself, whoever else
   * writes in the same one, and also a conversation it was never told of. A save that fails is no failure of the work: it is
   * tried again by itself, and the screen hears of the first one.
   */
  savedBy<T>(work: () => Promise<T>): Promise<T>;
}

// contract-request: `patient` in `write` of the store's conversations.
interface WithPatience {
  /** `patient` false does not wait for a file another program holds. */
  write(conversation: Conversation, patient?: boolean): Promise<void>;
}

// contract-request: `Conversations.leaving`.
export interface WithLeaving {
  /** Its deletion is past the last look, so nothing may begin in it that changes files. */
  leaving(id: string): boolean;
}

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

  const write = async (id: string): Promise<void> => {
    const entry = memory.get(id);
    if (!entry?.kept) return void failing.delete(id);
    // One that failed already is not waited for at each change: whoever clicks would wait for nothing. The retry comes by itself.
    const patient = !refused.has(id);
    refused.add(id);
    await (s.store.conversations as WithPatience).write(entry.record, patient);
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
      if (memory.has(id)) saves.mark(id);
    };
    retries.set(id, s.clock.after(RETRY_AFTER, again));
  };
  const stopRetry = (id: string): void => {
    retries.get(id)?.();
    retries.delete(id);
  };
  const saves = coalesced(s.clock, SAVE_AFTER, write, saveFailed);
  /** The conversations changed by the work that runs now, for `savedBy`. */
  const changedBy = new AsyncLocalStorage<Set<string>>();
  const touch = (entry: Entry, wait = SAVE_AFTER): void => {
    changed();
    if (entry.record.messages.length > 0) entry.kept = true;
    if (!entry.kept) return;
    saves.mark(entry.record.id, wait);
    changedBy.getStore()?.add(entry.record.id);
  };
  const saveNow = async (id: string): Promise<void> => {
    const entry = memory.get(id);
    if (!entry) return;
    // Everything changed so far is on the disk already. Written again it would lose what a later Faber put in the file.
    if (entry.kept && !saves.pending(id)) return;
    entry.kept = true;
    changed();
    saves.mark(id);
    try {
      await saves.flush(id);
    } catch (e) {
      saveFailed(id, e);
      throw new Fail(saveKey(e));
    }
  };

  const savedBy: WithSavedBy['savedBy'] = async (work) => {
    const mine = new Set<string>();
    const answer = await changedBy.run(mine, work);
    await Promise.all([...mine].map((id) => saves.flush(id).catch((e: unknown) => saveFailed(id, e))));
    return answer;
  };

  for (const name of ['listed', 'turnStarted', 'turnEnded', 'running'] as const) s.news.on(name, changed);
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

  // contract-request: `ConversationFiles.read` with `newest`.
  const files: { read(id: string, newest?: Newest): ReturnType<ConversationFiles['read']> } = s.store.conversations;
  const read = async (id: string, newest?: Newest): Promise<Read> => {
    let found = validId(id) ? await files.read(id, newest) : null;
    if (found && !(await s.store.conversations.current(id, found.version))) {
      found = await files.read(id);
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
    const real = await checkedFolder(folder);
    if (real === null) throw new Fail('error.workingFolder');
    return real;
  };
  /** The Chat's own folder, made when it is first needed. One that a link put there leads somewhere else is refused. */
  const chatFolder = async (id: string): Promise<string> => {
    const folder = join(s.chatDir, id);
    try {
      await mkdir(folder, { recursive: true });
      const [root, real] = await Promise.all([realpath(s.chatDir), realpath(folder)]);
      if (relative(root, real) !== id || relative(root, real).includes(sep)) throw gone();
      return await checked(real);
    } catch {
      throw new Fail('error.workingFolder');
    }
  };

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
    const places = new Map(s.store.groups.now().map((g) => [g.id, g.conversationIds.indexOf(id)] as const).filter(([, at]) => at >= 0));
    if (!places.size) return async () => {};
    await s.store.groups.change((all) => all.map((g) => (g.conversationIds.includes(id) ? { ...g, conversationIds: g.conversationIds.filter((c) => c !== id) } : g)));
    return async () => {
      await s.store.groups.change((all) =>
        all.some((g) => g.conversationIds.includes(id))
          ? all
          : all.map((g) => (places.has(g.id) ? { ...g, conversationIds: g.conversationIds.toSpliced(places.get(g.id)!, 0, id) } : g)),
      );
    };
  };
  /** The steps that can fail come first, so a deletion that stops leaves the conversation whole. */
  const leaving = new Set<string>();
  const remove = async (id: string, discard = false, known?: Conversation): Promise<void> => {
    if (!validId(id)) return;
    const head = memory.get(id)?.record ?? known ?? (await s.store.conversations.head(id).catch(() => {
      throw new Fail('error.chat.deleteFailed');
    }));
    // contract-request: `Changes.mayRemove`. A restore of it that was cut has to be finished first: only its record says how.
    const changes: Changes & { mayRemove?(conversation: string): Promise<void> } = s.changes;
    const mayRemove = async (): Promise<void> => void (await unlessMissing(() => changes.mayRemove?.(id), undefined));
    await mayRemove();
    // What still writes in its folder ends before that folder is judged.
    (s.helpers as unknown as WithClose).leave(id);
    // Work found nowhere else but in its copy is never deleted without the person's word.
    const copy = head?.copy ? await s.copies.release(id, discard) : undefined;
    let putBack = async (): Promise<void> => {};
    let folders: Leaving | undefined;
    try {
      putBack = await leaveGroups(id);
      // The app it runs has files open there, and may hold them for a moment after it was told to end.
      await appsOf(s)?.end({ conversation: id, ...(head?.copy && { copy: head.copy.path }) });
      // A restore may have begun while git looked and the app ended: that one is waited for, and no other begins.
      leaving.add(id);
      await mayRemove();
      if (copy && !copy.stands()) throw new Fail('error.copy.unsaved');
      // Its process goes first: a turn still running would write the record again.
      s.sessions.retire(id, true);
      await saves.drop(id);
      // Written down before the record goes: from then on nothing else names its folders, and Faber may end at any moment.
      // Another chat may work in a temporary chat's folder: only the files it listed as its own may go.
      if (!head?.temporary) folders = await leftovers.leaving(id, head?.workingFolder);
      await s.store.conversations.remove(id, head?.temporary, head?.temporary ? () => removeOwned(s, memory.get(id)?.record ?? head) : undefined);
    } catch (e) {
      leaving.delete(id);
      await folders?.stay();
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
    copy?.drop();
    await keepFamily(s, id, head?.branchOf);
    folders?.go();
    listed(id);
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
  const closeOtherTemporary: WithTemporary['closeOtherTemporary'] = async (keep?: string): Promise<void> => {
    const others = [...memory.values()].filter((e) => e.record.temporary && e.record.id !== keep);
    for (const { record } of others) await closeSaying(record.id);
  };
  /** One nobody asked to close: what stays behind is said to the screen. */
  const closeSaying = (id: string): Promise<void> => closeTemporary(id).catch((e: unknown) => s.tell({ type: 'saveFailed', key: e instanceof Fail ? e.key : 'error.chat.deleteFailed' }));

  /** `needed`: at work, or the one that started a conversation still in memory, which reports to it. */
  const unused = ({ record, holds, kept }: Entry, needed: ReadonlySet<string>): boolean => {
    const { id, messages, queued, keepGoing, compacting } = record;
    // A helper or a question on the side would end with it, also in an archived one, which is on no running list.
    if (unlessMissing(() => s.helpers.running(id).length > 0 || (s.helpers as unknown as WithAsking).asking(id), false)) return false;
    if (holds > 0 || id === onScreen || needed.has(id) || queued?.length || keepGoing || compacting || record.temporary) return false;
    const asked = messages.findLast((m) => m.role === 'user' && !m.wake);
    return !kept || !asked || s.clock.now() - asked.at >= RECENT;
  };
  /** A conversation holds every step it ever took, so one nobody uses goes back to its file. */
  const letGo = async (): Promise<void> => {
    const needed = () => new Set([...s.turns.running().items.map((item) => item.conversationId), ...[...memory.values()].flatMap(({ record }) => record.startedBy ?? [])]);
    for (const entry of [...memory.values()].filter((e) => unused(e, needed()))) {
      const { id } = entry.record;
      if (!(await saves.flush(id).then(() => true, () => false))) continue;
      if (memory.get(id) === entry && !saves.pending(id) && unused(entry, needed())) {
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

  const port: Conversations & WithTemporary & WithLater & WithSavedBy & WithLeaving = {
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
      const { area, workingFolder, copy, projectId } = await port.open(id);
      if (area === 'chat') return workingFolder === undefined ? chatFolder(id) : checked(workingFolder);
      if (projectId === undefined) throw new Fail('error.projectGone');
      const project = await s.projects.folder(projectId);
      if (!copy) return project;
      const own = s.copies.folder(id);
      if (own === null) throw new Fail('error.copy.failed');
      return checked(own);
    },
    title(id, title, why) {
      const record = memory.get(id)?.record;
      if (!record || title === record.title || (why !== 'first' && !record.titledByFaber)) return;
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
    await closeOtherTemporary(id);
    // Read whole meanwhile, it may have changed since; and nobody changes it before that.
    if (memory.has(id) || !reading.has(id)) return undefined;
    onScreen = id;
    void readOnce(id).then(
      () => {
        s.news.say('work', { conversation: id });
        void letGo();
        (s.turns as Partial<WithInputs>).shrink?.(id);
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
    await closeOtherTemporary(id);
    onScreen = id;
    // One that was closed may wait for the person since before: the running list takes it now.
    s.news.say('work', { conversation: id });
    void letGo();
    (s.turns as Partial<WithInputs>).shrink?.(id);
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
      return void (await (s.siblings as SiblingsPlus).archive(by, id));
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

  /** Everything is on the disk, or was tried for a while: a file held by another program often lets go. */
  const saveAll = async (): Promise<void> => {
    const until = s.clock.steady() + CLOSING;
    for (;;) {
      if (await saves.flushAll().then(() => true, () => false)) return;
      if (s.clock.steady() >= until) return s.log('some conversations could not be saved while closing');
      await new Promise<void>((again) => s.clock.after(100, again));
    }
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
      // At once: the end of a Windows session gives a few seconds, and another module may take them all, as may a temporary
      // chat, which goes only after its app, git and a restore. A file held for a moment is tried again at once too.
      await saveAll();
      await closeOtherTemporary();
      await leftovers.stop();
    },
    async last() {
      await saveAll();
      await s.store.conversations.keepList(true);
      await s.store.settled();
    },
  };
};
