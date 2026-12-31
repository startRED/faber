import { createSignal } from 'solid-js';
import { failureOf } from './api.ts';
import { de } from './locales/de.ts';
import { en, type Key, type Messages } from './locales/en.ts';
import { es } from './locales/es.ts';
import { fr } from './locales/fr.ts';
import { ptBR } from './locales/pt-BR.ts';

// Each language is written by hand (see locales/en.ts). Names are shown in their own language.
export const LANGUAGES = [
  { code: 'en', name: 'English', messages: en as Messages },
  { code: 'pt-BR', name: 'Português (Brasil)', messages: ptBR },
  { code: 'es', name: 'Español', messages: es },
  { code: 'fr', name: 'Français', messages: fr },
  { code: 'de', name: 'Deutsch', messages: de },
] as const;

export type Lang = (typeof LANGUAGES)[number]['code'];

// The system language decides when the user has not chosen; anything Faber does not have falls back to English.
export function systemLanguage(preferred: readonly string[] = navigator.languages): Lang {
  for (const tag of preferred) {
    const base = tag.toLowerCase().split('-')[0];
    if (base === 'pt') return 'pt-BR';
    const found = LANGUAGES.find((l) => l.code === base);
    if (found) return found.code;
  }
  return 'en';
}

const [lang, setLang] = createSignal<Lang>(systemLanguage());
export { lang };

export function useLanguage(choice: string | undefined): void {
  const chosen = LANGUAGES.find((l) => l.code === choice)?.code ?? systemLanguage();
  setLang(chosen);
  document.documentElement.lang = chosen;
}

const fill = (text: string, vars: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (all, k: string) => (k in vars ? String(vars[k]) : all));

/** The text for `key` in the current language; `n` picks the plural form where a text has one. */
export function t(key: Key, vars: Record<string, string | number> = {}): string {
  const messages = LANGUAGES.find((l) => l.code === lang())?.messages ?? en;
  const entry = messages[key];
  if (typeof entry === 'string') return fill(entry, vars);
  return fill(one(Number(vars.n ?? 0)) ? entry.one : entry.other, vars);
}

/** What the person called the skills they wrote, by id, as the Catalog last read them. */
const [ownNames, setOwnNames] = createSignal<Readonly<Record<string, string>>>({});
export const nameOwnSkills = (names: Readonly<Record<string, string>>): void => { setOwnNames(names); };

/** Catalog rows, inventory and session reports share the same hand-written names. */
export function catalogName(id: string): string {
  const key = `catalog.name.${id}`;
  if (key in en) return t(key as Key);
  // The person's own: before the Catalog was read, its id says it well enough (`my-shop-voice`).
  if (id.startsWith('my-')) return ownNames()[id] ?? id.slice(3).replaceAll('-', ' ').replace(/^./, (c) => c.toUpperCase());
  // A plugin's skill or server is named by its own id: the plugin's name, then the part.
  const [plugin, part] = id.split('--');
  return part ? `${catalogName(plugin)} · ${part.replaceAll('-', ' ')}` : id.replaceAll('-', ' ');
}

/** Whose a skill is, by the name its AI opened it with (`skill_use.ts`): the Catalog's, Faber's own, or the person's. */
export const skillKind = (id: string): 'catalog' | 'faber' | 'own' => (id.startsWith('faber-guide:') ? 'faber' : id.startsWith('faber:') ? 'catalog' : 'own');
/** What a person calls a skill the AI opened. */
export function skillName(id: string): string {
  const bare = id.split(':').at(-1)!;
  if (skillKind(id) === 'faber') return `catalog.guide.${bare}` in en ? t(`catalog.guide.${bare}` as Key) : bare.replaceAll('-', ' ');
  // Some CLIs call a Catalog skill by the name in its file (`launch`), which its id only ends with (`marketing-launch`).
  const known = `catalog.name.${bare}` in en ? bare : Object.keys(en).find((key) => key.startsWith('catalog.name.') && key.endsWith(`-${bare}`))?.slice('catalog.name.'.length);
  return catalogName(skillKind(id) === 'catalog' ? (known ?? bare) : bare).replace(/^./, (c) => c.toUpperCase());
}

