import { readAs } from './attachments.ts';
import { microphone, type Capture } from './capture.ts';
import { buildHints, createVoice, fileNames, insertSpoken, normalizeSpoken, type Recogniser } from './dictation.ts';
import { engineRecogniser, MicButton, primeVoice, VoiceNotice, VoiceStrip, voiceDevice } from './Voice.tsx';
import { batch, createComputed, createEffect, createMemo, createSignal, createUniqueId, For, on, onCleanup, onMount, Show } from 'solid-js';
import { accessChoices, DEFAULT_EFFORT, type Choice, type Command, type Mention, type PermissionMode, type Vendor } from './api.ts';
import { Icon } from './Glyphs.tsx';
import { failureText, t } from './i18n.ts';
import { type Option, vendorName } from './models.ts';
import { ModelMenu } from './ModelMenu.tsx';
import { caretOnFirstLine, resizeComposer } from './composer-size.ts';
import { animateList, keepForExit } from './motion.ts';
import { Thumb } from './Thumbs.tsx';
import { appendAttachments, attachmentDiscardVersion, attachmentSaveFailed, hasKeptAttachments, keep, keepAttachments, kept, keptAttachments, release, retainAttachments, setDirty, useDraft, watchAttachments, type DraftAttachments } from './unsent.ts';
import { cap, pressed } from './keys.ts';
import { PALETTE_COMMANDS } from './Palette.tsx';
import { PickMenu } from './controls.tsx';

export interface Draft {
  text: string;
  images: { mediaType: string; base64: string }[];
  files: { name: string; base64: string }[];
}

const EMPTY: Draft = { text: '', images: [], files: [] };

interface Props {
  temporary?: boolean;
  vendors: Vendor[];
  options: Option[];
  choice: Choice;
  modelContext?: Parameters<typeof ModelMenu>[0]['conversation'];
  onChoice: (choice: Choice) => void;
  /** This conversation's access level (board F08), and what picks another. A composer that passes neither shows no chip. */
  mode?: PermissionMode;
  onMode?: (mode: PermissionMode) => unknown;
  /** The default for new conversations, named in the footer of the access menu. */
  defaultMode?: PermissionMode;
  /** Changes that default, from the footer of the access menu ("Change default"). */
  onSettings?: () => void;
  /** The model, access or `/` menu opened, or none of them is open any more. */
  onMenu?: (open: boolean) => void;
  /** Why the chosen level does not run as named (Antigravity runs only Ask for everything and Full access). */
  accessNote?: string;
  busy: boolean;
  /** Subagents and helpers at work in the reply under way: Stop asks first, since it ends them too. */
  helpers?: number;
  /** "Keep going" in a project conversation under way: on, off, or undefined where it is not offered. */
  keepGoing?: boolean;
  onKeepGoing?: (on: boolean) => void;
  /** A conversation is still opening: nothing can be sent or warmed until it is in. */
  locked?: boolean;
  placeholder: string;
  onSend: (draft: Draft) => void;
  /** The helper the message will be about (task 130), named above the empty field; the screen adds its words on send. */
  about?: string;
  onDropAbout?: () => void;
  /** The tools the person always allows in this conversation, and the way to take one back. */
  always?: string[];
  onForget?: (tool: string) => void;
  onStop: () => void;
  /** Stop was pressed and the engine has not answered yet. */
  stopping?: boolean;
  sending?: boolean;
  savingMode?: boolean;
  onWarm: () => void;
  /** The user stopped typing for a moment: Auto routes the draft before it is sent. */
  onPause: (text: string) => void;
  /** Hands the screen a function that puts text in the box and focuses it, without sending (the suggestions of the new
   * conversation use it). */
  onRestore?: (restore: (draft: Draft) => boolean) => void;
  onClearRestored?: (clear: (draft: Draft) => boolean) => void;
  /** `add` keeps what the person already wrote and puts the text after it, as a restored draft does. */
  onReady?: (fill: (text: string, add?: boolean) => void) => void;
  /** Names this box's unsent text in storage; the text comes back after a restart. */
  draftKey?: string;
  /** The conversation the box writes to when nothing of it is kept (a temporary chat has no `draftKey`). */
  conversationId?: string;
  /** `@` lists the working folder's entries that match what follows it (parity T4); absent where there is no folder yet. */
  onMention?: (query: string) => Promise<Mention[]>;
  /** `/` lists this conversation's agent commands, or the chosen agents' last reported lists for a new conversation. */
  onCommands?: () => Promise<Command[]>;
  /** Earlier messages in this area (and this project), read only during this box's focus. */
  onHistory?: (signal: AbortSignal) => Promise<string[]>;
  /** An announcement from the engine invalidates an open or pending `/` query. */
  commandsVersion?: number;
  /** The open conversation offers Faber's `/btw` and `/recap` before the agent's commands. */
  canAside?: boolean;
  onRecap?: () => void;
  /** Web search is enabled; other capability limits are known only to the CLI. */
  canResearch?: boolean;
  /** The microphone and the recogniser behind voice input; the checks give fakes, the product gives none. */
  voice?: { capture: Capture; recogniser: Recogniser };
}

type Completion = { path: string; dir: boolean; command?: Command; aside?: 'btw' | 'recap'; research?: boolean; history?: boolean };
type Trigger = { at: number; query: string; kind: 'mention' | 'command' | 'history' };

/** The `@` being typed at the caret: where it starts and what follows it, or undefined. A path with a space is written
 * `@"My folder/…"`, so a quote opens one that spaces do not end. */
