// The English words of the Catalog screen: names, one-line purposes and jobs. Read once, when an agent first asks.
const SHOWN = ['catalog.name.', 'tools.', 'catalog.job.', 'catalog.search.', 'catalog.kind.'];
let kept: Promise<ReadonlyMap<string, string>> | undefined;
export const english = (): Promise<ReadonlyMap<string, string>> =>
  (kept ??= import('../../../ui/locales/en.ts').then(({ en }) =>
    new Map(Object.entries(en).flatMap(([key, text]): [string, string][] => (typeof text === 'string' && SHOWN.some((start) => key.startsWith(start)) ? [[key, text]] : [])))));
