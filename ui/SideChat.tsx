import { createEffect, createMemo, For, on, onCleanup, onMount, Show, type ComponentProps } from 'solid-js';
import { api, type AppState, type Choice, type Conversation, type PermissionMode, type RunningItem, type Summary, type Vendor, type VisualAnswer } from './api.ts';
import { Composer, type Draft } from './Composer.tsx';
import { openMenu } from './contextmenu.ts';
import { ToEnd } from './Floating.tsx';
import { Icon } from './Glyphs.tsx';
import { failureText, t } from './i18n.ts';
import type { Key } from './locales/en.ts';
import { autoDecision, type Option } from './models.ts';
import { btw } from './QuickQuestion.tsx';
import { followTail } from './reading.ts';
import { stopOffered } from './running.ts';
import { SIDE_PAGE, type Sides } from './sides.ts';
import { stopping, stopRun } from './stopping.ts';
import { Thread } from './Thread.tsx';
import { helpersAtWork } from './worklog.ts';

/** What an empty side conversation offers, each sent at once with the model in the box. */
const STARTS: readonly { label: Key; ask: Key }[] = [
  { label: 'beside.look', ask: 'beside.look.ask' },
  { label: 'aside.recap', ask: 'aside.recapQuestion' },
  { label: 'aside.left', ask: 'aside.leftQuestion' },
  { label: 'aside.lastStep', ask: 'aside.lastStepQuestion' },
];

/** What is sent for the box's words: `/btw` and `/recap` mean the same here as in the main box. */
export const sideWords = (text: string): string => (/^\/recap$/i.test(text.trim()) ? t('aside.recapQuestion') : btw(text) || text);

type ThreadProps = ComponentProps<typeof Thread>;
type ComposerProps = ComponentProps<typeof Composer>;

/** A second conversation beside the one on the stage (R654), in its column: the same thread and the same composer, with a model
 * and an access of its own, in the same folder. */
