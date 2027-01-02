// The message boxes on screen: the conversation's own, and the one of the conversation open beside it (ui/SideChat.tsx).

const MAIN = '.composer:not(.beside-work .composer)';

/** The composer an action made at `from` belongs to: the side conversation's when it came from there, else the main one. */
export const composerAt = (from: Element | null | undefined): HTMLElement | null =>
  from?.closest('.beside-work')?.querySelector<HTMLElement>('.composer') ?? document.querySelector<HTMLElement>(MAIN);

/** The same composer's text field. */
export const boxAt = (from: Element | null | undefined): HTMLTextAreaElement | null => composerAt(from)?.querySelector('textarea') ?? null;
