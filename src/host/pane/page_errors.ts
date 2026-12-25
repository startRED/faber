// What went wrong on the page in Faber's browser (board F19): uncaught exceptions, console errors, the browser's own error
// log and failed requests, read from the DevTools events of a view. Each becomes a short message and where it came from,
// every address cut to its host and path (a query often carries a token), and is masked before it leaves here: these words
// reach the person's screen, the agent's next answer and, when the person asks, the model.
import { mask } from '../../core/browser/mask.ts';
import { charCount, lines, takeChars, trim, words as wordsOf } from '../../lib/text.ts';
import type { PageError } from '../../shared/host.ts';
import { field, listAt, numberAt, textAt } from './fields.ts';

export type { PageError } from '../../shared/host.ts';

/** The domains that send the events `PageErrors.heard` reads: the browser keeps no answer's body for reading back. */
export const ERROR_DOMAINS: readonly [method: string, params: object][] = [
  ['Runtime.enable', {}],
  ['Log.enable', {}],
  ['Network.enable', { maxTotalBufferSize: 1, maxResourceBufferSize: 1, maxPostDataSize: 0 }],
];
/** The errors a pane keeps for the screen; the oldest goes first. */
export const MAX_ERRORS = 50;
/** Requests remembered by method and address until they answer, so a failure can name them. */
const MAX_ASKED = 100;
const MAX_TEXT = 240;
const MAX_PLACE = 120;

/** The line the agent hears with its next answer. */
export function errorLine({ text, at, network }: PageError): string {
  if (network) return `request failed: ${text} ${at}`;
  return at === '' ? `page error: ${text}` : `page error: ${text} (at ${at})`;
}

/** A pane's errors, the last `MAX_ERRORS`, and the requests still waiting for their answer. */
export class PageErrors {
  private errors: PageError[] = [];
  private readonly asked = new Map<string, string>();

  /** Reads one DevTools event: an error is kept and answered, unless it repeats the last one. */
  heard(method: string, params: unknown): PageError | null {
    const error = this.read(method, params);
    const last = this.errors.at(-1);
    if (!error || (last && last.text === error.text && last.at === error.at && last.network === error.network)) return null;
    this.errors = [...this.errors, error].slice(-MAX_ERRORS);
    return error;
  }

  private read(method: string, params: unknown): PageError | null {
    switch (method) {
      case 'Network.requestWillBeSent': {
        const id = textAt(params, 'requestId');
        const at = place(textAt(params, 'request', 'url') ?? '', textAt(params, 'documentURL'));
        if (id === null || at === null) return null;
        const verb = /^[A-Z]{0,8}$/.exec(textAt(params, 'request', 'method') ?? '?')?.[0] ?? '?';
        const [oldest] = this.asked.keys();
        if (this.asked.size >= MAX_ASKED && oldest !== undefined) this.asked.delete(oldest);
        this.asked.set(id, verb === 'GET' ? at : `${verb} ${at}`);
        return null;
      }
      case 'Network.responseReceived': {
        const asked = this.answered(textAt(params, 'requestId'));
        const status = numberAt(params, 'response', 'status') ?? 0;
        const text = asked ?? place(textAt(params, 'response', 'url') ?? '', null);
        return status >= 400 && text !== null ? { text, at: String(status), network: true } : null;
      }
      case 'Network.loadingFailed': {
        const text = this.answered(textAt(params, 'requestId'));
        const why = textAt(params, 'errorText') ?? '';
        if (text === null || field(params, 'canceled') === true || why === 'net::ERR_BLOCKED_BY_CLIENT') return null;
        return { text, at: words(why.replace(/^(?:net::)+/, ''), 60), network: true };
      }
      case 'Runtime.exceptionThrown': {
        const details = field(params, 'exceptionDetails');
        const text = textAt(details, 'exception', 'description') ?? textAt(details, 'text') ?? '';
        return pageError(lines(text)[0] ?? '', details, field(details, 'stackTrace'));
      }
      case 'Runtime.consoleAPICalled':
        if (field(params, 'type') !== 'error') return null;
        return pageError(listAt(params, 'args').map(argument).join(' '), null, field(params, 'stackTrace'));
      case 'Log.entryAdded': {
        // The network's own errors come from its events above, with the request's method and status.
        const entry = field(params, 'entry');
        if (field(entry, 'level') !== 'error' || field(entry, 'source') === 'network') return null;
        return pageError(textAt(entry, 'text') ?? '', entry, field(entry, 'stackTrace'));
      }
      default:
        return null;
    }
  }

  /** The errors kept, oldest first. */
  list(): PageError[] {
    return this.errors;
  }

