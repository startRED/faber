// The document of a view the AI draws with `show_view` (docs/design/visual-answers.md): the fragment over Faber's theme
// tokens and a few element defaults, plus the two things it may tell the screen (its height and words for the message
// box). It then goes through `visualDocument` like any reply page, offline.

import { createSignal } from 'solid-js';

const TOKENS = [
  'bg', 's1', 's2', 's3', 'line', 'line-2', 'line-3', 'ink', 'ink-2', 'ink-3', 'accent', 'accent-ink', 'amber', 'danger',
  'diff-add', 'claude-ink', 'codex-ink', 'font-ui', 'font-mono', 'fs-xs', 'fs-sm', 'fs-ui', 'fs-lead', 'r-xs', 'r-sm', 'r-md',
];
const NAMES = '--good:var(--diff-add);--bad:var(--danger);--warn:var(--amber);--series-1:var(--codex-ink);--series-2:var(--claude-ink);--series-3:var(--diff-add);--series-4:var(--amber);--series-5:var(--ink-3)';

/** Cards of an app waiting for the person, anywhere on screen: while one is up no frame changes height or offers words,
 * so nothing moves under the pointer. */
export const [cards, setCards] = createSignal(0);

/** The theme as the page's own tokens stand now; a theme change sends it again. */
export function themeCss(root: HTMLElement = document.documentElement): string {
  const style = getComputedStyle(root);
  const tokens = TOKENS.map((name) => `--${name}:${style.getPropertyValue(`--${name}`).trim()}`).join(';');
  return `:root{color-scheme:${root.style.colorScheme === 'light' ? 'light' : 'dark'};${tokens};${NAMES}}`;
}

const BASE = `
html,body{margin:0;padding:0;background:transparent}
body{display:flow-root;color:var(--ink);font:var(--fs-ui)/1.5 var(--font-ui);overflow-wrap:break-word}
*{box-sizing:border-box}
h1,h2,h3,h4{margin:0 0 8px;font-size:var(--fs-lead);font-weight:600;line-height:1.3}
h3,h4{font-size:var(--fs-ui)}
p,ul,ol{margin:0 0 8px}
p:last-child,ul:last-child,ol:last-child{margin-bottom:0}
svg{max-width:100%;height:auto;fill:currentColor}
table{border-collapse:collapse;width:100%;font-size:var(--fs-sm)}
th,td{text-align:left;padding:8px;border-bottom:1px solid var(--line);vertical-align:top}
th{color:var(--ink-3);font-weight:600}
button,input,select,textarea{font:inherit;color:var(--ink);accent-color:var(--accent)}
button,select,textarea,input:not([type=range],[type=checkbox],[type=radio]){min-height:32px;padding:4px 12px;background:var(--s2);border:1px solid var(--line-2);border-radius:var(--r-sm)}
button:hover{background:var(--s3)}
button.primary{background:var(--accent);color:var(--accent-ink);border-color:transparent}
input[type=range]{width:100%;margin:4px 0}
::-webkit-scrollbar{width:10px;height:10px}
::-webkit-scrollbar-thumb{background:var(--line-3);border:3px solid transparent;border-radius:5px;background-clip:padding-box}
:focus-visible{outline:2px solid var(--ink-2);outline-offset:2px}
`;

