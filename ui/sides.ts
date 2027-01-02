import { batch, createEffect, createMemo, createSignal, on, untrack, type Accessor } from 'solid-js';
import { api, type AppEvent, type Choice, type Conversation, type PermissionMode, type Summary, type Versions } from './api.ts';
import { keepRefusedDraft, type Draft } from './Composer.tsx';
import { failureText } from './i18n.ts';
import { recall, remember } from './local.ts';
import { createOpening, upsert, whole } from './opening.ts';
import { echoed, overEcho, settled } from './optimistic.ts';
import { attachmentDiscardVersion } from './unsent.ts';

// The conversations beside the one on screen (R654): ordinary conversations that carry `sideOf`. This holds which of them the
// column shows, its messages as they arrive, and what is sent to it; `ui/SideChat.tsx` draws it with the thread and the composer
// of any conversation. One is held at a time, and only once the person opened the column on it.

/** Messages drawn at first, and by each page above them. */
export const SIDE_PAGE = 40;

export type Sides = ReturnType<typeof createSides>;

export function createSides(deps: {
  main: Accessor<Conversation | undefined>;
  rows: Accessor<Summary[]>;
  /** The column shows the side conversation. */
  shown: Accessor<boolean>;
  /** The model and the access a new one starts with: the main conversation's. */
  choice: Accessor<Choice>;
  access: Accessor<PermissionMode>;
  available: (choice: Choice | undefined) => Choice;
}) {
  const mainId = createMemo(() => (deps.main()?.temporary ? undefined : deps.main()?.id));
  /** Those of the conversation on screen, the latest first. */
  const list = createMemo(() => deps.rows().filter((c) => c.sideOf !== undefined && c.sideOf === mainId() && !c.reason).sort((a, b) => b.updatedAt - a.updatedAt));
  // Per main conversation, the one the person is on: an id, or null for a new one.
  const [picks, setPicks] = createSignal<Record<string, string | null>>({});
  const [talk, setTalk] = createSignal<Conversation>();
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal<string>();
  const [versions, setVersions] = createSignal<Versions[]>([]);
  const [choices, setChoices] = createSignal<Record<string, Choice>>({});
  const [levels, setLevels] = createSignal<Record<string, PermissionMode>>({});
  const [sending, setSending] = createSignal<ReadonlyMap<string, Draft>>(new Map());
  const [from, setFrom] = createSignal(0);
  const opening = createOpening();

  const id = createMemo(() => picks()[mainId() ?? ''] ?? undefined);
  const key = () => id() ?? `side-new-${mainId() ?? ''}`;
  const pick = (next: string | undefined) => {
    const main = mainId();
    if (main) setPicks((all) => ({ ...all, [main]: next ?? null }));
  };
  // Opened for a conversation the first time: its latest side conversation, or a new one.
  createEffect(() => {
    const main = mainId();
    if (main && deps.shown() && !(main in picks())) setPicks((all) => ({ ...all, [main]: untrack(list)[0]?.id ?? null }));
  });
  // One that was deleted gives its place to the next. A new one reaches the list after its first message, so only one that was
  // in it can have left it.
  const listed = new Set<string>();
  createEffect(() => {
    const ids = list().map((c) => c.id);
    for (const one of ids) listed.add(one);
    const now = id();
    if (now && listed.has(now) && !ids.includes(now) && !deps.rows().some((c) => c.id === now)) pick(ids[0]);
  });

  const askVersions = (of: string) => void api.versions(of).then((found) => { if (talk()?.id === of) setVersions(found); }).catch(() => {});
  const load = async (next: string | undefined): Promise<void> => {
    const token = opening.begin(next);
    batch(() => { setLoading(next !== undefined); setError(undefined); if (talk()?.id !== next) { setTalk(undefined); setVersions([]); } });
    let snapshot: Conversation | undefined;
    let failed: unknown;
    try { snapshot = (next ? await api.open(next) : undefined) ?? undefined; } catch (err) { failed = err; }
    const done = opening.finish(token, snapshot);
    if (done.stale) return;
    batch(() => {
      setFrom(Math.max(0, (done.conversation?.messages.length ?? 0) - SIDE_PAGE));
      setTalk(done.conversation);
      setLoading(false);
      if (failed) setError(failureText(failed));
    });
    if (done.conversation) askVersions(done.conversation.id);
  };
  // Held from the first time the column shows it until another conversation is on the stage: a file opened from it and the way
  // back do not read it again.
  const wanted = createMemo<{ main?: string; id?: string }>((last) => {
    const main = mainId();
    return { main, id: deps.shown() || last.main === main && last.id !== undefined ? id() : undefined };
  }, {}, { equals: (a, b) => a.main === b.main && a.id === b.id });
  createEffect(on(wanted, ({ id: next }) => { if (next !== opening.id || (next && !talk())) void load(next); }));

  // An update the screen cannot make whole is asked for again, once at a time (as in ui/App.tsx).
  let asking = false;
  let applied = 0;
  const askAgain = (of: string, message: string) => {
    if (asking) return;
    asking = true;
    const since = applied;
    void api.open(of).then((c) => {
      const m = c?.messages.find((x) => x.id === message);
      if (m && applied === since) setTalk((now) => (now?.id === of ? upsert(overEcho(now, m), m) : now));
    }).catch(() => {}).finally(() => { asking = false; });
  };
  const edit = (of: string, change: (c: Conversation) => Conversation) => setTalk((c) => (c?.id === of ? change(c) : c));
  const hear = (e: AppEvent): void => {
    if (e.type === 'lagged') { if (opening.id) void load(opening.id); return; }
    if (!('conversationId' in e) || e.conversationId === undefined || e.conversationId !== opening.id) return;
    const of = e.conversationId;
    if (e.type === 'message') {
      if (opening.hear(of, e.message) !== 'apply') return;
      const open = talk();
      const m = open && whole(open.messages.find((x) => x.id === e.message.id), e.message);
      if (m) { applied++; edit(of, (c) => upsert(overEcho(c, m), m)); } else if (open) askAgain(of, e.message.id);
    } else if (e.type === 'queue') edit(of, (c) => ({ ...c, queued: e.queued }));
    else if (e.type === 'context') edit(of, (c) => ({ ...c, context: e.context ?? undefined }));
    else if (e.type === 'plan') edit(of, (c) => ({ ...c, plan: e.plan ?? undefined }));
    else if (e.type === 'access') edit(of, (c) => ({ ...c, access: e.own ? { level: e.level } : undefined, allowAlways: e.always }));
  };

  const choice = (): Choice => {
    const own = id();
    return deps.available(choices()[key()] ?? (own ? talk()?.choice ?? recall<Choice | undefined>(`faber.choice.${own}`, undefined) : undefined) ?? deps.choice());
  };
  const access = (): PermissionMode => (id() ? talk()?.access?.level : levels()[key()]) ?? deps.access();
  const keepChoice = (next: Choice) => {
    setChoices((all) => ({ ...all, [key()]: next }));
    const own = id();
    if (!own) return;
    remember(`faber.choice.${own}`, next);
    void api.setChoice(own, next).catch((err) => setError(failureText(err)));
  };
  /** `own` is the one it was asked for: the person may be on another by the time it is saved. */
  const keepAccess = (level: PermissionMode, own = id()) => {
    if (own) edit(own, (c) => ({ ...c, access: { level } }));
    else setLevels((all) => ({ ...all, [key()]: level }));
  };
  const atWork = () => {
    const last = talk()?.messages.at(-1);
    return last?.status === 'streaming' || last?.checks?.state === 'running';
  };

  let restore: ((draft: Draft) => boolean) | undefined;
  /** Sends to the one on screen, or opens a new one with these words. */
  const send = async (draft: Draft): Promise<void> => {
    const main = deps.main();
    if (!main || main.temporary) return;
    if (!(main.id in picks())) pick(list()[0]?.id);
    const box = key();
    const own = id();
    if (sending().has(box)) return;
    const [chosen, level] = [choice(), access()];
    const open = talk()?.id === own ? talk() : undefined;
    const echo = !!open?.messages.length && !atWork();
    const discarded = attachmentDiscardVersion(box);
    setError(undefined);
    setSending((all) => new Map(all).set(box, draft));
    if (echo) setTalk(echoed(open, draft.text, draft.images));
    try {
      const sent = await api.send({
        ...(own ? { conversationId: own } : { sideOf: main.id }),
        area: main.area,
        projectId: main.projectId,
        text: draft.text,
        images: draft.images,
        files: draft.files,
        choice: chosen,
      }, own ? undefined : level);
      remember(`faber.choice.${sent}`, chosen);
      if (!own) {
        // The next new one starts from the main conversation again, never from what this one was given.
        setChoices(({ [box]: _, ...all }) => ({ ...all, [sent]: chosen }));
        setLevels(({ [box]: _, ...all }) => all);
        // The person may be somewhere else by now: the new one waits there as the one of its main conversation.
        setPicks((all) => (all[main.id] ? all : { ...all, [main.id]: sent }));
        if (id() === sent && opening.id !== sent) await load(sent);
      } else if (echo) {
        const now = await api.open(own);
        edit(own, (c) => settled(c, now ?? undefined, open));
      }
    } catch (err) {
      if (echo) edit(own!, (c) => settled(c, undefined, open));
      if (key() === box) setError(failureText(err));
      if (!(key() === box && restore?.(draft))) await keepRefusedDraft(box, draft, discarded).catch(() => false);
    } finally {
      setSending((all) => { const next = new Map(all); next.delete(box); return next; });
    }
  };
  /** A message asked again, or with other words: a new side conversation takes the place of this one, as in any conversation. */
  const branch = async (messageId: string, text: string, chosen: Choice): Promise<void> => {
    const own = id();
    if (!own) return;
    setError(undefined);
    try {
      const next = await api.branch({ conversationId: own, messageId, text, choice: chosen });
      remember(`faber.choice.${next}`, chosen);
      if (id() === own) pick(next);
    } catch (err) { setError(failureText(err)); }
  };
  let older: Promise<void> | undefined;
  /** The page before the first message held. */
  const loadOlder = (): Promise<void> => {
    const c = talk();
    const first = c?.messages[0]?.id;
    if (older || !c?.earlier || !first || loading()) return older ?? Promise.resolve();
    older = api.messagesBefore(c.id, first).then((page) => {
      if (!page?.length || talk()?.id !== c.id || talk()?.messages[0]?.id !== first) return;
      edit(c.id, (now) => ({ ...now, earlier: Math.max(0, (now.earlier ?? 0) - page.length), messages: [...page, ...now.messages] }));
    }).catch(() => {}).finally(() => { older = undefined; });
    return older;
  };

  return {
    list, id, key, pick, talk, loading, error, setError, versions, from, setFrom, choice, keepChoice, access, keepAccess, atWork, send, branch, loadOlder, hear,
    /** The message on its way, drawn until the engine has it. */
    sending: () => sending().get(key()),
    /** Shows this one of a main conversation when that one is on the stage. */
    show: (main: string, side: string) => setPicks((all) => ({ ...all, [main]: side })),
    onRestore: (put: ((draft: Draft) => boolean) | undefined) => { restore = put; },
  };
}
