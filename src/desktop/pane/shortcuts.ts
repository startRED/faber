// The keys of the browser that a page may take for itself (an editor's own Ctrl+F). Electron tells nobody which keys a page
// left, so a listener in a world of its own, where the page cannot reach it, tells the ones it did over a DevTools binding.
export type PageKey = 'find' | 'findNext' | 'findPrevious' | 'print' | 'reloadAll';

/** The key as the listener spells it: Ctrl and Shift, then the key. */
export const PAGE_KEYS: Readonly<Record<string, PageKey>> = {
  'c f': 'find', ' f3': 'findNext', 'c g': 'findNext', 's f3': 'findPrevious', 'cs g': 'findPrevious',
  'c p': 'print', 'c f5': 'reloadAll', 'cs r': 'reloadAll',
};
export const WORLD = 'faber-keys';
export const BINDING = 'faberKey';

export const LISTENER = `addEventListener('keydown', (event) => {
  if (!event.isTrusted || event.altKey || event.metaKey || event.repeat) return;
  const name = (event.ctrlKey ? 'c' : '') + (event.shiftKey ? 's' : '') + ' ' + event.key.toLowerCase();
  // The page's own listeners come after this one: whether they took the key is known once they all ran.
  if (${JSON.stringify(Object.keys(PAGE_KEYS))}.includes(name)) setTimeout(() => event.defaultPrevented || ${BINDING}(name));
});`;

/** The key a DevTools event tells; null for any other event. */
export function keyIn(method: string, params: unknown): PageKey | null {
  const { name, payload } = (params ?? {}) as { name?: unknown; payload?: unknown };
  if (method !== 'Runtime.bindingCalled' || name !== BINDING || typeof payload !== 'string') return null;
  return Object.hasOwn(PAGE_KEYS, payload) ? (PAGE_KEYS[payload] ?? null) : null;
}
