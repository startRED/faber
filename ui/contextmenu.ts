import { createSignal } from 'solid-js';
import { t } from './i18n.ts';
import { browserKey } from './keys.ts';
import { chosenWords } from './markdown.tsx';
import { spelling } from './shell.ts';
import { pictureItems } from './Viewer.tsx';

// Right-click in Faber. The browser's own menu (Back, Reload, Print...) never shows. Where a menu helps, it is Faber's: a
// row, a message, selected text or a text field opens `openMenu`; anywhere else nothing opens at all.

export interface MenuItem {
  id: string;
  label: string;
  /** A line under the label that says what the item does, for one whose name alone does not. */
  hint?: string;
  run: () => void;
  /** Read again at the moment of choosing, so an item that became unavailable while the menu was open does nothing. */
  disabled?: boolean | (() => boolean);
  /** The item is one of a set of choices, and this says whether it is the current one. */
  checked?: boolean;
  /** A destructive action: it goes last, in the danger colour. */
  danger?: boolean;
  /** The first activation only arms the item and shows this text instead; the second one runs it. */
  confirm?: string;
  /** One letter that chooses the item while the menu is open, shown at the item's end (a destructive item still needs its second press). */
  key?: string;
  /** The item sends its row somewhere the screen follows, and the list gives it the focus there: the menu finds no other place for it. */
  follows?: boolean;
}

export interface OpenMenu {
  x: number;
  y: number;
  items: MenuItem[];
  /** Weak: the exit host caches the last menu even after its source leaves the screen. */
  origin?: WeakRef<Element>;
  /** Where focus goes back to when the menu closes by itself (Esc, Tab, a chosen item). */
  focus: HTMLElement | null;
  /** Opened from the keyboard: the first item takes focus. */
  keyboard: boolean;
}

const [menu, setMenu] = createSignal<OpenMenu>();
export { menu };

// The look for another place for the focus, owed on the next frame. A busy page draws that frame late, so whatever takes the
// focus first ends it: a frame that found nothing focused could not tell an item's dropped focus from a person's own choice.
let looking = 0;
function stopLooking(): void {
  cancelAnimationFrame(looking);
  document.removeEventListener('focusin', stopLooking);
}

/** Closes the menu; `refocus` gives focus back to where it was, or, when the chosen item takes that element away (archive,
 * delete), to the first control of the nearest place that is left, so the focus never falls to the page. `follows`: the row
 * takes the focus along (see `MenuItem`). */
export function closeMenu(refocus = false, follows = false): void {
  waiting = undefined;
  const open = menu();
  setMenu(undefined);
  const from = open?.focus;
  if (!refocus || !from) return;
  if (from.isConnected) from.focus({ preventScroll: true });
  stopLooking();
  if (follows) return;
  const around: Element[] = [];
  for (let up = from.parentElement; up && around.length < 4; up = up.parentElement) around.push(up);
  // The item runs after this call: look again once it has had its way.
  document.addEventListener('focusin', stopLooking);
  looking = requestAnimationFrame(() => {
    stopLooking();
    if (from.isConnected || (document.activeElement && document.activeElement !== document.body)) return;
    around.find((el) => el.isConnected)?.querySelector<HTMLElement>('button:not(:disabled), [href], input:not(:disabled), [tabindex="0"]')?.focus({ preventScroll: true });
  });
}

/** Opens a menu at the pointer (or at the focused element when the keyboard asked). Call it from a `contextmenu` handler. */
export function openMenu(e: MouseEvent, items: MenuItem[], focus: HTMLElement | null = document.activeElement as HTMLElement | null): void {
  e.preventDefault();
  e.stopPropagation();
  if (items.length === 0) return;
  const keyboard = e.button !== 2;
  let { clientX: x, clientY: y } = e;
  if (keyboard && x === 0 && y === 0 && e.target instanceof Element) {
    const box = e.target.getBoundingClientRect();
    x = box.left + Math.min(24, box.width / 2);
    y = box.bottom;
  }
  const origin = e.target instanceof Element ? e.target : focus;
  setMenu({ x, y, items, origin: origin ? new WeakRef(origin) : undefined, focus, keyboard });
}

/** Whether an item cannot be chosen right now. */
export const unavailable = (item: MenuItem): boolean => (typeof item.disabled === 'function' ? item.disabled() : (item.disabled ?? false));

export const copyItem = (text: string): MenuItem => ({ id: 'copy', label: t('menu.copy'), disabled: !text, run: () => void navigator.clipboard.writeText(text) });
const copyChosen = (range: Range, text: string): MenuItem => {
  const copy = chosenWords(range, text);
  return { ...copyItem(text), run: () => void copy() };
};

export const openBesideItem = (run: () => void): MenuItem => ({ id: 'open-beside', label: t('media.webOpenBeside'), run });

const TEXT_TYPES = new Set(['text', 'search', 'email', 'url', 'tel', 'password', 'number', '']);

/** The text box under the pointer, or nothing for a checkbox, a button and the like. */
function fieldOf(target: Element | null): HTMLInputElement | HTMLTextAreaElement | null {
  const field = target?.closest('input, textarea');
  if (field instanceof HTMLTextAreaElement) return field;
  return field instanceof HTMLInputElement && TEXT_TYPES.has(field.type) ? field : null;
}