// Runs inside the isolated frame, first.
const HELPER = `(() => {
  const send = (message) => parent.postMessage(message, '*');
  window.sendPrompt = (text) => send({ type: 'faber-view-prompt', text: String(text).slice(0, 2000) });
  // What the person would see wrong, in few words: the screen says so under the view and tells the AI that drew it.
  const wrong = new Set();
  let telling = 0;
  const trouble = (text) => {
    if (wrong.size >= 5 || wrong.has(text)) return;
    wrong.add(text);
    telling ||= setTimeout(() => { telling = 0; send({ type: 'faber-view-trouble', trouble: [...wrong] }); }, 200);
  };
  const missing = (el) => trouble(el.localName + ' did not load: ' + String(el.getAttribute('src') || el.getAttribute('href') || '').slice(0, 120));
  addEventListener('error', (event) => {
    const from = event.target;
    if (from instanceof Element) missing(from);
    else trouble('script error: ' + String(event.message).slice(0, 200));
  }, true);
  addEventListener('unhandledrejection', (event) => trouble('script error: ' + String(event.reason).slice(0, 200)));
  addEventListener('load', () => setTimeout(() => {
    const page = document.body;
    // What failed while the page was still being read did so before anything here listened.
    for (const image of document.images) if (image.getAttribute('src') && image.complete && !image.naturalWidth) missing(image);
    for (const link of document.querySelectorAll('link[rel~="stylesheet"][href]')) if (!link.sheet) missing(link);
    const painted = (el) => {
      const style = getComputedStyle(el), box = el.getBoundingClientRect();
      return box.width * box.height > 0 && (style.backgroundImage !== 'none' || !/^rgba\\(.*, 0\\)$|\\/ 0\\)$/.test(style.backgroundColor) || parseFloat(style.borderTopWidth) > 0);
    };
    if (!page.innerText.trim() && !page.querySelector('svg *, canvas, img, video, input, button, select, textarea')
      && ![...page.querySelectorAll('*')].slice(0, 300).some(painted)) trouble('nothing visible was drawn');
    // How it came out, once: what is right says so too.
    clearTimeout(telling); telling = 0;
    send({ type: 'faber-view-trouble', trouble: [...wrong], ready: true });
  }, 500));
  let last = -1, room = 0, resting = 0, again = false;
  // At most 20 a second with the last one always sent: an animated change of height is not a flood.
  const measure = () => {
    if (resting) { again = true; return; }
    resting = setTimeout(() => { resting = 0; if (again) { again = false; measure(); } }, 50);
    const page = document.documentElement, body = getComputedStyle(document.body);
    // A sideways scroll bar takes its height from the page.
    const height = Math.ceil(Math.max(document.body.getBoundingClientRect().height, document.body.scrollHeight) + parseFloat(body.marginTop) + parseFloat(body.marginBottom)) + (innerHeight - page.clientHeight);
    // A drawing sized by the window (100vh) grows by as much as its frame just did, for ever.
    if (innerHeight > room && last > 0 && height - last === innerHeight - room) return;
    if (height !== last) { room = innerHeight; last = height; send({ type: 'faber-view-height', height }); }
  };
  new ResizeObserver(measure).observe(document.body);
  measure();
  addEventListener('message', (event) => {
    const data = event.data;
    if (event.source === parent && data && data.type === 'faber-view-theme' && typeof data.css === 'string') {
      document.getElementById('faber-theme').textContent = data.css;
    }
  });
})();`;

/** `inline` frames grow to their content and scroll only sideways, when a drawing is wider than the reply; the side pane scrolls. */
export function viewSource(html: string, theme: string, fonts: string, inline: boolean): string {
  const scroll = inline ? 'html{overflow:auto hidden}' : 'html{background:var(--bg)}body{padding:16px}';
  return `<!doctype html><html><head><style id="faber-theme">${theme}</style><style>${fonts}${BASE}${scroll}</style><script>${HELPER}</script></head><body>${html}</body></html>`;
}

const faces = new Map<string, Promise<string>>();

async function face(rule: CSSFontFaceRule, base: string): Promise<string> {
  const source = /url\(["']?([^"')]+\.woff2)["']?\)/.exec(rule.style.getPropertyValue('src'))?.[1];
  if (!source) return '';
  const bytes = new Uint8Array(await (await fetch(new URL(source, base))).arrayBuffer());
  let binary = '';
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  const weight = rule.style.getPropertyValue('font-weight') || '400';
  const family = rule.style.getPropertyValue('font-family');
  return `@font-face{font-family:${family};font-weight:${weight};src:url(data:font/woff2;base64,${btoa(binary)}) format("woff2")}`;
}

/** The theme's own text face, carried into the frame: an isolated page cannot load the screen's files. Latin only, read
 * once per family; without it the frame falls back to the system's face. */