export function mentionAt(text: string, caret: number): { at: number; query: string } | undefined {
  const m = /(^|\s)@(?:"([^"]*)|([^\s@"]*))$/.exec(text.slice(0, caret));
  return m ? { at: m.index + m[1]!.length, query: m[2] ?? m[3]! } : undefined;
}

/** How an entry is written into the message, so `mentionAt` reads it back: quoted when it has a space or an `@` (the engine
 * never offers a name with a double quote); a folder stays open so its entries show next. */
export function mentionText(path: string, dir: boolean): string {
  if (!/[\s@]/.test(path)) return `@${path}${dir ? '' : ' '}`;
  return dir ? `@"${path}` : `@"${path}" `;
}

// Small text files go inside the message (no tool call needed); anything else is attached as a file.
const INLINE_TEXT = 50_000;
const MAX_ATTACHMENTS_BYTES = 8 * 1024 * 1024;
const TEXT = /\.(txt|md|csv|json|ya?ml|toml|xml|html?|css|[cm]?[jt]sx?|py|rb|go|rs|java|kt|c|h|cpp|cs|php|sh|ps1|sql|log|ini)$/i;

// A small text file written into the message: its name, and the exact words it added, so taking it away takes those words out.
interface Inlined {
  name: string;
  block: string;
}
/** The event that brings an element picked in Faber's browser to the composer of its conversation; the composer that takes
 * it sets `taken`. */
export const PAGE_PICK = 'faber:page-pick';
export interface PagePick {
  conversationId: string;
  /** The thumbnail's name. */
  name: string;
  /** The words written into the message. */
  block: string;
  image?: { mediaType: string; base64: string };
  taken?: boolean;
}
// The name a picture came with. A draft keeps only the media type and the data, so the name waits here, by the picture itself,
// and is still found when a rejected message puts its draft back.
const called = new WeakMap<object, string>();
// The small text files a draft had when it was sent, kept by the draft itself: a message the engine rejects comes back with them.
const sentWith = new WeakMap<object, Inlined[]>();

/** A refused send can return after its original composer was unmounted. */
export function keepRefusedDraft(key: string, draft: Draft, discarded: number): Promise<boolean> {
  return appendAttachments(key, { ...draft, inlined: sentWith.get(draft) ?? [] }, discarded);
}

// The kinds every AI takes as a picture: any other makes the whole message be refused.
const PICTURE = /^image\/(jpeg|png|gif|webp)$/;
// Pictures go to the model as pictures, small text files inside the message, and anything else as a file the model opens.
// One that cannot be read (a folder, a file gone meanwhile) is left out alone: the rest still attach.
async function attach(list: Iterable<File>, draft: Draft): Promise<{ draft: Draft; inlined: Inlined[]; failure?: unknown }> {
  const inlined: Inlined[] = [];
  let { text, images, files } = draft;
  let failure: unknown;
  for (const file of list) try {
    if (PICTURE.test(file.type) && file.size) {
      const url = await readAs(file, 'dataUrl');
      const image = { mediaType: file.type, base64: url.slice(url.indexOf(',') + 1) };
      called.set(image, file.name);
      images = [...images, image];
    } else if ((file.type.startsWith('text/') || TEXT.test(file.name)) && file.size <= INLINE_TEXT) {
      const block = `${text ? '\n\n' : ''}${t('composer.attachedFile', { name: file.name })}\n\`\`\`\n${await readAs(file, 'text')}\n\`\`\``;
      text += block;
      inlined.push({ name: file.name, block });
    } else {
      const url = await readAs(file, 'dataUrl');
      files = [...files, { name: file.name, base64: url.slice(url.indexOf(',') + 1) }];
    }
  } catch (err) {
    failure ??= err;
  }
  return { draft: { text, images, files }, inlined, failure };
}

/** What Stop asks while helpers are at work: how many it ends too, "Stop all", and "Keep working", focused, which Escape
 * picks too. The composer's Stop and the plan-limit card's ask the same way. When it goes, however it goes, focus that was in
 * it lands on `back` instead of the page. */
export function StopAsk(props: { helpers: number; onStop: () => void; onKeep: () => void; back?: () => HTMLElement | undefined }) {
  let root: HTMLDivElement | undefined;
  onCleanup(() => {
    const owner = root?.ownerDocument ?? document;
    const had = !!root?.contains(owner.activeElement);
    queueMicrotask(() => {
      if (had || !owner.activeElement || owner.activeElement === owner.body) props.back?.()?.focus();
    });
  });
  return (
    <div ref={(el) => (root = el)} class="stop-ask" role="group" aria-label={t('composer.stop')} on:keydown={(e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      props.onKeep();
    }}>
      <Show when={props.helpers}><span role="status">{t('composer.stopHelpers', { n: props.helpers })}</span></Show>
      <button type="button" class="send stop" onClick={() => props.onStop()}>{t('composer.stopAll')}</button>
      <button type="button" class="send" ref={(el) => queueMicrotask(() => el.focus())} onClick={() => props.onKeep()}>{t('composer.keepWorking')}</button>
    </div>
  );
}

/** The mode picker. In the composer (with `onSettings`) it is this conversation's access (board F08): four levels, a stored
 * Accept edits kept while chosen, Full access confirmed when turned on, and a footer naming the default for new
 * conversations. Elsewhere (the plan card) it lists the modes it is given, by the same names. */
export function PermissionChip(props: { mode: PermissionMode; onMode: (mode: PermissionMode) => unknown; modes?: readonly PermissionMode[]; caption?: string; disabled?: boolean; onSettings?: () => void; onOpen?: (open: boolean) => void; defaultMode?: PermissionMode; note?: string }) {
  const id = createUniqueId();
  const access = () => !props.caption && !!props.onSettings;
  const name = (m: PermissionMode) => t(`access.level.${m}`);
  const line = (m: PermissionMode) => t(access() ? `access.level.${m}.line` : `set.permissions.${m}.line`);
  const choices = () => props.modes ?? accessChoices(props.mode);
  // Full access asks once per change; the chip shows it while the question is open and goes back if the answer is no.
  const [confirm, setConfirm] = createSignal<(yes: boolean) => void>();
  let chip: HTMLDivElement | undefined;
  const pick = (m: PermissionMode) => {
    if (!access() || m !== 'dontAsk' || props.mode === 'dontAsk') return props.onMode(m);
    return new Promise<unknown>((done) => setConfirm(() => (yes: boolean) => {
      // The question held the focus: when it goes, however it goes, the focus goes back to the chip and not to the page.
      const held = !!chip?.querySelector('.access-confirm')?.contains(document.activeElement);
      setConfirm(undefined);
      if (held) queueMicrotask(() => chip?.querySelector<HTMLElement>('[role="combobox"]')?.focus());
      done(yes ? props.onMode(m) : false);
    }));
  };
  onCleanup(() => confirm()?.(false));
  // The confirmation leaves with its answer: focus goes to the chip it came from, not to the page.
  const backToChip = (from: HTMLElement) => {
    const chip = from.closest('.permission-chip')?.querySelector<HTMLElement>('.st-pick-btn');
    queueMicrotask(() => chip?.focus());
  };
  return (
    <div class="permission-chip" ref={(el) => (chip = el)} data-mode={props.mode} title={props.note ?? line(props.mode)}>
      <Show when={props.caption}><span>{props.caption}</span></Show>
      <PickMenu id={id} label={props.caption ?? t('access.title')} value={props.mode}
        options={choices().map((m): [PermissionMode, string, string, string?] => [m, name(m), line(m), access() && (m === 'auto' || m === 'dontAsk') ? t(`access.level.${m}.detail`) : undefined])}
        onPick={pick} onOpen={props.onOpen} disabled={props.disabled || !!confirm()} compact
        header={access() ? t('access.title') : undefined}
        footer={access() ? { text: t('access.default', { level: name(props.defaultMode ?? 'dontAsk') }), action: t('access.changeDefault'), onAction: props.onSettings! } : undefined} />
      <Show when={confirm()}>
        {(answer) => (
          <div class="stop-ask access-confirm" role="alertdialog" aria-label={t('access.level.dontAsk')} aria-describedby={`${id}-confirm`} on:keydown={(e) => {
            if (e.key !== 'Escape') return;
            e.preventDefault();
            e.stopPropagation();
            backToChip(e.currentTarget);
            answer()(false);
          }}>
            <span id={`${id}-confirm`}>{t('access.fullConfirm.conversation', { level: name(props.defaultMode ?? 'dontAsk') })}</span>
            <button type="button" class="send stop" onClick={(e) => { backToChip(e.currentTarget); answer()(true); }}>{t('access.fullYes')}</button>
            <button type="button" class="send" ref={(el) => queueMicrotask(() => el.focus())} onClick={(e) => { backToChip(e.currentTarget); answer()(false); }}>{t('access.stopKeep')}</button>
          </div>
        )}
      </Show>
    </div>
  );
}

/** What is always allowed in this conversation: a count beside the access chip, and a list where each one can be taken back.
 * It is there only while something is allowed. */
function AlwaysAllowed(props: { tools: string[]; onForget: (tool: string) => void }) {
  const [open, setOpen] = createSignal(false);
  const id = createUniqueId();
  let root: HTMLSpanElement | undefined;
  let button: HTMLButtonElement | undefined;
  const close = () => { setOpen(false); button?.focus(); };
  createEffect(() => {
    if (!open()) return;
    // A click elsewhere closes it, and Escape does from anywhere, before the message box takes that key as Stop.
    const outside = (e: PointerEvent) => { if (!root?.contains(e.target as Node | null)) setOpen(false); };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape, true);
    onCleanup(() => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape, true);
    });
  });
  // The row taken back goes away under the keyboard: its place passes to the next one, or to the message box after the last.
  const forget = (tool: string, row: HTMLElement) => {
    const next = (row.nextElementSibling ?? row.previousElementSibling)?.querySelector('button') ?? root?.closest('.composer')?.querySelector<HTMLElement>('textarea');
    props.onForget(tool);
    next?.focus();
  };
  return (
    <span class="always" ref={(el) => (root = el)}>
      <button type="button" class="chip" ref={(el) => (button = el)} aria-expanded={open()} aria-controls={id} onClick={() => setOpen(!open())}>
        {t('access.always', { n: props.tools.length })}
      </button>
      <Show when={open()}>
        <div class="stop-ask always-list" id={id} role="group" aria-label={t('access.alwaysTitle')}>
          <span>{t('access.alwaysTitle')}</span>
          <ul>
            <For each={props.tools}>{(tool) => (
              <li><code>{tool}</code><button type="button" class="more" aria-label={t('access.alwaysForgetLabel', { tool })} onClick={(e) => forget(tool, e.currentTarget.parentElement!)}>{t('access.alwaysForget')}</button></li>
            )}</For>
          </ul>
        </div>
      </Show>
    </span>
  );
}

