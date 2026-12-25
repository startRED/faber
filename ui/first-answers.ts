import type { api } from './api.ts';

/** What the screen asks before it draws. The clock goes first, for the state counts days by it; the rest need not wait for each other. */
export async function firstAnswers(ask: Pick<typeof api, 'setClock' | 'state' | 'updateStatus'>) {
  await ask.setClock(-new Date().getTimezoneOffset() * 60);
  const [state, update] = await Promise.all([
    ask.state(),
    // The current progress, for a window opened from the tray.
    ask.updateStatus().catch(() => undefined),
  ]);
  return { state, update };
}
