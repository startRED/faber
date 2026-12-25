/** Typed news inside the engine's process. Listeners run at once, in the order they came; one that throws does not stop the rest. */
export interface Bus<Events extends object> {
  say<K extends keyof Events>(name: K, news: Events[K]): void;
  /** The answer stops listening. */
  on<K extends keyof Events>(name: K, listener: (news: Events[K]) => void): () => void;
}

export const eventBus = <Events extends object>(failed: (name: string, error: unknown) => void): Bus<Events> => {
  const listeners = new Map<keyof Events, Set<(news: never) => void>>();
  return {
    say(name, news) {
      // A copy: one that starts listening during the news waits for the next.
      for (const listener of [...(listeners.get(name) ?? [])]) {
        try {
          (listener as (news: Events[typeof name]) => void)(news);
        } catch (e) {
          failed(String(name), e);
        }
      }
    },
    on(name, listener) {
      const own = listeners.get(name) ?? new Set();
      listeners.set(name, own);
      // A wrapper of its own, so the same function may listen twice.
      const entry = (news: Events[typeof name]): void => listener(news);
      own.add(entry);
      return () => void own.delete(entry);
    },
  };
};