export function themeFonts(root: HTMLElement = document.documentElement): Promise<string> {
  const family = getComputedStyle(root).getPropertyValue('--font-ui').split(',')[0]!.trim().replace(/["']/g, '');
  let found = faces.get(family);
  if (!found) {
    const wanted: Promise<string>[] = [];
    for (const sheet of Array.from(document.styleSheets)) {
      let rules: CSSRuleList;
      try { rules = sheet.cssRules; } catch { continue; }
      for (const rule of Array.from(rules)) {
        if (!(rule instanceof CSSFontFaceRule)) continue;
        const style = rule.style;
        if (style.getPropertyValue('font-family').replace(/["']/g, '') !== family || (style.getPropertyValue('font-style') || 'normal') !== 'normal') continue;
        const range = style.getPropertyValue('unicode-range');
        if (range && !/U\+0{1,4}-/i.test(range)) continue;
        wanted.push(face(rule, sheet.href ?? location.href).catch(() => ''));
      }
    }
    found = Promise.all(wanted).then((all) => all.join(''));
    faces.set(family, found);
  }
  return found;
}

const themed = new Set<(css: string) => void>();
let watching: MutationObserver | undefined;

/** Calls `change` with the new theme whenever the page's tokens change; one observer for every view. */
export function onTheme(change: (css: string) => void): () => void {
  themed.add(change);
  if (!watching) {
    watching = new MutationObserver(() => { const css = themeCss(); for (const each of themed) each(css); });
    watching.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'data-base'] });
  }
  return () => {
    themed.delete(change);
    if (!themed.size) { watching?.disconnect(); watching = undefined; }
  };
}

/** Opens `url` in a frame just made (a `ref`), once it is on the page and has its size: a page opened together with its frame
 * can start before the screen lays it out, and a chart that measures itself then comes out empty. The frame has no `src`
 * until then, so its first, empty load is told apart. */
export function openFrame(frame: HTMLIFrameElement, url: string): void {
  queueMicrotask(() => {
    if (!frame.isConnected) return;
    void frame.offsetWidth;
    frame.src = url;
  });
}

/** Frames kept alive at once: the visible ones first, then the ones near the viewport while there are few (each costs about
 * 10 MB). The others keep their height. */
export const LIVE_FRAMES = 6;
const NEAR_FRAMES = 3;
type Slot = { near: boolean; seen: number; at: number; claimed: number; live: boolean; set: (live: boolean) => void };
const slots = new Map<Element, Slot>();
let order = 0;

function share(): void {
  // The most on screen first: a sliver at the edge never holds a frame a whole view needs. A live one keeps a small lead.
  const weight = (slot: Slot) => slot.seen && slot.seen + (slot.live ? 40 : 0);
  // A view the person asked to draw holds its frame while any of it is on screen.
  const wanted = [...slots.values()].filter((slot) => slot.near || slot.seen || slot.claimed)
    .sort((a, b) => b.claimed - a.claimed || weight(b) - weight(a) || Number(b.live) - Number(a.live) || b.at - a.at)
    .slice(0, LIVE_FRAMES).filter((slot, n) => slot.seen || slot.claimed || n < NEAR_FRAMES);
  // Leaving first, so the count never passes the cap between two updates.
  for (const slot of slots.values()) if (slot.live && !wanted.includes(slot)) { slot.live = false; slot.set(false); }
  for (const slot of wanted) if (!slot.live) { slot.live = true; slot.set(true); }
}

/** The nearest ancestor that scrolls: a margin only reaches past the edges of the root it is measured from. */
function scroller(element: Element): Element | null {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(parent).overflowY)) return parent;
  }
  return null;
}

/** Tells `set` whether this place may hold a live frame now; `claim` is the person asking for this one. */
export function liveSlot(element: Element, set: (live: boolean) => void, measured?: () => void): { claim: () => void; dispose: () => void } {
  const slot: Slot = { near: false, seen: 0, at: 0, claimed: 0, live: false, set };
  slots.set(element, slot);
  const root = scroller(element);
  const watch = (margin: string, threshold: number[], note: (entry: IntersectionObserverEntry) => void) => {
    const observer = new IntersectionObserver((entries) => {
      const last = entries.at(-1)!;
      note(last);
      if (last.isIntersecting) slot.at = ++order;
      share();
      measured?.();
    }, { root, rootMargin: margin, threshold });
    observer.observe(element);
    return observer;
  };
  const observers = [
    watch('600px 0px', [0], (entry) => { slot.near = entry.isIntersecting; }),
    // Every tenth, so the amount on screen follows the scroll closely.
    watch('0px', Array.from({ length: 11 }, (_, n) => n / 10), (entry) => {
      slot.seen = entry.isIntersecting ? entry.intersectionRect.height : 0;
      if (!entry.isIntersecting) slot.claimed = 0;
    }),
  ];
  return {
    claim: () => { slot.claimed = ++order; share(); },
    dispose: () => {
      for (const observer of observers) observer.disconnect();
      slots.delete(element);
      share();
    },
  };
}