function editItems(el: HTMLInputElement | HTMLTextAreaElement): MenuItem[] {
  const selected = () => el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0);
  const none = !selected();
  const locked = el.readOnly || el.disabled;
  const secret = el.type === 'password';
  return [
    {
      id: 'cut',
      label: t('menu.cut'),
      disabled: none || locked || secret,
      run: () => {
        void navigator.clipboard.writeText(selected());
        el.focus();
        document.execCommand('delete');
      },
    },
    { id: 'copy', label: t('menu.copy'), disabled: none || secret, run: () => void navigator.clipboard.writeText(selected()) },
    {
      id: 'paste',
      label: t('menu.paste'),
      disabled: locked,
      run: () =>
        void navigator.clipboard.readText().then((text) => {
          el.focus();
          // insertText keeps the field's undo history; the fallback writes the text itself and tells the page.
          if (document.execCommand('insertText', false, text)) return;
          el.setRangeText(text, el.selectionStart ?? el.value.length, el.selectionEnd ?? el.value.length, 'end');
          el.dispatchEvent(new Event('input', { bubbles: true }));
        }, () => {}),
    },
    { id: 'all', label: t('menu.selectAll'), disabled: !el.value, run: () => (el.focus(), el.select()) },
  ];
}

/** The selected text and where it is, when the click lands on it. */
function selectionAt(e: MouseEvent): [Range, string] | undefined {
  const selection = getSelection();
  if (!selection || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  const hit = [...range.getClientRects()].some((r) => e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom);
  const text = selection.toString();
  return hit && text ? [range, text] : undefined;
}

/** The menu of a text field that waits to hear what the word under it could be. */
let waiting: { field: Element; open: (word?: string, corrections?: string[]) => void } | undefined;

export function corrections(word: string, words: string[]): void {
  waiting?.open(word, words);
}

/** Opens a text field's menu, with the corrections of a misspelt word on top. The browser looks the word up only when the page
 * leaves it the event, and Electron draws no menu of its own for it. The answer takes a few milliseconds; a menu without it
 * opens all the same. */
export function openField(e: MouseEvent, field: HTMLInputElement | HTMLTextAreaElement, wait: boolean): void {
  const open = (word = '', words: string[] = []) => {
    if (waiting?.open !== open) return;
    const value = field.value;
    const start = field.selectionStart;
    const end = field.selectionEnd;
    let from = start ?? 0;
    if (word) {
      if (start === null || end === null || document.activeElement !== field || field.readOnly || field.disabled || field.type === 'password') return;
      if (start === end) {
        const left = Math.max(0, start - word.length - 1);
        const around = value.slice(left, start + word.length + 1);
        const segments = new Intl.Segmenter(undefined, { granularity: 'word' }).segment(around);
        let segment = segments.containing(start - left);
        if (!segment?.isWordLike && start > left) segment = segments.containing(start - left - 1);
        if (segment?.segment !== word) return;
        from = left + segment.index;
      } else if (value.slice(start, end) !== word) return;
    }
    waiting = undefined;
    const replace = (text: string) => {
      if (document.activeElement !== field || field.value !== value || field.selectionStart === null || field.readOnly || field.disabled || field.type === 'password') return;
      field.setSelectionRange(from, from + word.length);
      if (document.execCommand('insertText', false, text)) return;
      field.setRangeText(text, from, from + word.length, 'end');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    };
    openMenu(e, [...words.map((label, i): MenuItem => ({ id: `correct-${i}`, label, run: () => replace(label) })), ...editItems(field)], field);
  };
  waiting = { field, open };
  if (!wait) return open();
  e.stopPropagation();
  setTimeout(open, 250);
}

let installed = false;
let keyAt = 0;

/** Wires the page once: text fields, selected text and pictures get their menu, every other right-click is only stopped (rows and
 * messages open theirs from their own handler, which runs before this one), and the browser's reload, print and save
 * shortcuts do nothing. */
export function installContextMenu(): void {
  if (installed) return;
  installed = true;
  // Capture phase: the menu of a text field or of a selection wins over the menu of the row it sits in.
  window.addEventListener(
    'contextmenu',
    (e) => {
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest('.cmenu')) return e.preventDefault();
      // A key press gives the page this event too, after the keydown below has opened the menu.
      if (e.isTrusted && e.button !== 2 && performance.now() - keyAt < 500) return (e.preventDefault(), e.stopPropagation());
      const field = fieldOf(target);
      if (field) return openField(e, field, !!spelling && e.isTrusted);
      const chosen = selectionAt(e);
      if (chosen) return openMenu(e, [copyChosen(...chosen)]);
      // A picture that is a link keeps the answer's menu, which has the link's items too.
      const picture = target?.closest('a[href]') ? [] : pictureItems(target);
      if (picture.length) openMenu(e, picture);
    },
    true,
  );
  window.addEventListener('contextmenu', (e) => e.preventDefault());
  spelling?.onCorrections(corrections);
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
        // In a field the browser's own event comes at the caret, with the word there looked up.
        if (spelling && e.isTrusted && fieldOf(document.activeElement)) return;
        e.preventDefault();
        keyAt = performance.now();
        (document.activeElement ?? document.body).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, composed: true }));
      } else if (e.key === 'Escape' && (menu() || waiting)) {
        e.preventDefault();
        e.stopPropagation();
        closeMenu(true);
      } else if (browserKey(e)) {
        e.preventDefault();
      }
    },
    true,
  );
  // Anything else the person does closes an open menu.
  window.addEventListener('pointerdown', (e) => e.target instanceof Element && !e.target.closest('.cmenu') && closeMenu(), true);
  window.addEventListener('blur', () => closeMenu());
  window.addEventListener('resize', () => closeMenu());
  window.addEventListener('scroll', (e) => {
    const origin = waiting?.field ?? menu()?.origin?.deref();
    // Tail following in another area must not dismiss a menu whose source has not moved.
    if (!(e.target instanceof Element) || (!e.target.closest('.cmenu') && (!origin || e.target.contains(origin)))) closeMenu();
  }, true);
}
