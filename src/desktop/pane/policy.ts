// What a view of Faber's browser may load, ask and be asked, as plain functions a test runs with no Electron. The rules of
// the pane itself are the engine's (src/host/pane/); these hold a view to them whoever starts a request.
import { checkBlockedUrl, localAppUrl } from '../../core/browser.ts';
import { place } from '../../host/pane/page_errors.ts';
import { allowedUrl } from '../../host/pane/rules.ts';

/** Whether a view's main frame may go to `address`: a web page, on no blocked host. */
export const mayNavigate = (address: string, blockedHosts: readonly string[]): boolean =>
  allowedUrl(address) && checkBlockedUrl(address, blockedHosts) === null;

/** Whether a page may ask for `address`: the web and its own data, never one of Faber's own origins. */
export function mayRequest(address: string): boolean {
  if (/^(?:data|blob):/i.test(address)) return true;
  return allowedUrl(address.replace(/^ws(s?):/i, 'http$1:'));
}

/** What the capture view may ask for: pages of this PC on no blocked host. */
export const mayCapture = (address: string, blockedHosts: readonly string[]): boolean =>
  /^(?:data|blob):/i.test(address) || (localAppUrl(address) !== null && checkBlockedUrl(address, blockedHosts) === null);

/** The DevTools commands the engine sends a view. Any other is refused: one that navigates past the guards
 * (`Page.navigate`), opens a target or reaches the browser itself never runs. */
const CALLS: ReadonlySet<string> = new Set([
  'Emulation.clearDeviceMetricsOverride', 'Emulation.setDeviceMetricsOverride', 'Emulation.setFocusEmulationEnabled',
  'Emulation.setTouchEmulationEnabled', 'Input.dispatchMouseEvent', 'Log.enable', 'Network.enable', 'Network.setCookie',
  'Network.setCookies', 'Page.addScriptToEvaluateOnNewDocument', 'Page.captureScreenshot', 'Page.createIsolatedWorld',
  'Page.getFrameTree', 'Page.getNavigationHistory', 'Page.navigateToHistoryEntry', 'Page.reload',
  'Page.removeScriptToEvaluateOnNewDocument', 'Page.resetNavigationHistory', 'Runtime.enable', 'Runtime.evaluate',
]);

/** Sign-ins brought from another browser never enter the profile that runs extensions. */
export const mayCall = (method: string, developer: boolean): boolean => CALLS.has(method) && !(developer && method.startsWith('Network.setCookie'));

/** What the agent hears of a window or a download the page did not get. */
export const refusedLine = (what: 'a new window' | 'a download', url: string): string => `${what} was not opened: ${place(url, null) ?? '?'}`;

/** A key as Electron reports it before a page hears it. */
export type PressedKey = { type: string; key: string; code: string; control: boolean; shift: boolean; alt: boolean; meta: boolean };

/** The browser's keys Faber answers while the page has the focus (`SITE_KEYS` in ui/keys.ts), by the name the screen knows
 * them by. Every other key is the page's. */
export function siteKey({ type, key, code, control, shift, alt, meta }: PressedKey): string | null {
  if (type !== 'keyDown' || meta) return null;
  // An alphabet without a to z has other letters on the same keys, and Hebrew a quote on W.
  const plain = /^Key[A-Z]$/.test(code) && (/^[^\x00-\x7f]$/.test(key) || (key === "'" && code === 'KeyW')) ? code.slice(3) : key;
  const held = `${control ? 'c' : ''}${shift ? 's' : ''}${alt ? 'a' : ''}`;
  const digit = /^Digit([1-9])$/.exec(code)?.[1];
  if (held === 'c' && digit) return `tab${digit}`;
  const keys: Readonly<Record<string, string>> = {
    't c': 'new', 't cs': 'reopen', 'w c': 'close', 'tab c': 'next', 'tab cs': 'previous', 'l c': 'address', 'r c': 'reload', 'f5 ': 'reload',
    'arrowleft a': 'back', 'arrowright a': 'forward',
  };
  return keys[`${plain.toLowerCase()} ${held}`] ?? null;
}

/** A box for a view: whole pixels, never empty. */
export function whole({ x, y, width, height }: { x: number; y: number; width: number; height: number }): { x: number; y: number; width: number; height: number } {
  if (![x, y, width, height].every(Number.isFinite)) throw new Error('the box is not valid');
  return { x: Math.round(x), y: Math.round(y), width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) };
}

/** The browser a page is told it meets: the one it would have met anywhere, not the shell it runs in. */
export const plainAgent = (agent: string): string => agent.replace(/\s(?:Electron|Faber)\/\S+/gi, '');
