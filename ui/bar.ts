/** A press on the window's title bar, which Windows keeps from the page: what closes on a press outside it closes now. */
export function barPressed(): void {
  // Every menu and panel of the screen closes itself on this event. Nothing else hears it as a press: a made-up event moves no
  // focus and holds no pointer.
  (document.querySelector('header.top') ?? document.body).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true }));
  // These two the browser closes by itself, and only on a press it saw.
  for (const panel of document.querySelectorAll<HTMLElement>('[popover=auto]:popover-open')) panel.hidePopover();
  if (CSS.supports('selector(select:open)')) document.querySelector<HTMLSelectElement>('select:open')?.blur();
}