export function SideChat(props: {
  main: Conversation;
  sides: Sides;
  state: AppState;
  items: RunningItem[];
  options: Option[];
  visuals?: VisualAnswer[];
  names: Record<string, string>;
  models: Pick<NonNullable<ComposerProps['modelContext']>, 'accounts' | 'openAccounts' | 'checkAccounts' | 'openInstructions'>;
  commandsVersion: number;
  defaultMode: PermissionMode;
  replyWeb: ThreadProps['replyWeb'];
  onAccess: (c: Conversation, from: PermissionMode, to: PermissionMode, working: () => boolean) => Promise<boolean>;
  onAccessSettings: () => void;
  onOpenConversation: (c: Summary) => void;
  onAccounts: () => void;
  onError: (err: unknown) => void;
  onDelete: (id: string) => void;
  /** An answer's words go to the main conversation's box. */
  onTell: (text: string) => void;
}) {
  const sides = () => props.sides;
  const talk = () => sides().talk();
  const id = () => sides().id();
  let thread: HTMLDivElement | undefined;
  let root: HTMLDivElement | undefined;
  let stick = true;
  let lastTop = 0;

  const row = createMemo(() => props.state.conversations.find((c) => c.id === id()));
  const nameOf = (c: Pick<Summary, 'title'> | undefined) => c?.title || t('beside.untitled');
  const engineBusy = () => sides().atWork() || props.items.some((i) => i.conversationId === id() && i.state === 'working' && !i.waitUntil && !i.waitingOn);
  const busy = () => !!id() && stopOffered(engineBusy(), props.items, id());
  const streaming = createMemo(() => talk()?.messages.findLast((m) => m.role === 'assistant' && m.status === 'streaming'));
  const projectId = () => (props.main.area === 'project' ? props.main.projectId : undefined);
  const folder = () => props.main.workingFolder ?? props.main.copy?.path ?? props.state.projects.find((p) => p.id === projectId())?.path;
  const answerVendor = (): Vendor | undefined => {
    const chosen = sides().choice().vendor;
    return chosen === 'auto' ? talk()?.messages.findLast((m) => m.role === 'assistant' && m.vendor)?.vendor : chosen;
  };
  const send = (draft: Draft) => {
    stick = true;
    sides().setFrom(Math.max(0, (talk()?.messages.length ?? 0) - SIDE_PAGE));
    void sides().send({ ...draft, text: sideWords(draft.text) });
  };
  const say = (text: string) => send({ text, images: [], files: [] });
  const focusBox = () => root?.querySelector<HTMLTextAreaElement>('.composer textarea')?.focus();
  const open = (next: string | undefined) => { sides().pick(next); stick = true; queueMicrotask(focusBox); };

  // The end stays in view while an answer grows, unless the person went up to read.
  const tail = new ResizeObserver(() => { if (thread && stick) followTail(thread); });
  onCleanup(() => tail.disconnect());
  createEffect(on(() => talk()?.id, () => { stick = true; lastTop = 0; }));
  const onScroll = (el: HTMLDivElement) => {
    const top = el.scrollTop;
    const below = el.scrollHeight - top - el.clientHeight;
    if (below < 40) stick = true;
    else if (top < lastTop - 1) stick = false;
    lastTop = top;
    if (top >= 400 || stick) return;
    const before = el.scrollHeight;
    const hold = () => { el.scrollTop += el.scrollHeight - before; lastTop = el.scrollTop; };
    if (sides().from() > 0) {
      sides().setFrom(Math.max(0, sides().from() - SIDE_PAGE));
      hold();
    } else if (talk()?.earlier) void sides().loadOlder().then(hold);
  };
  // The box takes the focus when the person opens the column on it, and once its first message made it a conversation.
  onMount(() => queueMicrotask(focusBox));
  let typed = false;
  createEffect(on(() => sides().key(), () => { if (typed) queueMicrotask(focusBox); }, { defer: true }));

  const pickAccess = async (to: PermissionMode): Promise<boolean> => {
    const c = talk();
    if (!id()) { sides().keepAccess(to); return true; }
    // Not read yet: the level on screen is not its own, so nothing changes.
    if (!c) return false;
    const done = await props.onAccess(c, sides().access(), to, () => !!streaming());
    if (done) sides().keepAccess(to, c.id);
    return done;
  };
  const menu = (e: MouseEvent) => openMenu(e, [
    ...sides().list().map((c) => ({ id: c.id, label: nameOf(c), checked: c.id === id(), run: () => open(c.id) })),
    ...(id() ? [{ id: 'delete', label: t('beside.delete'), danger: true, confirm: t('beside.delete.confirm'), run: () => props.onDelete(id()!) }] : []),
  ]);

  return (
    <div class="beside-talk" data-surface="side" ref={root} onInput={() => { typed = true; }}>
      <h2 id="running-title" class="sr-only">{t('beside.title')}</h2>
      <Show when={sides().list().length > 0 || id()}>
        <div class="beside-bar">
          <button type="button" class="btn ghost beside-pick" aria-haspopup="menu" title={t('beside.switch')} onClick={menu}>
            <span class="beside-name">{id() ? nameOf(row()) : t('beside.new')}</span><Icon name="down" small />
          </button>
          <Show when={id()}>
            <button type="button" class="btn ghost beside-new" onClick={() => open(undefined)}>
              <Icon name="plus" small />{t('beside.new')}
            </button>
          </Show>
        </div>
      </Show>
      <div class="work beside-work">
        <div class="thread" role="region" aria-label={id() ? nameOf(row()) : t('beside.title')} onScroll={(e) => onScroll(e.currentTarget)}
          onClick={(e) => { if (e.target instanceof Element && e.target.closest('article [aria-expanded]')) stick = false; }}
          ref={(el) => { thread = el; onMount(() => tail.observe(el)); }}>
          <div class="col" ref={(el) => onMount(() => tail.observe(el))}>
            <Show when={talk()?.messages.length ? talk() : undefined} fallback={
              <Show when={!sides().loading() && !sides().sending()} fallback={<Show when={!sides().sending()}><div class="note" role="status">{t('feedback.openingConversation')}</div></Show>}>
                <Show when={!id()}>
                  <div class="beside-start">
                    <h3 class="display">{t('beside.emptyTitle')}</h3>
                    <p>{t('beside.emptyLine')}</p>
                    <div class="chips">
                      <For each={STARTS}>{(s) => <button type="button" class="chip suggest" onClick={() => say(t(s.ask))}>{t(s.label)}</button>}</For>
                    </div>
                  </div>
                </Show>
              </Show>
            }>
              {(c) => {
                const own = createMemo(() => c().id);
                const earlier = createMemo(() => c().earlier);
                const plan = createMemo(() => c().plan);
                const files = createMemo(folder);
                return <Thread
                  conversationId={own()}
                  messages={c().messages}
                  earlier={earlier()}
                  area={props.main.area}
                  workingFolder={files()}
                  conversations={props.state.conversations}
                  conversationNames={props.names}
                  running={props.items}
                  background={props.state.background?.items ?? []}
                  onOpenChild={props.onOpenConversation}
                  onOpenConversation={(to) => { const found = props.state.conversations.find((x) => x.id === to); if (found) props.onOpenConversation(found); }}
                  replyWeb={props.replyWeb}
                  endState={row()?.state}
                  waitingOn={row()?.waitingOn}
                  onOpenWaitAccounts={props.onAccounts}
                  onWriteWaitMessage={focusBox}
                  queued={c().queued}
                  busy={engineBusy() && !streaming()}
                  noConnectedAccounts={props.state.vendors.length === 0}
                  onError={props.onError}
                  usage={props.state.usage ?? []}
                  from={sides().from()}
                  onFollow={() => { stick = true; }}
                  options={props.options}
                  choice={sides().choice()}
                  onBranch={(message, text, chosen?: Choice) => void sides().branch(message, text, chosen ?? sides().choice())}
                  versions={sides().versions()}
                  onVersion={(to) => sides().pick(to.conversationId)}
                  visuals={props.visuals}
                  plan={plan()}
                  sending={!!sides().sending()}
                  onReply={say}
                  onTell={props.onTell}
                  onActChange={(target) => { if (target === 'composerModel') root?.querySelector<HTMLButtonElement>('.composer .model-chip')?.focus(); }}
                />;
              }}
            </Show>
            <Show when={!talk() && sides().sending()}>{(draft) => (
              <div class="mine" data-send-preview>
                <div class="you">
                  <Show when={draft().text}><div class="sent-text">{draft().text}</div></Show>
                  <For each={draft().images}>{(image) => <img class="thumb" alt={t('thumb.file')} src={`data:${image.mediaType};base64,${image.base64}`} />}</For>
                  <For each={draft().files}>{(file) => <div>{file.name}</div>}</For>
                </div>
                <div class="note" role="status">{t('feedback.sending')}</div>
              </div>
            )}</Show>
            <Show when={sides().error()}><div class="note err" role="alert">{sides().error()}</div></Show>
          </div>
        </div>
        <ToEnd thread={() => thread} conversation={id} total={() => (talk()?.earlier ?? 0) + (talk()?.messages.length ?? 0)} onGo={(first) => { stick = first === undefined; }} />
        <div class="dock">
          <Show when={sides().key()} keyed>{(key) =>
            <Composer
              draftKey={key}
              conversationId={id()}
              vendors={props.state.vendors}
              options={props.options}
              choice={sides().choice()}
              modelContext={{ ...props.models, vendors: props.state.vendors, autoReply: autoDecision(talk()?.messages.findLast((m) => m.role === 'assistant')), running: streaming() }}
              onChoice={(c) => sides().keepChoice(c)}
              mode={sides().access()}
              onMode={pickAccess}
              defaultMode={props.defaultMode}
              accessNote={sides().choice().vendor === 'gemini' && sides().access() !== 'ask' && sides().access() !== 'dontAsk' ? t('access.antigravity') : undefined}
              always={talk()?.allowAlways}
              onForget={(tool) => { const own = id(); if (own) void api.forgetGrant(own, tool).catch(props.onError); }}
              onSettings={props.onAccessSettings}
              busy={busy() && !sides().loading()}
              helpers={helpersAtWork(talk()?.messages)}
              locked={sides().loading()}
              sending={!!sides().sending()}
              placeholder={t(busy() ? 'composer.whileRunning' : 'beside.placeholder')}
              onSend={send}
              stopping={stopping(id())}
              onStop={() => { const own = id(); if (own) void stopRun(own).catch((err) => sides().setError(failureText(err))); }}
              onWarm={() => { const own = id(); if (own) void api.warm({ conversationId: own, area: props.main.area, projectId: projectId(), choice: sides().choice() }); }}
              onPause={(text) => { if (sides().choice().vendor === 'auto') void api.routeDraft({ conversationId: id(), area: props.main.area, projectId: projectId(), choice: sides().choice() }, text); }}
              onHistory={(signal) => api.promptHistory(id(), props.main.area, projectId(), signal)}
              onMention={(query) => api.mentions(id() ?? props.main.id, projectId(), query)}
              onCommands={() => {
                const vendor = answerVendor();
                return api.commands(id(), vendor).then((list) => (vendor ? list.filter((c) => c.vendor === vendor) : list));
              }}
              commandsVersion={props.commandsVersion}
              canResearch={props.state.settings.webSearch !== 'off' && sides().choice().vendor !== 'gemini' && props.state.vendors.some((v) => v !== 'gemini')}
              onRestore={sides().onRestore}
            />}
          </Show>
        </div>
      </div>
    </div>
  );
}
