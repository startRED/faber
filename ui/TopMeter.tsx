import { createSignal, onCleanup, Show, type JSX } from 'solid-js';
import { keepForExit } from './motion.ts';

/** A quiet reading in the top bar that opens a panel with what is behind it (the context, the model on this PC). The panel is in
 * the page only while it is open. */
export function TopMeter(props: {
  /** The panel's id in the page. */
  panel: string;
  title: string;
  tip: string;
  testid: string;
  near?: boolean;
  face: JSX.Element;
  onOpen?: () => void;
  /** `close(true)` gives the focus back to the reading. */
  children: (close: (back: boolean) => void) => JSX.Element;
}) {
  const [open, setOpen] = createSignal(false);
  const shown = keepForExit(open);
  let root: HTMLElement | undefined;
  let button: HTMLButtonElement | undefined;
  const close = (back: boolean) => {
    setOpen(false);
    if (back) button?.focus({ preventScroll: true });
  };
  const toggle = () => {
    if (open()) return close(false);
    setOpen(true);
    props.onOpen?.();
  };
  const outside = (e: PointerEvent) => open() && e.target instanceof Node && !root?.contains(e.target) && close(false);
  // The top layer answers Esc wherever focus is, ahead of the bars and columns under it (Find yields to it).
  const key = (e: KeyboardEvent) => {
    if (open() && e.key === 'Escape' && !e.defaultPrevented) {
      e.preventDefault();
      e.stopImmediatePropagation();
      close(root?.contains(document.activeElement) ?? false);
    }
  };
  window.addEventListener('pointerdown', outside, true);
  window.addEventListener('keydown', key, true);
  onCleanup(() => {
    window.removeEventListener('pointerdown', outside, true);
    window.removeEventListener('keydown', key, true);
  });
  return (
    // Focus that goes to another control closes it, so two readings never have their panels open at once.
    <span class="ctx-wrap" ref={(el) => (root = el)} on:focusout={(e) => { if (open() && e.relatedTarget instanceof Node && !root?.contains(e.relatedTarget)) close(false); }}>
      <button
        type="button"
        class="ctx"
        classList={{ near: props.near }}
        aria-label={props.tip}
        title={props.tip}
        aria-expanded={open()}
        aria-controls={props.panel}
        data-testid={props.testid}
        ref={(el) => (button = el)}
        onClick={toggle}
      >
        {props.face}
      </button>
      <Show when={shown()}>
        <div class="ctx-panel" id={props.panel} classList={{ leaving: !open() }} inert={!open()} role="dialog" aria-label={props.title}>
          {props.children(close)}
        </div>
      </Show>
    </span>
  );
}
