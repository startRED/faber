// The keyboard is the person's (docs/design/show-view.md): a drawn page's frame holds it only after their own press on it
// or their Tab into it. Otherwise what they are typing would go to the page. `visual.js` reports the presses, under a
// token the page cannot read, and keeps the page's own `focus()` to the moments the person acted.

/** How long a press or a Tab counts, and how long a press reported late may still give the frame the keyboard back. */
const RECENT = 500;
/** Time for the press's own report to arrive before the focus is judged. */
const SETTLE = 50;

/** A page that takes the keyboard this often within `BURST` with no press between is shut out until it is redrawn. */
const TAKES = 5;
const BURST = 3000;

/** The page each frame shows, by its single-use address, and the token its guard sent. */
const guards = new WeakMap<Element, { page: string; token: string }>();
const takes = new WeakMap<Element, number[]>();
const shut = new WeakSet<Element>();
const pressed = new WeakMap<Element, number>();
const taken = new WeakMap<Element, number>();
let tabbed = -RECENT;
let home: HTMLElement | undefined;
let held: Element | null = null;
let judging: ReturnType<typeof setTimeout> | undefined;

// The side pane shows another version in the same frame and leaves the address in `data-asked`.
const opened = (frame: HTMLIFrameElement) => frame.dataset.asked ?? frame.src;
const drawnFrames = () => document.querySelectorAll<HTMLIFrameElement>('iframe[sandbox="allow-scripts"]');
const drawn = (element: Element | null): element is HTMLIFrameElement => !!element?.matches('iframe[sandbox="allow-scripts"]');

function judge(): void {
  judging = undefined;
  const at = document.activeElement;
  if (!drawn(at)) { held = null; return; }
  if (at === held) return;
  const now = performance.now();
  if (now - (pressed.get(at) ?? -RECENT) < RECENT || now - tabbed < RECENT) { held = at; return; }
  held = null;
  taken.set(at, now);
  const lately = [...(takes.get(at) ?? []).filter((time) => now - time < BURST), now];
  takes.set(at, lately);
  if (lately.length >= TAKES) { shut.add(at); at.inert = true; }
  at.blur();
  if (home?.isConnected) home.focus({ preventScroll: true });
}
const soon = () => { judging ??= setTimeout(judge, SETTLE); };

window.addEventListener('blur', soon);
document.addEventListener('focusin', (event) => {
  // A frame is never the place to go back to.
  if (drawn(event.target as Element)) return soon();
  // The Tab went somewhere else: it lets no frame take the keyboard afterwards.
  tabbed = -RECENT;
  home = event.target as HTMLElement;
  held = null;
}, true);
// Heard last, at the window: a Tab the screen used itself (the message box's list) or a window chord moves no focus.
window.addEventListener('keydown', (event) => {
  if (event.key === 'Tab' && !event.defaultPrevented && !event.ctrlKey && !event.altKey && !event.metaKey) tabbed = performance.now();
});
window.addEventListener('message', (event) => {
  const data = event.data as { type?: unknown; token?: unknown; page?: unknown } | null;
  if (event.origin !== 'null' || typeof data?.type !== 'string' || !data.type.startsWith('faber-visual-')) return;
  const frame = [...drawnFrames()].find((each) => each.contentWindow === event.source);
  if (!frame) return;
  if (data.type === 'faber-visual-focused') return soon();
  if (typeof data.token !== 'string') return;
  // The first token a page sends is the guard's: it is posted before any of the page's scripts run. The page a frame
  // showed before cannot send one for the next, whose address it does not know.
  if (data.type === 'faber-visual-guard') {
    if (data.page !== opened(frame) || guards.get(frame)?.page === data.page) return;
    guards.set(frame, { page: data.page as string, token: data.token });
    takes.delete(frame);
    if (shut.delete(frame)) frame.inert = false;
    return;
  }
  if (data.type !== 'faber-visual-pressed' || guards.get(frame)?.token !== data.token) return;
  const now = performance.now();
  pressed.set(frame, now);
  takes.delete(frame);
  // Judged before the report came: the person did press, so the frame gets the keyboard back.
  if (now - (taken.get(frame) ?? -RECENT) < RECENT) { taken.delete(frame); held = frame; frame.focus({ preventScroll: true }); }
});
