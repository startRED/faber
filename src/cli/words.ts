// The screen's own words, in the language Windows shows. One file is read, and English only for what it lacks: a command
// whose output a program reads needs none of them.
type Table = Readonly<Record<string, unknown>>;

const FILES: Readonly<Record<string, () => Promise<Table>>> = {
  de: async () => (await import('../../ui/locales/de.ts')).de,
  en: async () => (await import('../../ui/locales/en.ts')).en,
  es: async () => (await import('../../ui/locales/es.ts')).es,
  fr: async () => (await import('../../ui/locales/fr.ts')).fr,
  'pt-BR': async () => (await import('../../ui/locales/pt-BR.ts')).ptBR,
};
export const LANGUAGES: readonly string[] = Object.keys(FILES);

/** The text of a key. The key itself when no language has it, so a missing word is seen and never empty. */
export type Words = (key: string) => string;

/** `language` as the system names it ("pt-BR", "de-AT"): a region with no file of its own gets its language's, else English. */
export const wordsIn = async (language: string): Promise<Words> => {
  const base = language.split(/[-_]/)[0];
  const name = LANGUAGES.find((known) => known === language) ?? LANGUAGES.find((known) => known.split('-')[0] === base) ?? 'en';
  const tables = await Promise.all([...new Set([name, 'en'])].map((file) => FILES[file]!()));
  return (key) => {
    for (const table of tables) {
      const text = Object.hasOwn(table, key) ? table[key] : undefined;
      if (typeof text === 'string') return text;
    }
    return key;
  };
};

export const systemLanguage = async (env: Readonly<Record<string, string | undefined>>): Promise<string> => {
  try {
    const { userLanguage } = await import('../native/index.ts');
    const language = userLanguage();
    if (language) return language;
  } catch {
    // English says what is wrong as well.
  }
  const said = [env.LC_ALL, env.LC_MESSAGES, env.LANG].find((value) => value && value !== 'C' && value !== 'POSIX');
  return said?.split('.')[0]?.replaceAll('_', '-') ?? 'en';
};
