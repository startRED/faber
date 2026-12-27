// A page or a drawing with its local styles, scripts, pictures and fonts carried inside: an isolated frame cannot read the
// folder, so `site/index.html` used to show without its own look. The engine reads each one (`page_parts`) and refuses what
// is outside the folder or protected.
// shortcut: a module that imports another local file still misses it, until pages need a bundler.
import { api } from './api.ts';

const LOCAL = /^(?!\s*(?:[a-z][a-z0-9+.-]*:|\/\/|#|$))/i;
const URLS = /url\(\s*(["']?)([^"')]+)\1\s*\)/gi;
const IMPORTS = /@import\s+(?:url\(\s*)?(["']?)([^"')\s;]+)\1\s*\)?([^;]*);?/gi;
/** Worth reading the page as a document at all. */
const NAMES = /\b(?:src|href|poster|srcset)\s*=|url\(|@import/i;

const decoded = (data: string) => new TextDecoder().decode(Uint8Array.from(atob(data.slice(data.indexOf(',') + 1)), (c) => c.charCodeAt(0)));
const named = (css: string) => [...css.matchAll(URLS), ...css.matchAll(IMPORTS)].map((m) => m[2]!.trim()).filter((name) => LOCAL.test(name));
/** `name` written in the file `from`, as the page itself would write it. */
const seenFrom = (from: string, name: string) => name.startsWith('/') ? name : from.replace(/[?#].*$/, '').replace(/[^/]*$/, '') + name;

/** The files a page names. A slow disk or an engine at work never holds the page back for long: it shows without them. */
const PARTS_IN = 5000;
const partsOf = (conversationId: string, page: string | null, names: string[]): Promise<Record<string, string>> => new Promise((done) => {
  const late = setTimeout(done, PARTS_IN, {});
  void api.pageParts(conversationId, page, names).catch(() => ({})).then((parts) => { clearTimeout(late); done(parts); });
});

export async function wholePage(conversationId: string, page: string | null, html: string): Promise<string> {
  if (!NAMES.test(html)) return html;
  // Never attached: nothing in it runs or loads.
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const links = [...doc.querySelectorAll('link[href]')].filter((el) => /\bstylesheet\b/i.test(el.getAttribute('rel') ?? '') && LOCAL.test(el.getAttribute('href')!));
  const sources = (['src', 'poster', 'href', 'xlink:href'] as const).flatMap((attr) => [...doc.querySelectorAll(attr.includes('href') ? 'image, use' : `[${attr}]`)]
    .filter((el) => el.localName !== 'iframe' && el.hasAttribute(attr) && LOCAL.test(el.getAttribute(attr)!)).map((el) => ({ el, attr })));
  const styles = [...doc.querySelectorAll('style')];
  const styled = [...doc.querySelectorAll('[style*="url("]')];
  const wanted = new Set([...links.map((el) => el.getAttribute('href')!), ...sources.map(({ el, attr }) => el.getAttribute(attr)!),
    ...styles.flatMap((el) => named(el.textContent)), ...styled.flatMap((el) => named(el.getAttribute('style')!))]);
  if (!wanted.size) return html;
  const parts = await partsOf(conversationId, page, [...wanted]);
  if (!Object.keys(parts).length) return html;
  // What a stylesheet names is beside the stylesheet, and one may bring another.
  const sheets = new Map<string, string>();
  const asked = new Set(wanted);
  for (let fresh = Object.entries(parts), depth = 0; fresh.length && depth < 4; depth++) {
    const inner = new Set<string>();
    for (const [from, data] of fresh) {
      if (!data.startsWith('data:text/css')) continue;
      sheets.set(from, decoded(data));
      for (const name of named(sheets.get(from)!)) if (!asked.has(seenFrom(from, name))) inner.add(seenFrom(from, name));
    }
    for (const name of inner) asked.add(name);
    const more: Record<string, string> = inner.size ? await partsOf(conversationId, page, [...inner]) : {};
    Object.assign(parts, more);
    fresh = Object.entries(more);
  }
  // An imported sheet is written where it was named: the frame's policy loads no stylesheet by address.
  const filled = (css: string, from = '', inside: string[] = []): string => css
    .replace(IMPORTS, (whole, _quote, name: string, media: string) => {
      const at = seenFrom(from, name);
      const sheet = LOCAL.test(name) && !inside.includes(at) ? sheets.get(at) : undefined;
      if (sheet === undefined) return whole;
      const text = filled(sheet, at, [...inside, at]);
      return media.trim() ? `@media ${media.trim()}{${text}}` : text;
    })
    .replace(URLS, (whole, _quote, name: string) => { const data = LOCAL.test(name) && parts[seenFrom(from, name.trim())]; return data ? `url("${data}")` : whole; });
  for (const el of links) {
    const name = el.getAttribute('href')!;
    const css = sheets.get(name);
    if (css === undefined) continue;
    const style = doc.createElement('style');
    const media = el.getAttribute('media');
    if (media) style.setAttribute('media', media);
    style.textContent = filled(css, name).replace(/<\/style/gi, '<\\/style');
    el.replaceWith(style);
  }
  for (const { el, attr } of sources) {
    const data = parts[el.getAttribute(attr)!];
    if (!data) continue;
    if (el.localName === 'script') {
      el.removeAttribute('src');
      el.textContent = decoded(data).replace(/<\/script/gi, '<\\/script');
    } else {
      el.setAttribute(attr, data);
      el.removeAttribute('srcset');
    }
  }
  for (const el of styles) el.textContent = filled(el.textContent);
  for (const el of styled) el.setAttribute('style', filled(el.getAttribute('style')!));
  // A piece of a page goes back as a piece: a drawing is put into Faber's own page.
  return /<(?:!doctype|html|head|body)\b/i.test(html) ? `<!doctype html>${doc.documentElement.outerHTML}` : doc.head.innerHTML + doc.body.innerHTML;
}
