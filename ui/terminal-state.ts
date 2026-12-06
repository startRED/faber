import { createSignal } from 'solid-js';

// Which conversations have an interactive terminal open, for the Terminal tab's mark. It is a small set of ids, written when a
// terminal opens, closes or ends; the terminal itself lives in the engine.
const [open, setOpen] = createSignal<ReadonlySet<string>>(new Set());

export const terminalIsOpen = (id: string | undefined): boolean => !!id && open().has(id);

export function noteTerminal(id: string, on: boolean): void {
  setOpen((before) => {
    if (before.has(id) === on) return before;
    const next = new Set(before);
    if (on) next.add(id);
    else next.delete(id);
    return next;
  });
}
