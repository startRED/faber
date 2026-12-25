// What Faber asks for a page of its browser, in the person's language, as plain functions a test runs with no Electron.
import catalog from '../../../ui/locales/browser-questions.json' with { type: 'json' };
import type { PanePlace } from '../../contract/pane.ts';
import type { Question, Said } from './card.ts';

export type Box = Exclude<PanePlace, 'parked'>;
type Key = keyof (typeof catalog)['en'];
export type Words = (key: Key, values?: Readonly<Record<string, string>>) => string;

/** The words in `language` ("pt-BR", "de_DE"): the same language whatever its region, else English. */
export function wordsIn(language: string): Words {
  const base = (name: string) => (name.split(/[-_]/)[0] ?? '').toLowerCase();
  const found = (Object.keys(catalog) as (keyof typeof catalog)[]).find((name) => base(name) === base(language)) ?? 'en';
  return (key, values = {}) => catalog[found][key].replace(/\{(\w+)\}/g, (hole, name: string) => values[name] ?? hole);
}

/** Whether `color` (`#rrggbb`) takes light words. */
export function isDark(color: string): boolean {
  const [red = 0, green = 0, blue = 0] = (color.match(/[\da-f]{2}/gi) ?? []).map((part) => parseInt(part, 16));
  return red * 0.299 + green * 0.587 + blue * 0.114 < 140;
}

/** How a question names who asks: the host as the network knows it, so a look-alike letter shows as what it is. */
export function siteName(address: string, words: Words): string {
  // Chromium names who asks for a certificate or a sign-in by its host and port alone.
  const whole = address.includes('://') ? address : `https://${address}`;
  const url = URL.canParse(whole) ? new URL(whole) : null;
  return url?.host || words('unknownSite');
}

/** Words of a page, cut where nobody reads any more. */
const cut = (text: string, most: number): string => (text.length > most ? `${text.slice(0, most)}…` : text);

/** Where a card goes: at the top of the page's box, in the middle; the bar that looks for words, at its right. */
export function cardBox(over: Box, height: number, bar: boolean): Box {
  const width = Math.max(1, Math.min(bar ? 340 : 420, over.width - 16));
  return {
    x: Math.round(bar ? over.x + over.width - width - 8 : over.x + (over.width - width) / 2),
    y: Math.round(over.y + 8),
    width: Math.round(width),
    height: Math.max(1, Math.round(Math.min(height, over.height - 16))),
  };
}

/** What `alert`, `confirm` and `prompt` show. `again` is true from a page's second message on: it can be silenced. */
export function messageQuestion(words: Words, asked: { kind: string; site: string; text: string; value: string; again: boolean }): Question {
  return {
    title: words('says', { site: asked.site }),
    text: cut(asked.text, 5000),
    ...(asked.kind === 'prompt' ? { fields: [{ label: '', value: asked.value }] } : {}),
    check: asked.again ? words('stop') : null,
    buttons: [...(asked.kind === 'alert' ? [] : [{ id: '', label: words('cancel') }]), { id: 'ok', label: words('ok'), main: true }],
  };
}

export interface Certificate { subjectName: string; issuerName: string; validExpiry: number }

/** The certificates of this Windows a site may be shown, one to pick. Not sending any is what Enter does. */
export function certificateQuestion(words: Words, language: string, site: string, list: readonly Certificate[]): Question {
  const day = (seconds: number) => new Date(seconds * 1000).toLocaleDateString(language);
  return {
    title: words('certificateTitle', { site }),
    text: words('certificateText'),
    choices: list.map(({ subjectName, issuerName, validExpiry }) => ({
      title: subjectName, detail: words('certificateFrom', { issuer: issuerName, date: day(validExpiry) }),
    })),
    buttons: [{ id: 'send', label: words('certificateSend') }, { id: '', label: words('certificateNone'), main: true }],
  };
}

/** A server's or a proxy's user name and password. `open` says that others could read what is typed. */
export function signInQuestion(words: Words, asked: { site: string; proxy: boolean; open: boolean }): Question {
  return {
    title: words(asked.proxy ? 'signinProxy' : 'signinTitle', { site: asked.site }),
    ...(asked.open ? { text: words('signinOpen') } : {}),
    fields: [{ label: words('signinUser') }, { label: words('signinPassword'), secret: true }],
    buttons: [{ id: '', label: words('cancel') }, { id: 'send', label: words('signinSend'), main: true }],
  };
}

const PLACES = { geolocation: 'locationTitle' } as const;
/** What a page may ask the person for. Notifications are not: Windows would show them under Faber's name, with a site's words. */
export const asksPerson = (permission: string): permission is keyof typeof PLACES => Object.hasOwn(PLACES, permission);

export const permissionQuestion = (words: Words, site: string, permission: keyof typeof PLACES): Question => ({
  title: words(PLACES[permission], { site }),
  buttons: [{ id: 'block', label: words('block'), main: true }, { id: 'allow', label: words('allow') }],
});

/** A site whose certificate this computer does not trust. Enter goes back. */
export const privateQuestion = (words: Words, site: string, error: string): Question => ({
  title: words('privateTitle', { site }),
  text: words('privateText', { error: error.replace(/^net::/, '') }),
  buttons: [{ id: 'pass', label: words('privateGo') }, { id: '', label: words('privateBack'), main: true }],
});

/** The certificate the person picked, or null: nothing goes to the site. */
export const pickedCertificate = <T extends Certificate>(said: Said | null, list: readonly T[]): T | null =>
  said?.id === 'send' ? (list[said.choice ?? -1] ?? null) : null;
