// What an app's own view is told: its conversation's family, and nothing another family runs.
import type { AppState } from '../../shared/host.ts';

export const keepFamily = (state: AppState, by: string | undefined, family: (id: string) => string | undefined): AppState => {
  const owner = by === undefined ? undefined : family(by);
  const allowed = (id: string): boolean => owner !== undefined && family(id) === owner;
  return {
    ...state,
    ...(state.background && { background: { ...state.background, items: state.background.items.filter((item) => allowed(item.conversationId)) } }),
    running: { ...state.running, items: state.running.items.filter((item) => allowed(item.conversationId)) },
  };
};