export function catalogLicenseNotices(license: string, weightsLicense = ''): Key[] {
  const licences = `${license} ${weightsLicense}`;
  return [/-NC(?:-|\b)/i.test(licences) ? 'catalog.license.nonCommercial' : undefined,
    /CC-BY(?:-|\b)/i.test(licences) ? 'catalog.license.attribution' : undefined].filter((key): key is Key => !!key);
}

/** Whether `n` takes the singular form. Zero counts as plural everywhere ("0 steps"), though Portuguese and French grammar put it
 * with the singular. */
const one = (n: number) => n !== 0 && new Intl.PluralRules(lang()).select(n) === 'one';

/** A number written the person's way ("0.12", "0,12"). */
export const amount = (value: number, digits: number) => new Intl.NumberFormat(lang(), { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);

/** A share from 0 to 1 as a whole percentage, written the person's way ("72%", "72 %"). */
export const percent = (share: number, maximumFractionDigits = 0) => new Intl.NumberFormat(lang(), { style: 'percent', maximumFractionDigits }).format(share);

/** A large count in few characters ("22k", "22 mil"), in the person's language. */
export const compact = (n: number) => new Intl.NumberFormat(lang(), { notation: 'compact', maximumFractionDigits: 1 }).format(n);

/** US dollars, the currency of API prices, with the sign where the language puts it. */
export const money = (usd: number, digits = 2) => t('money.usd', { amount: amount(usd, digits) });

const unit = (value: number, name: string, digits = 0) =>
  new Intl.NumberFormat(lang(), { style: 'unit', unit: name, unitDisplay: 'short', maximumFractionDigits: digits }).format(value);

/** A file size in the person's language ("1.5 MB", "1,5 GB"). */
export const bytes = (n: number) =>
  n < 1024 ? new Intl.NumberFormat(lang(), { style: 'unit', unit: 'byte', unitDisplay: 'long' }).format(n) : n < 1024 ** 2 ? unit(n / 1024, 'kilobyte', 1) : n < 1024 ** 3 ? unit(n / 1024 ** 2, 'megabyte', 1) : unit(n / 1024 ** 3, 'gigabyte', 1);

/** A short span of time in the person's language ("45 sec", "3 min 20 sec"). */
export const duration = (seconds: number) =>
  seconds < 60 ? unit(seconds, 'second') : `${unit(Math.floor(seconds / 60), 'minute')} ${unit(seconds % 60, 'second')}`;

/** A text with its placeholders still in it, as `{one, other}`. The tray is outside the page, so the shell fills them. */
export function templates(key: Key, code: Lang = lang()): { one: string; other: string } {
  const entry = (LANGUAGES.find((l) => l.code === code)?.messages ?? en)[key];
  return typeof entry === 'string' ? { one: entry, other: entry } : entry;
}

/** Texts that arrive from the engine as keys (errors, routing reasons); anything else is shown as it came. */
export function fromEngine(text: string | undefined, vars: Record<string, string | number> = {}): string {
  if (!text) return '';
  // Auto's reason, "reason.route.<kind>.<level>": the kind of task and how hard it is.
  const route = /^reason\.route\.(\w+)\.(\w+)$/.exec(text);
  if (route) return t('reason.route', { kind: t(`kind.${route[1]}` as Key), level: t(`level.${route[2]}` as Key) });
  if (text in en) return t(text as Key, vars);
  // A key with no sentence yet never shows raw: a budget wait says so, an unknown stop says it stopped, and an unknown
  // error says only that something went wrong, with where to report it (it may not have stopped anything).
  if (/^reason\.budget\.[\w.]+$/.test(text)) return t('reason.budget.other');
  if (/^error\.[\w.]+$/.test(text)) return t('error.other', { report: t('report.action') });
  if (/^reason\.[\w.]+$/.test(text)) return t('reason.other');
  return text;
}

/** The sentence for a refusal: the shell's key, with the field or the colour pairs it is about as `{detail}`. */
export function failureText(err: unknown): string {
  const { key, detail } = failureOf(err);
  return fromEngine(key, detail === undefined ? {} : { detail });
}