  /** Forgets everything: a new page starts. */
  clear(): void {
    this.errors = [];
    this.asked.clear();
  }

  /** The request `id` answered: its method and address, no longer remembered. */
  private answered(id: string | null): string | null {
    const at = id === null ? null : (this.asked.get(id) ?? null);
    if (id !== null) this.asked.delete(id);
    return at;
  }
}

/** One value of a console call, as words. */
function argument(arg: unknown): string {
  const value = field(arg, 'value');
  if (typeof value === 'string') return value;
  if (value === undefined || value === null) return textAt(arg, 'description') ?? textAt(arg, 'unserializableValue') ?? '';
  return JSON.stringify(value) ?? '';
}

/**
 * What of one DevTools event is worth sending to the engine: only an event that can hold an error or name a request, cut to
 * the fields `PageErrors.heard` reads, so a busy page's headers and logs never cross between processes. Null for the rest.
 */
export function worth(method: string, params: unknown): object | null {
  const pick = (from: unknown, ...keys: string[]) => Object.fromEntries(keys.filter((key) => field(from, key) !== undefined).map((key) => [key, field(from, key)]));
  switch (method) {
    case 'Network.requestWillBeSent':
      return { ...pick(params, 'requestId', 'documentURL'), request: pick(field(params, 'request'), 'method', 'url') };
    case 'Network.responseReceived':
      return { ...pick(params, 'requestId'), response: pick(field(params, 'response'), 'status', 'url') };
    case 'Network.loadingFailed':
      return pick(params, 'requestId', 'errorText', 'canceled');
    case 'Runtime.exceptionThrown':
      return pick(params, 'exceptionDetails');
    case 'Runtime.consoleAPICalled':
      return field(params, 'type') === 'error' ? pick(params, 'type', 'args', 'stackTrace') : null;
    case 'Log.entryAdded':
      return field(params, 'entry', 'level') === 'error' ? pick(params, 'entry') : null;
    default:
      return null;
  }
}

/** An error of the page's own code: its first words, and the script's path and line, from the event itself or else from the
 * top of its stack (DevTools counts lines from 0). */
function pageError(said: string, located: unknown, stack: unknown): PageError | null {
  const text = words(scrub(said), MAX_TEXT);
  if (text === '') return null;
  const own = textAt(located, 'url') || null;
  const from = own === null ? field(stack, 'callFrames', 0) : located;
  const script = path(own ?? textAt(from, 'url') ?? '');
  const line = numberAt(from, 'lineNumber');
  return { text, at: words(script === null ? '' : line === null || line < 0 ? script : `${script}:${line + 1}`, MAX_PLACE), network: false };
}

/** The schemes whose addresses keep their host and path; any other address in the page's words becomes `?`. */
const web = (url: string): URL | null => {
  const parsed = URL.canParse(url) ? new URL(url) : null;
  return parsed && ['http:', 'https:', 'ws:', 'wss:'].includes(parsed.protocol) ? parsed : null;
};

/** A web address as host and path (only the path on `document`'s host), parts that look like an id or a token left out. */
export function place(url: string, document: string | null): string | null {
  const parsed = web(url);
  const at = path(url);
  if (!parsed || at === null) return null;
  const same = document !== null && URL.canParse(document) && new URL(document).host === parsed.host;
  return words(same ? at : `${parsed.host}${at}`, MAX_PLACE);
}

/** A web address's path alone, with no query or fragment, parts that look like an id or a token left out. */
function path(url: string): string | null {
  const token = (part: string) => /^[A-Za-z0-9_-]{16,}$|[0-9]{5}|;/.test(part);
  return web(url)?.pathname.split('/').map((part) => (token(part) ? '…' : part)).join('/') ?? null;
}

/** Where an address starts in the page's words. */
const ADDRESS = /https?:\/\/|wss?:\/\/|ftp:\/\/|file:\/\/|data:|blob:|javascript:/i;

/** The page's words with every address in them cut to its `place`. */
function scrub(text: string): string {
  return wordsOf(text).map((word) => {
    const start = word.search(ADDRESS);
    if (start < 0) return word;
    const rest = word.slice(start);
    const end = rest.search(/["'<>)]/);
    const address = end < 0 ? rest : rest.slice(0, end);
    return word.slice(0, start) + (place(address, null) ?? '?') + rest.slice(address.length);
  }).join(' ');
}

/** Masked whole, then cut to `max` characters, on one line. */
function words(text: string, max: number): string {
  const masked = mask(trim(text.replace(/\p{Cc}/gu, ' ')));
  return charCount(masked) > max ? takeChars(masked, max) : masked;
}
