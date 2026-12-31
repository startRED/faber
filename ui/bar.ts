/** A press in the window, in the screen's own pixels. On the bare top bar, the window's title bar, Windows keeps it from the page:
 * what closes on a press outside it closes now. */
export function pressed(x: number, y: number): void {
  if (!document.elementFromPoint(x / devicePixelRatio, y / devicePixelRatio)?.matches('[data-tauri-drag-region]')) return;
  // Every menu and panel of the screen closes itself on this event. Nothing else hears it as a press: a made-up event moves no
  // focus and holds no pointer.
  (document.querySelector('header.top') ?? document.body).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true }));
  // These two the browser closes by itself, and only on a press it saw.
  for (const panel of document.querySelectorAll<HTMLElement>('[popover=auto]:popover-open')) panel.hidePopover();
  openList()?.blur();
}

const openList = () => (CSS.supports('selector(select:open)') ? document.querySelector<HTMLSelectElement>('select:open') : null);
/** While a drop-down list is open, Escape closes that list and nothing else: the page, panel or window it sits in never hears
 * the key. Installed before anything else listens on the window. */
export function escapeClosesList(open: () => Element | null = openList): () => void {
  const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && open()) e.stopImmediatePropagation(); };
  window.addEventListener('keydown', key, true);
  return () => window.removeEventListener('keydown', key, true);
}