export function Composer(props: Props) {
  const [draft, setDraft] = createSignal<Draft>({ ...EMPTY, text: props.draftKey ? kept(props.draftKey) : '' });
  const [inlined, setInlined] = createSignal<Inlined[]>([]);
  const [attachmentsReady, setAttachmentsReady] = createSignal(true);
  const [attachmentLoadFailed, setAttachmentLoadFailed] = createSignal(false);
  const [attachmentReadError, setAttachmentReadError] = createSignal<string>();
  const attachmentReadNotice = createUniqueId();
  let readingBytes = 0;
  const draftNoticeId = createUniqueId();
  const attachmentError = () => attachmentLoadFailed() || !!(props.draftKey && attachmentSaveFailed(props.draftKey));
  let alive = true;
  const attachmentSource = {};
  let activeKey = props.draftKey;
  let attachmentTurn = 0;
  let additions = 0;
  let hydration: Promise<boolean> = Promise.resolve(true);
  let savedImages = draft().images;
  let savedFiles = draft().files;
  let savedInline = inlined();
  const attachmentSnapshot = (d: Draft, inline: Inlined[]): DraftAttachments => ({
    images: d.images.map((image) => ({ ...image, name: called.get(image) })), files: d.files, inlined: inline,
  });
  const applyAttachments = (saved: DraftAttachments, text?: string) => {
    const images = saved.images.map(({ name, mediaType, base64 }) => {
      const image = { mediaType, base64 };
      if (name) called.set(image, name);
      return image;
    });
    const words = text ?? (historyMode() ? beforeHistory.text : draft().text);
    const inline = saved.inlined.filter((item) => words.includes(item.block));
    savedImages = images; savedFiles = saved.files; savedInline = inline;
    batch(() => {
      if (text !== undefined && historyMode()) leaveHistory(false);
      setDraft((current) => ({ ...current, text: text ?? current.text, images, files: saved.files }));
      setInlined(inline);
      setAttachmentsReady(true);
      setAttachmentLoadFailed(false);
    });
  };
  createEffect(on(() => props.draftKey, (key, previous) => {
    const turn = ++attachmentTurn;
    activeKey = key;
    setAttachmentReadError(undefined);
    setAttachmentsReady(false);
    if (previous !== undefined) {
      additions++;
      setDraft({ ...EMPTY, text: key ? kept(key) : '' });
      setInlined([]);
    }
    savedImages = draft().images; savedFiles = draft().files; savedInline = inlined();
    setAttachmentLoadFailed(false);
    if (key) onCleanup(watchAttachments(key, (value, change) => {
      if (change.source === attachmentSource || !alive) return;
      attachmentTurn++;
      applyAttachments(value, change.text);
      hydration = Promise.resolve(true);
    }));
    const needed = !!key && hasKeptAttachments(key);
    setAttachmentsReady(!needed);
    hydration = needed ? keptAttachments(key!).then((saved) => {
      if (!alive || turn !== attachmentTurn) return true;
      if (saved) {
        applyAttachments(saved);
        if (saved.inlined.length !== inlined().length) {
          void keepAttachments(key!, attachmentSnapshot(draft(), inlined()), { source: attachmentSource, preserveReads: true });
        }
      }
      savedImages = draft().images; savedFiles = draft().files; savedInline = inlined();
      setAttachmentsReady(true);
      return true;
    }).catch(() => {
      if (alive && turn === attachmentTurn) setAttachmentLoadFailed(true);
      return false;
    }) : Promise.resolve(true);
  }));
  // Array identity changes only on attachment edits: typing never serializes bytes or writes IndexedDB.
  createEffect(() => {
    const d = draft(); const inline = inlined();
    if (!attachmentsReady() || !activeKey) return;
    if (d.images === savedImages && d.files === savedFiles && inline === savedInline) return;
    savedImages = d.images; savedFiles = d.files; savedInline = inline;
    void keepAttachments(activeKey, attachmentSnapshot(d, inline), { source: attachmentSource });
  });
  onCleanup(() => { alive = false; field = undefined; fileInput = undefined; });
  const [focused, setFocused] = createSignal(false);
  const [historyMode, setHistoryMode] = createSignal<'browse' | 'search'>();
  const [historyError, setHistoryError] = createSignal(false);
  const [recalling, setRecalling] = createSignal(false);
  let history: Promise<string[]> | undefined;
  let historyRead: AbortController | undefined;
  let historyIndex = -1;
  let historyTurn = 0;
  let historyFocus = 0;
  let beforeHistory = { text: '', start: 0, end: 0 };
  let warmed = false;
  let pause: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(pause));
  let fileInput: HTMLInputElement | undefined;
  let field: HTMLTextAreaElement | undefined;
  let attachmentCount: HTMLButtonElement | undefined;
  let attachmentPanel: HTMLDivElement | undefined;
  let attachmentHadFocus = false;
  const attachmentPanelId = createUniqueId();
  const [attachmentsOpen, setAttachmentsOpen] = createSignal(false);
  // The field is measured at most once per frame (16 ms): a change that finds the last measure older than that measures at
  // once (no frame is drawn at the old height), and the ones that follow within it (a paste, a key held down) share one
  // measure when the frame ends. A timer, not requestAnimationFrame: a window that is not shown draws no frames.
  const FRAME_MS = 16;
  let measuredAt = -FRAME_MS;
  let later: ReturnType<typeof setTimeout> | undefined;
  const resize = () => {
    if (later !== undefined) return;
    const wait = measuredAt + FRAME_MS - performance.now();
    if (wait > 0) {
      later = setTimeout(() => {
        later = undefined;
        resize();
      }, wait);
      return;
    }
    measuredAt = performance.now();
    resizeComposer(field, draft().text);
  };
  onCleanup(() => clearTimeout(later));
  createEffect(on(() => draft().text, () => queueMicrotask(resize), { defer: true }));
  onMount(() => {
    let width = 0;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width === width) return;
      const first = width === 0;
      width = entry.contentRect.width;
      if (!first) resize();
    });
    observer.observe(field!);
    const resized = () => {
      resize();
      if (!attachmentCount || (!attachmentsOpen() && !attachmentHadFocus)) return;
      const compact = getComputedStyle(attachmentCount).display !== 'none';
      if (!compact && attachmentsOpen()) setAttachmentsOpen(false);
      if (compact && !attachmentsOpen() && attachmentPanel && attachmentHadFocus) {
        const owner = attachmentPanel.ownerDocument;
        if (owner.activeElement === owner.body || attachmentPanel.contains(owner.activeElement)) {
          attachmentHadFocus = false;
          attachmentCount.focus({ preventScroll: true });
        }
      }
    };
    window.addEventListener('resize', resized);
    onCleanup(() => {
      observer.disconnect();
      window.removeEventListener('resize', resized);
    });
  });
  const hasContent = () => draft().text.trim() !== '' || draft().images.length > 0 || draft().files.length > 0;
  const canSend = () => attachmentsReady() && !props.locked && !props.sending && !recalling() && historyMode() !== 'search' && (hasContent() || voice.active()) && props.vendors.length > 0;
  useDraft(hasContent);
  createEffect(() => props.draftKey && keep(props.draftKey, historyMode() ? beforeHistory.text : draft().text));
  onCleanup(() => props.draftKey && release(props.draftKey));

  // The first keystroke starts the CLI, not focus: the box is focused as soon as Faber opens, and an unused Claude
  // process costs about 120 MB.
  const warm = () => {
    if (!warmed && !props.locked) {
      warmed = true;
      props.onWarm();
    }
  };
  // `@` and `/` share the list over the box and every interaction. The engine is asked once typing
  // pauses briefly; until its answer for the current query comes, the list on screen is an older one and cannot be picked.
  const [mentions, setMentions] = createSignal<Completion[]>([]);
  const mixedCommands = createMemo(() => new Set(mentions().flatMap((m) => m.command ? [m.command.vendor] : [])).size > 1);
  const [active, setActive] = createSignal(0);
  const [pending, setPending] = createSignal(false);
  const [kind, setKind] = createSignal<Trigger['kind']>('mention');
  // An answer that takes long shows a waiting line, so a held Enter is never a box that seems not to answer.
  const [slow, setSlow] = createSignal(false);
  let slowing: ReturnType<typeof setTimeout> | undefined;
  let mention: Trigger | undefined;
  const triggerAt = (el: HTMLTextAreaElement): Trigger | undefined => {
    if (historyMode() === 'search') return { at: 0, query: el.value, kind: 'history' };
    const caret = el.selectionStart ?? el.value.length;
    if (el.selectionEnd !== caret) return;
    if ((props.onCommands || props.canAside) && caret === el.value.length && /^\/\S*$/.test(el.value)) {
      return { at: 0, query: el.value.slice(1), kind: 'command' };
    }
    const found = props.onMention ? mentionAt(el.value, caret) : undefined;
    return found ? { ...found, kind: 'mention' } : undefined;
  };
  // The entry the arrows reach stays in view in a long list.
  createEffect(on(active, (i) => document.getElementById(`mention-${i}`)?.scrollIntoView({ block: 'nearest' }), { defer: true }));
  let asked = 0;
  let asking: ReturnType<typeof setTimeout> | undefined;
  const closeMentions = () => {
    asked++;
    clearTimeout(asking);
    clearTimeout(slowing);
    mention = undefined;
    setPending(false);
    setSlow(false);
    setMentions([]);
  };
  onCleanup(closeMentions);
  const [modelMenu, setModelMenu] = createSignal(false);
  const [accessMenu, setAccessMenu] = createSignal(false);
  createEffect(() => props.onMenu?.(modelMenu() || accessMenu() || (kind() === 'command' && mentions().length > 0)));
  onCleanup(() => props.onMenu?.(false));
  const loadHistory = () => {
    if (history) return history;
    const focus = historyFocus;
    historyRead = new AbortController();
    return history = props.onHistory!(historyRead.signal).catch(() => {
      if (focus === historyFocus && focused()) setHistoryError(true);
      return [];
    });
  };
  const cancelHistoryRead = () => {
    historyFocus++;
    historyRead?.abort();
    historyRead = undefined;
    history = undefined;
  };
  const putHistoryText = (text: string, start = text.length, end = start) => {
    setDraft((d) => ({ ...d, text }));
    field?.setSelectionRange(start, end);
  };
  const rememberDraft = () => {
    if (historyMode()) return;
    beforeHistory = { text: draft().text, start: field?.selectionStart ?? 0, end: field?.selectionEnd ?? 0 };
    historyIndex = -1;
    clearTimeout(pause);
  };
  const leaveHistory = (restore: boolean) => {
    historyTurn++;
    if (recalling() || (historyMode() === 'search' && pending())) cancelHistoryRead();
    if (restore && historyMode()) putHistoryText(beforeHistory.text, beforeHistory.start, beforeHistory.end);
    setHistoryMode(undefined);
    setRecalling(false);
    historyIndex = -1;
    closeMentions();
  };
  // Content edits commit the visible message; only navigation may restore the snapshot from before history.
  const editDraft = (change: (current: Draft) => Draft) => {
    if (historyMode()) leaveHistory(historyMode() === 'search');
    setDraft(change);
  };
  const fillPiece = (event: Event) => {
    const detail = (event as CustomEvent<{ conversationId: string; text: string }>).detail;
    if (!detail || detail.conversationId !== (props.draftKey ?? props.conversationId) || typeof detail.text !== 'string') return;
    editDraft((current) => ({ ...current, text: current.text ? `${current.text}\n\n${detail.text}` : detail.text }));
    field?.focus();
  };
  document.addEventListener('faber:piece-fill', fillPiece);
  onCleanup(() => document.removeEventListener('faber:piece-fill', fillPiece));
  // Something the person picked in Faber's browser (`ui/Site.tsx`) comes in as a small text file does: its words written into
  // the message, with a thumbnail that takes them out again, and its picture beside them when it has one.
  const takePick = (event: Event) => {
    const detail = (event as CustomEvent<PagePick>).detail;
    if (!detail || detail.conversationId !== (props.draftKey ?? props.conversationId) || typeof detail.block !== 'string' || !alive || !attachmentsReady() || props.locked) return;
    // The message's attachment limit holds when the pick comes in, not only at Send: one over it is refused, and said so.
    // Two bytes more for the blank line that separates it from words already in the draft.
    const size = new TextEncoder().encode(detail.block).length + (draft().text ? 2 : 0) + (detail.image ? Math.ceil(detail.image.base64.length / 4) * 3 : 0);
    const held = attachmentSizes().reduce((n, file) => n + file.size, 0) + readingBytes;
    const refused = refusedAttachment([{ name: detail.name, size }], held);
    detail.taken = true;
    if (refused !== undefined) {
      setAttachmentReadError(failureText({ key: 'error.attachmentTooLarge', detail: refused }));
      return;
    }
    setAttachmentReadError(undefined);
    batch(() => {
      let added: Inlined = { name: detail.name, block: detail.block };
      editDraft((d) => {
        added = { name: detail.name, block: `${d.text ? '\n\n' : ''}${detail.block}` };
        const image = detail.image ? { mediaType: detail.image.mediaType, base64: detail.image.base64 } : undefined;
        if (image) called.set(image, detail.name);
        return { ...d, text: d.text + added.block, images: image ? [...d.images, image] : d.images };
      });
      setInlined((all) => [...all, added]);
    });
    warmed = false;
    field?.focus();
    field?.setSelectionRange(field.value.length, field.value.length);
  };
  document.addEventListener(PAGE_PICK, takePick);
  onCleanup(() => document.removeEventListener(PAGE_PICK, takePick));
  const keepEditingFocus = (event: MouseEvent) => {
    if (event.button === 0 && historyMode()) event.preventDefault();
  };
  onCleanup(() => { historyTurn++; cancelHistoryRead(); });
  const browseHistory = (move: number) => {
    rememberDraft();
    setHistoryMode('browse');
    setRecalling(true);
    historyIndex += move;
    const ticket = ++historyTurn;
    void loadHistory().then((list) => {
      if (ticket !== historyTurn || !focused() || historyMode() !== 'browse') return;
      setRecalling(false);
      historyIndex = Math.min(list.length - 1, Math.max(-1, historyIndex));
      if (historyIndex < 0) leaveHistory(true);
      else putHistoryText(list[historyIndex]!);
    });
  };
  const lookForMention = (el: HTMLTextAreaElement) => {
    const found = triggerAt(el);
    if (!found) return closeMentions();
    if (found.at === mention?.at && found.query === mention.query && found.kind === mention.kind) return;
    if (found.kind !== mention?.kind) setMentions([]);
    mention = found;
    setKind(found.kind);
    const ticket = ++asked;
    const ask = props.onMention;
    const commands = props.onCommands;
    const canAside = props.canAside;
    setPending(true);
    clearTimeout(asking);
    clearTimeout(slowing);
    slowing = setTimeout(() => ticket === asked && setSlow(true), 300);
    const answered = (list: Completion[]) => {
      if (ticket !== asked) return;
      clearTimeout(slowing);
      setPending(false);
      setSlow(false);
      setMentions(list);
      setActive(0);
    };
    asking = setTimeout(() => {
      const query = found.query.toLowerCase();
      const request = found.kind === 'history'
        ? loadHistory().then((list) => list.filter((text) => text.toLowerCase().includes(query)).map((path) => ({ path, dir: false, history: true })))
        : found.kind === 'mention' ? ask!(found.query) : (commands?.() ?? Promise.resolve([])).catch(() => []).then((commands) => {
        const list: Completion[] = commands
          .filter((c) => props.vendors.includes(c.vendor) && c.name.toLowerCase().includes(query)
            && !(canAside && ['btw', 'recap'].includes(c.name.toLowerCase())))
          .sort((a, b) => Number(b.name.toLowerCase().startsWith(query)) - Number(a.name.toLowerCase().startsWith(query)))
          .map((command) => ({ path: `${command.vendor === 'claude' ? '/' : '$'}${command.name}`, dir: false, command }));
        if (props.canResearch && 'research'.includes(query)) list.unshift({ path: '/research', dir: false, research: true });
        if (canAside) {
          if ('recap'.includes(query)) list.unshift({ path: '/recap', dir: false, aside: 'recap' });
          if ('btw'.includes(query)) list.unshift({ path: '/btw', dir: false, aside: 'btw' });
        }
        return list.slice(0, 50);
      });
      void request.then(answered, () => answered([]));
    }, 60);
  };
  // Refresh only when these values change, not when their callers reread a streaming conversation or a model choice.
  const researchAvailable = createMemo(() => !!props.canResearch);
  const asideAvailable = createMemo(() => !!props.canAside);
  const commandVendor = createMemo(() => props.choice.vendor);
  const commandsVersion = createMemo(() => props.commandsVersion);
  createEffect(on(() => [asideAvailable(), researchAvailable(), commandVendor(), commandsVersion()], () => {
    if (mention?.kind !== 'command' || !field) return;
    closeMentions();
    lookForMention(field);
  }, { defer: true }));
  // The path takes the place of the `@` and what followed it, as a typed edit (undo takes it back). A file ends with a space;
  // a folder stays open, so its own entries show next. Nothing is put in unless the caret still ends that same `@`.
  const pickMention = (m: Completion) => {
    if (!field || !mention || pending()) return;
    if (m.history) {
      const ticket = ++historyTurn;
      setHistoryMode('browse');
      void loadHistory().then((list) => { if (ticket === historyTurn) historyIndex = list.indexOf(m.path); });
      putHistoryText(m.path);
      closeMentions();
      return;
    }
    if (m.aside && !props.canAside) return closeMentions();
    const now = triggerAt(field);
    if (now?.at !== mention.at || now.query !== mention.query || now.kind !== mention.kind) return closeMentions();
    if (m.aside === 'recap') {
      const text = field.value.slice(0, mention.at) + field.value.slice(field.selectionStart);
      closeMentions();
      editDraft((d) => ({ ...d, text }));
      props.onRecap?.();
      return;
    }
    const at = mention.at;
    if (m.command && props.choice.vendor === 'auto') {
      const choice = props.options.find((o) => o.choice.vendor === m.command!.vendor)?.choice;
      props.onChoice({ ...(choice ?? { vendor: m.command.vendor }), effort: DEFAULT_EFFORT });
      warmed = false;
    }
    field.focus();
    field.setSelectionRange(at, field.selectionStart ?? field.value.length);
    const words = m.command || m.aside || m.research ? `${m.path} ` : mentionText(m.path, m.dir);
    if (!document.execCommand('insertText', false, words)) {
      const text = field.value;
      field.value = text.slice(0, field.selectionStart) + words + text.slice(field.selectionEnd);
      field.dispatchEvent(new InputEvent('input', { bubbles: true }));
    }
  };
  const attachmentSizes = () => [
    ...[...draft().images, ...draft().files].map((file) => ({
      name: 'name' in file ? file.name : called.get(file) ?? t('composer.image'),
      size: file.base64.length / 4 * 3 - (file.base64.endsWith('==') ? 2 : file.base64.endsWith('=') ? 1 : 0),
    })),
    ...inlined().map((file) => ({ name: file.name, size: new TextEncoder().encode(file.block).length })),
  ];
  const refusedAttachment = (files: Iterable<{ name: string; size: number }>, held = 0) => {
    for (const file of files) {
      held += file.size;
      if (held > MAX_ATTACHMENTS_BYTES) return file.name || t('thumb.file');
    }
  };
  // Voice input (docs/design/voice.md). Words go in at the caret as each phrase is recognised; never sent by themselves. A
  // dictation belongs to the draft it started in: when the box moves to another draft or the message is sent, it ends.
  let voiceRev = 0;
  let startedRev = 0;
  // What this dictation wrote and where, with what it replaced, so the person's own Cancel or Escape can take it back.
  let written: { at: number; put: string; was: string }[] = [];
  // Each edit moves the pieces after it; a piece that was itself edited no longer matches and is left alone.
  createComputed(on(() => draft().text, (text, before) => {
    for (const piece of written) {
      const moved = piece.at + text.length - (before?.length ?? 0);
      if (!text.startsWith(piece.put, piece.at) && text.startsWith(piece.put, moved)) piece.at = moved;
    }
  }, { defer: true }));
  const [offer, setOffer] = createSignal<{ name: string; path: string }>();
  const within = <T,>(ask: (signal: AbortSignal) => Promise<T> | undefined, fallback: T): Promise<T> => {
    const stop = new AbortController();
    const slow = setTimeout(() => stop.abort(), 800);
    return Promise.race([
      Promise.resolve(ask(stop.signal)).catch(() => fallback),
      new Promise<T>((done) => stop.signal.addEventListener('abort', () => done(fallback))),
    ]).finally(() => clearTimeout(slow)) as Promise<T>;
  };
  const voice = createVoice({
    capture: props.voice?.capture ?? microphone,
    recogniser: props.voice?.recogniser ?? engineRecogniser,
    deviceId: () => voiceDevice(),
    hints: async () => {
      const [entries, earlier] = await Promise.all([
        within((signal) => props.onMention?.('').then((list) => (signal.aborted ? [] : list)), [] as Mention[]),
        within((signal) => props.onHistory?.(signal), [] as string[]),
      ]);
      return buildHints({ draft: draft().text, entries: entries.map((m) => m.path), earlier });
    },
    insert: (words) => {
      if (!alive || !field) return;
      if (startedRev !== voiceRev) return voice.cancel();
      const value = draft().text;
      const start = Math.min(value.length, field.selectionStart ?? value.length);
      const end = Math.min(value.length, field.selectionEnd ?? start);
      const put = insertSpoken(value, start, end, words);
      editDraft((d) => ({ ...d, text: put.value }));
      written.push({ at: start, put: put.value.slice(start, put.value.length - (value.length - end)), was: value.slice(start, end) });
      warm();
      queueMicrotask(() => field?.setSelectionRange(put.caret, put.caret));
    },
    onFile: (words) => void offerFile(words),
  });
  onCleanup(() => voice.cancel());
  onMount(primeVoice);
  createEffect(on(() => props.draftKey, () => { voiceRev++; voice.cancel(); setOffer(undefined); }, { defer: true }));
  // A spoken file name that is a file of the working folder is offered as a mention, never written as one by itself.
  const offerFile = async (words: string) => {
    const name = fileNames(normalizeSpoken(words))[0];
    if (!name || !props.onMention) return;
    const list = await props.onMention(name).catch(() => [] as Mention[]);
    const hits = list.filter((m) => !m.dir && m.path.split('/').pop()?.toLowerCase() === name.toLowerCase());
    if (hits.length === 1 && alive && draft().text.toLowerCase().includes(name.toLowerCase())) setOffer({ name, path: hits[0]!.path });
  };
  const takeOffer = () => {
    const o = offer();
    setOffer(undefined);
    if (!o) return;
    editDraft((d) => {
      const at = d.text.toLowerCase().indexOf(o.name.toLowerCase());
      return at < 0 ? d : { ...d, text: d.text.slice(0, at) + mentionText(o.path, false).trimEnd() + d.text.slice(at + o.name.length) };
    });
  };
  const startVoice = (how: 'toggle' | 'press') => {
    if (voice.state() === 'idle') { startedRev = voiceRev; written = []; }
    if (how === 'press') voice.press(); else voice.toggle();
  };
  let sendingAfterVoice = false;
  // Cancel and Escape, never the other ends of a dictation (another draft, a send, the box closing), where the words stay.
  // A send that was waiting for the last words is called off with them.
  const discardVoice = () => {
    voice.cancel();
    sendingAfterVoice = false;
    setOffer(undefined);
    for (const piece of written.reverse()) {
      const { at, put, was } = piece;
      if (!draft().text.startsWith(put, at)) continue;
      editDraft((d) => ({ ...d, text: d.text.slice(0, at) + was + d.text.slice(at + put.length) }));
      queueMicrotask(() => field?.setSelectionRange(at, at + was.length));
    }
    written = [];
  };
  // Sending while it listens finishes the dictation first, so the last words are in the message that goes.
  const send = () => {
    if (!voice.active()) return sendNow();
    if (sendingAfterVoice) return;
    sendingAfterVoice = true;
    void voice.confirm().then(() => {
      if (!sendingAfterVoice) return;
      sendingAfterVoice = false;
      if (alive) sendNow();
    }, () => { sendingAfterVoice = false; });
  };
  const sendNow = () => {
    if (!canSend() || historyMode() === 'search') return;
    const refused = refusedAttachment(attachmentSizes());
    if (refused !== undefined) {
      setAttachmentReadError(failureText({ key: 'error.attachmentTooLarge', detail: refused }));
      return;
    }
    leaveHistory(false);
    cancelHistoryRead();
    closeMentions();
    clearTimeout(pause);
    additions++;
    voiceRev++;
    setOffer(undefined);
    setAttachmentReadError(undefined);
    const sending = draft();
    sentWith.set(sending, inlined());
    batch(() => { setDraft(EMPTY); setInlined([]); });
    props.onSend(sending);
    warmed = false;
  };
  props.onReady?.((text, add) => {
    let end = text.length;
    editDraft((d) => {
      // A second click on the same request does not add it twice.
      const next = !add || !d.text.trim() ? text : d.text.trimEnd().endsWith(text.trimEnd()) ? d.text : `${d.text}\n\n${text}`;
      end = next.length;
      return { ...d, text: next };
    });
    warm();
    field?.focus();
    field?.setSelectionRange(end, end);
  });
  props.onRestore?.((saved) => {
    if (!alive || !attachmentsReady() || props.locked) return false;
    batch(() => {
      editDraft((newer) => hasContent() ? {
        text: newer.text ? `${newer.text}\n\n${saved.text}` : saved.text,
        images: [...newer.images, ...saved.images], files: [...newer.files, ...saved.files],
      } : saved);
      setInlined((current) => [...current, ...(sentWith.get(saved) ?? [])]);
    }); warmed = false;
    field?.focus(); return true;
  });
  props.onClearRestored?.((saved) => {
    if (draft() !== saved) return false;
    batch(() => { editDraft(() => EMPTY); setInlined([]); }); warmed = false; return true;
  });
  const add = async (list: Iterable<File>) => {
    const files = [...list];
    if (!files.length) return;
    // Escape or a late recall must not undo this edit while FileReader is still at work.
    if (historyMode()) leaveHistory(historyMode() === 'search');
    const key = activeKey;
    const generation = additions;
    const discarded = key ? attachmentDiscardVersion(key) : 0;
    const reading = {};
    const releaseRead = key ? retainAttachments(key) : () => {};
    let reserved = 0;
    setDirty(reading, true);
    try {
      if (!await hydration) return;
      const held = attachmentSizes().reduce((n, file) => n + file.size, 0);
      // Pending reads count too: two simultaneous drops must not each claim the whole message budget.
      // Each file that fits is taken: one too large does not cost the others.
      let bytes = 0;
      let refused: string | undefined;
      const fits = files.filter((file) => {
        const name = refusedAttachment([file], held + readingBytes + bytes);
        if (name !== undefined) { refused ??= name; return false; }
        bytes += file.size;
        return true;
      });
      const tooLarge = refused === undefined ? undefined : { key: 'error.attachmentTooLarge', detail: refused };
      if (!fits.length) throw tooLarge;
      readingBytes += bytes;
      reserved = bytes;
      if (alive && key === activeKey) setAttachmentReadError(undefined);
      const result = await attach(fits, EMPTY);
      const failure = result.failure ?? tooLarge;
      if (failure && alive && key === activeKey && generation === additions) setAttachmentReadError(failureText(failure));
      if (generation !== additions || (key && attachmentDiscardVersion(key) !== discarded)) return;
      if (!alive || key !== activeKey) {
        if (!key) return;
        await appendAttachments(key, { ...attachmentSnapshot(result.draft, result.inlined), text: result.draft.text }, discarded);
        return;
      }
      let added = result.inlined;
      batch(() => {
        editDraft((d) => {
          const gap = d.text ? '\n\n' : '';
          // The first small text file starts the added words, so the gap before them belongs to it: taking it away takes the gap too.
          added = result.inlined.map((item, i) => (i === 0 ? { ...item, block: gap + item.block } : item));
          return {
            text: result.draft.text ? `${d.text}${gap}${result.draft.text}` : d.text,
            images: [...d.images, ...result.draft.images],
            files: [...d.files, ...result.draft.files],
          };
        });
        setInlined((all) => [...all, ...added]);
      });
    } catch (err) {
      if (alive && key === activeKey && generation === additions) setAttachmentReadError(failureText(err));
    } finally { readingBytes -= reserved; releaseRead(); setDirty(reading, false); }
  };
  // The attachments, each its own. A memo per kind, so typing (which makes a new draft) never builds the thumbnails again.
  const images = createMemo(() => draft().images);
  const files = createMemo(() => draft().files);
  const count = () => images().length + files().length + inlined().length;
  const countLabel = () => t('composer.attachmentsCount', { n: count() });
  const shown = keepForExit(() => count() > 0);
  const closeAttachments = () => {
    setAttachmentsOpen(false);
    (count() ? attachmentCount : field)?.focus({ preventScroll: true });
  };
  const toggleAttachments = () => {
    if (attachmentsOpen()) {
      closeAttachments();
      return;
    }
    setAttachmentsOpen(true);
    queueMicrotask(() => {
      if (attachmentsOpen()) attachmentPanel?.querySelector<HTMLButtonElement>('.thumb-x')?.focus({ preventScroll: true });
    });
  };
  const removeFromPanel = (remove: () => void) => {
    const wasOpen = attachmentsOpen();
    remove();
    if (!wasOpen) return;
    if (!count()) closeAttachments();
    else if (!attachmentPanel?.contains(document.activeElement)) {
      attachmentPanel?.querySelector<HTMLButtonElement>('.thumb-x')?.focus({ preventScroll: true });
    }
  };
  createEffect(on(() => props.draftKey, () => {
    attachmentHadFocus = false;
    setAttachmentsOpen(false);
  }, { defer: true }));
  createEffect(() => {
    if (count()) return;
    attachmentHadFocus = false;
    setAttachmentsOpen(false);
  });
  const dropImage = (image: Draft['images'][number]) => batch(() => {
    editDraft((d) => ({ ...d, images: d.images.filter((i) => i !== image) }));
    setAttachmentReadError(undefined);
  });
  const dropFile = (file: Draft['files'][number]) => batch(() => {
    editDraft((d) => ({ ...d, files: d.files.filter((f) => f !== file) }));
    setAttachmentReadError(undefined);
  });
  const dropText = (item: Inlined) => batch(() => {
    setAttachmentReadError(undefined);
    setInlined((all) => all.filter((i) => i !== item));
    editDraft((d) => ({ ...d, text: d.text.replace(item.block, '') }));
  });
  const dropAll = () => batch(() => {
    additions++;
    setAttachmentReadError(undefined);
    editDraft((d) => ({ ...d, images: [], files: [], text: inlined().reduce((text, i) => text.replace(i.block, ''), d.text) }));
    setInlined([]);
  });

  // "Ver todos os comandos": the palette opens in command mode, the list closes behind it.
  const openAllCommands = () => {
    closeMentions();
    document.dispatchEvent(new CustomEvent(PALETTE_COMMANDS));
  };
  // Stop with helpers at work says what it ends and offers to let them work; it closes by itself once they are done.
  const [stopping, setStopping] = createSignal(false);
  let stopButton: HTMLButtonElement | undefined;
  /** Helpers at work go with the reply, so Stop asks first. */
  const stop = () => (props.helpers ? setStopping(true) : props.onStop());
  // A focused Stop about to be disabled or removed would leave the keyboard on the page: the message field takes it. A
  // computed, so it reads where the focus is before the button changes.
  createComputed(() => {
    if ((!props.busy || props.stopping) && stopButton && document.activeElement === stopButton) field?.focus();
  });
  createEffect(() => {
    if (!props.busy || !props.helpers) setStopping(false);
  });

  return (
    <form
      class="composer"
      data-tour="composer"
      classList={{ 'attachments-open': attachmentsOpen() }}
      aria-busy={!attachmentsReady() && !attachmentLoadFailed()}
      on:keydown={(e) => {
        if (e.key !== 'Escape' || !attachmentsOpen() || e.defaultPrevented) return;
        if (e.target !== attachmentCount && !attachmentPanel?.contains(e.target as Node | null)) return;
        e.preventDefault();
        e.stopPropagation();
        closeAttachments();
      }}
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (e.dataTransfer) void add(e.dataTransfer.files);
      }}
    >
      <div class="composer-notices">
      <Show when={props.temporary}>
        <p class="hint" data-temporary-chat role="status">{t('chat.temporaryLine')}</p>
      </Show>
      <Show when={attachmentReadError()}>
        {(message) => <p class="note err composer-attachment-error" id={attachmentReadNotice} role="alert">{message()}</p>}
      </Show>
      <Show when={attachmentError()}>
        <p class="hint" id={draftNoticeId} role="status">{t(attachmentLoadFailed() ? 'composer.draftLoadFailed' : 'composer.draftSaveFailed')}
          <Show when={attachmentLoadFailed()}>
            <button type="button" class="more" onClick={() => {
              additions++;
              setAttachmentLoadFailed(false);
              setAttachmentsReady(true);
              if (activeKey) void keepAttachments(activeKey, { images: [], files: [], inlined: [] }, { source: attachmentSource });
            }}>{t('composer.removeAttachments')}</button>
          </Show>
          <Show when={!attachmentLoadFailed()}>
            <button type="button" class="more" onClick={() => activeKey && void keepAttachments(activeKey, attachmentSnapshot(draft(), inlined()), { source: attachmentSource })}>{t('changes.retry')}</button>
          </Show>
        </p>
      </Show>
      </div>
      {/* The row opens and closes with its height, so the box never jumps when the first file lands or the last one goes. */}
      <Show when={shown()}>
        <div class="fold attachments" classList={{ open: count() > 0 }} inert={count() === 0}
          id={attachmentPanelId} ref={(el) => (attachmentPanel = el)} role="group" aria-label={countLabel()}
          on:focusin={() => { attachmentHadFocus = true; }}
          on:focusout={(e) => {
            if (e.relatedTarget ? !e.currentTarget.contains(e.relatedTarget as Node) : getComputedStyle(e.currentTarget).display !== 'none') {
              attachmentHadFocus = false;
            }
          }}>
          <div class="fold-inner">
            <div class="attach-row" ref={animateList} onMouseDown={keepEditingFocus}>
              <For each={images()}>{(image) => <Thumb name={called.get(image) ?? t('composer.image')} src={`data:${image.mediaType};base64,${image.base64}`} onRemove={() => removeFromPanel(() => dropImage(image))} />}</For>
              <For each={files()}>{(file) => <Thumb name={file.name} onRemove={() => removeFromPanel(() => dropFile(file))} />}</For>
              <For each={inlined()}>{(item) => <Thumb name={item.name} onRemove={() => removeFromPanel(() => dropText(item))} />}</For>
              <Show when={count() > 1}>
                <button type="button" class="more attach-all" onClick={() => removeFromPanel(dropAll)}>
                  {t('composer.removeAttachments')}
                </button>
              </Show>
            </div>
          </div>
        </div>
      </Show>
      <div class="composer-body">
      <Show when={props.about}>
        {(name) => (
          <p class="composer-about" id="composer-about">
            <span>{t('composer.about', { name: name() })}</span>
            <button type="button" class="iconbtn" onMouseDown={keepEditingFocus} aria-label={t('composer.aboutDrop')} title={t('composer.aboutDrop')} onClick={() => props.onDropAbout?.()}>
              <Icon name="close" small />
            </button>
          </p>
        )}
      </Show>
      <textarea
        data-restore="composer"
        aria-label={t('composer.message')}
        aria-describedby={[attachmentReadError() && attachmentReadNotice, attachmentError() && draftNoticeId, props.about && 'composer-about'].filter(Boolean).join(' ') || undefined}
        rows={1}
        placeholder={historyMode() === 'search' ? t('composer.history') : props.placeholder}
        value={draft().text}
        onFocus={(e) => {
          setFocused(true);
          lookForMention(e.currentTarget);
        }}
        onBlur={() => {
          voice.release();
          setFocused(false);
          leaveHistory(true);
          cancelHistoryRead();
          setHistoryError(false);
        }}
        aria-controls={mentions().length ? 'composer-mentions' : undefined}
        aria-activedescendant={mentions().length ? `mention-${active()}` : undefined}
        onInput={(e) => {
          const text = e.currentTarget.value;
          if (historyMode() === 'search') setDraft((d) => ({ ...d, text }));
          else editDraft((d) => ({ ...d, text }));
          lookForMention(e.currentTarget);
          if (historyMode() === 'search') return;
          warm();
          clearTimeout(pause);
          if (text.trim()) pause = setTimeout(() => props.onPause(text), 300);
        }}
        onKeyDown={(e) => {
          if (e.isComposing) return;
          if (pressed(e, 'dictate')) {
            e.preventDefault();
            e.stopPropagation();
            if (!e.repeat && !props.locked) startVoice('press');
            return;
          }
          if (e.key === 'Escape' && voice.active()) {
            e.preventDefault();
            e.stopPropagation();
            discardVoice();
            return;
          }
          if (props.onHistory && pressed(e, 'search')) {
            e.preventDefault();
            e.stopPropagation();
            rememberDraft();
            historyTurn++;
            closeMentions();
            setHistoryMode('search');
            setRecalling(false);
            putHistoryText('');
            lookForMention(e.currentTarget);
            return;
          }
          if (historyMode() && e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            leaveHistory(true);
            return;
          }
          const list = mentions();
          // The command list's footer row is one more stop after its last command.
          const total = list.length + (kind() === 'command' ? 1 : 0);
          if (mention && (list.length || pending() || mention.kind === 'history' || e.key === 'Escape')) {
            const moves: Record<string, number> = { ArrowDown: 1, ArrowUp: -1 };
            if (e.key in moves && list.length) {
              e.preventDefault();
              setActive((i) => (i + moves[e.key]! + total) % total);
              return;
            }
            // While the answer for what was just typed is on its way, Enter neither sends nor puts in an older entry; with
            // no list on screen yet, only Enter waits.
            if ((e.key === 'Enter' || (e.key === 'Tab' && list.length)) && !e.shiftKey) {
              e.preventDefault();
              if (list.length) active() === list.length && total > list.length ? openAllCommands() : pickMention(list[active()]!);
              return;
            }
            if (e.key === 'Escape') {
              // The list closes; the window's own Escape (the running column, a dialog) does not hear it.
              e.preventDefault();
              e.stopPropagation();
              closeMentions();
              return;
            }
          }
          const el = e.currentTarget;
          if (props.onHistory && (!mention || (!pending() && !list.length && mention.kind !== 'history')) && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey &&
            el.selectionStart === el.selectionEnd &&
            ((e.key === 'ArrowUp' && caretOnFirstLine(el)) ||
              (e.key === 'ArrowDown' && historyMode() === 'browse'))) {
            e.preventDefault();
            closeMentions();
            browseHistory(e.key === 'ArrowUp' ? 1 : -1);
            return;
          }
          // Esc with nothing else to close stops the reply, the way the Stop button does: helpers at work ask first.
          if (e.key === 'Escape' && props.busy && !props.stopping && !attachmentsOpen()) {
            e.preventDefault();
            e.stopPropagation();
            stop();
            return;
          }
          if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
            e.preventDefault();
            send();
          }
        }}
        // The caret moved away from the token (or to another one): the shared list follows it.
        onKeyUp={(e) => {
          // Letting go of the shortcut ends a held dictation (push to talk); a short press has left it on.
          if (e.key === ' ' || e.key === 'Control' || e.key === 'Shift' || e.key === 'Meta') voice.release();
          if (/^(Arrow(Left|Right)|Home|End|Page(Up|Down))$/.test(e.key)) lookForMention(e.currentTarget);
        }}
        onClick={(e) => lookForMention(e.currentTarget)}
        onPaste={(e) => {
          const images = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
          // Cells or a passage copied from an office program bring a picture of themselves too: the words are what was meant.
          if (images.length && !e.clipboardData?.getData('text/plain')) {
            e.preventDefault();
            void add(images);
          }
        }}
        autofocus
        ref={(el) => {
          field = el;
          queueMicrotask(() => el.focus());
        }}
      />
      <VoiceStrip voice={{ ...voice, cancel: discardVoice }} />
      <VoiceNotice voice={voice} offer={offer()} onOffer={takeOffer} onDismissOffer={() => setOffer(undefined)} />
      <Show when={slow() && !mentions().length}>
        <p class="mentions waiting" role="status">{t('composer.mentionsWaiting')}</p>
      </Show>
      <Show when={historyError() || (historyMode() === 'search' && !pending() && !mentions().length)}>
        <p class="mentions waiting" role="status">{t(historyError() ? 'composer.historyFailed' : 'composer.historyEmpty')}</p>
      </Show>
      <Show when={mentions().length}>
        <ul class="mentions" id="composer-mentions" role="listbox" aria-label={t(kind() === 'history' ? 'composer.history' : kind() === 'command' ? 'composer.commands' : 'composer.mentions')} aria-busy={pending()}>
          <Show when={kind() === 'command'}><li class="mention-head" role="presentation">{t('composer.suggested')}</li></Show>
          <For each={mentions()}>
            {(m, i) => (
              <li
                id={`mention-${i()}`}
                role="option"
                aria-selected={i() === active()}
                classList={{ on: i() === active(), cmd: !!(m.command || m.aside || m.research) }}
                onMouseDown={(e) => {
                  // The box keeps focus, so the list is still there when the click lands; only the main button picks.
                  if (e.button !== 0) return;
                  e.preventDefault();
                  pickMention(m);
                }}
                onMouseMove={() => setActive(i())}
              >
                <Show when={!(m.command || m.aside || m.research)}><Icon name={m.dir ? 'folder' : 'sheet'} small /></Show>
                <span>{m.path}</span>
                <Show when={m.aside || m.research || m.command?.note}><span class="mention-note">{m.aside ? t(m.aside === 'recap' ? 'aside.recap' : 'aside.title') : m.research ? t('composer.research') : m.command!.note}</span></Show>
                <Show when={m.command && mixedCommands()}>
                  <span class="mention-vendor">{t('composer.commandAgent', { name: vendorName(m.command!.vendor) })}</span>
                </Show>
                <Show when={i() === active() && kind() !== 'history'}><kbd aria-hidden="true">{t('key.enter')}</kbd><span class="mention-insert" aria-hidden="true">{t('composer.insert')}</span></Show>
              </li>
            )}
          </For>
          <Show when={kind() === 'command'}>
            <li class="mention-foot" role="presentation">
              <button type="button" id="mention-all" class="mention-all" classList={{ on: active() === mentions().length }} onMouseDown={(e) => { if (e.button !== 0) return; e.preventDefault(); openAllCommands(); }} onMouseMove={() => setActive(mentions().length)}>
                <Icon name="list" small /><span>{t('composer.allCommands')}</span><Icon name="right" small />
              </button>
            </li>
          </Show>
        </ul>
      </Show>
      <div class="cbar">
        <div class="cbar-choices">
        <button type="button" class="iconbtn" onMouseDown={keepEditingFocus} aria-label={t('composer.attach')} title={t('composer.attach')} onClick={() => fileInput?.click()}>
          <Icon name="plus" small />
        </button>
        <input ref={(el) => (fileInput = el)} type="file" multiple hidden onChange={(e) => {
          if (e.currentTarget.files) void add(e.currentTarget.files);
          e.currentTarget.value = '';
        }} />
        <ModelMenu options={props.options} choice={props.choice} conversation={props.modelContext} disabled={props.locked} onOpen={setModelMenu} onChoice={(choice) => {
          props.onChoice(choice);
          warmed = false;
        }} />
        <Show when={props.mode && props.onMode}>
          <PermissionChip mode={props.mode!} onMode={props.onMode!} onSettings={props.onSettings} onOpen={setAccessMenu} defaultMode={props.defaultMode} note={props.accessNote} disabled={props.savingMode} />
          <Show when={props.always?.length && props.onForget}><AlwaysAllowed tools={props.always!} onForget={props.onForget!} /></Show>
          <Show when={props.savingMode}><span class="note" role="status">{t('feedback.saving')}</span></Show>
        </Show>
        {/* The boards' composer (4-11) has no keep-going chip: it is turned on from the command palette and shows here while on. */}
        <Show when={props.keepGoing && props.onKeepGoing}>
          <button
            type="button"
            class="chip choose keep"
            aria-pressed={props.keepGoing}
            title={t(props.keepGoing ? (props.busy ? 'composer.keepGoing.onLater' : 'composer.keepGoing.on') : 'composer.keepGoing.line')}
            onClick={() => props.onKeepGoing!(!props.keepGoing)}
          >
            <Icon name="loop" small />
            <span>{t('composer.keepGoing')}</span>
          </button>
        </Show>
        </div>
        <div class="cbar-end">
        <Show when={count()}>
          <button type="button" class="chip attachment-count" ref={(el) => (attachmentCount = el)}
            aria-expanded={attachmentsOpen()} aria-controls={attachmentPanelId} onClick={toggleAttachments}>
            {countLabel()} <Icon name="down" small />
          </button>
        </Show>
        <MicButton voice={{ ...voice, toggle: () => startVoice('toggle') }} disabled={props.locked} />
        <Show when={props.busy && stopping()}>
          <StopAsk helpers={props.helpers ?? 0} onStop={() => {
            setStopping(false);
            props.onStop();
          }} onKeep={() => setStopping(false)} back={() => (stopButton?.isConnected && !stopButton.disabled ? stopButton : field)} />
        </Show>
        <Show when={props.busy && !stopping()}>
          <button ref={(el) => (stopButton = el)} type="button" class="send stop" disabled={props.stopping} onClick={stop} aria-label={t(props.stopping ? 'commands.stopping' : 'composer.stop')} title={props.stopping ? undefined : `${t('composer.stop')} (${cap('esc')})`}>
            <svg class="i sm" viewBox="0 0 24 24" aria-hidden="true" style={{ fill: 'currentColor', stroke: 'none' }}>
              <rect width="12" height="12" x="6" y="6" rx="2" />
            </svg>
          </button>
        </Show>
        <Show when={!props.busy || hasContent()}>
          <button type="submit" class="send" disabled={!canSend()} aria-label={t('composer.send')}
            onMouseDown={(e) => { if (e.button === 0 && historyMode() === 'browse') e.preventDefault(); }}>
            <Icon name="up" small />
          </button>
        </Show>
        </div>
      </div>
      </div>
    </form>
  );
}
