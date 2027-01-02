import DOMPurify from 'dompurify';
import { Lexer, type Links, marked, Marked, type Token, type Tokens } from 'marked';
import { createContext, createRenderEffect, onCleanup, useContext, type Accessor } from 'solid-js';
import { render } from 'solid-js/web';
import { api } from './api.ts';
import { besideFile, fileRenderer, inReadingOrder, namesOtherSite, showFile, withPlainSpans } from './fileref.ts';
import { colourCode } from './code-colours.ts';
import { iconMarkup } from './Glyphs.tsx';
import { drawFormulas, formulas } from './math.ts';
import { t } from './i18n.ts';
import { attempt } from './refused.ts';
import { appear } from './motion.ts';
import { openViewer } from './Viewer.tsx';
import { localMedia, ReplyGallery, ReplyMedia, ReplyMediaContext, type MediaRef, type MediaSession } from './Media.tsx';
import { isWebPicture, ReplyWebMedia, ReplyWebPictures, replyAddress, webReply, type WebReply } from './ReplyWebMedia.tsx';

// Model output is untrusted: rendered as Markdown, then stripped of anything that could run. Every piece of HTML that reaches
// the page passes through DOMPurify here, and nowhere else.
const OPTIONS = { async: false, gfm: true, renderer: fileRenderer, extensions: new Marked({ extensions: formulas }).defaults.extensions } as const;

// The last two words of a plain heading go in `em`, which the look draws in its quieter tone.
const quiet = (h3: string, text: string) => {
  const words = text.split(' ');
  return words.length < 3 ? h3 : `<h3>${words.slice(0, -2).join(' ')} <em>${words.slice(-2).join(' ')}</em></h3>`;
};
// An answer is drawn in the window that also holds Faber's own warnings and buttons, so its HTML keeps what a text needs and
// loses what could restyle that window, stand over it, look like a sign-in box or pass for a piece of Faber: only the classes
// and data the renderer itself writes stay.
const safe = (markup: string) => DOMPurify.sanitize(markup, {
  FORBID_TAGS: ['style', 'form', 'button', 'textarea', 'select', 'option', 'dialog', 'mpadded', 'bdo'],
  FORBID_ATTR: ['style', 'id', 'name', 'for', 'role', 'overflow'],
  ADD_ATTR: ['data-file', 'data-reply-media'],
  // `Thread.tsx:42` and `C:/notes.md` read like addresses with a scheme, but this one is never followed as an address.
  ADD_URI_SAFE_ATTR: ['data-file'],
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
});
const tidy = (markup: string) => safe(markup).replace(/<h3>([^<]*)<\/h3>/g, quiet);

DOMPurify.addHook('uponSanitizeElement', (node) => {
  // The one field an answer has is the box of a task list, which nobody can tick.
  if (node instanceof Element && node.localName === 'input' && !node.matches('[type="checkbox" i][disabled]')) node.remove();
  // Straight inside a drawing this moves all of it, as `transform` below does; inside one of its shapes it stays in the box.
  if (node instanceof Element && node.localName === 'animateTransform' && node.parentElement?.localName === 'svg') node.remove();
});
DOMPurify.addHook('uponSanitizeAttribute', (node, attribute) => {
  if (attribute.attrName === 'class') attribute.attrValue = attribute.attrValue.split(/\s+/).filter((name) => /^(?:file-ref$|language-)/.test(name)).join(' ');
  if (attribute.attrName === 'class' || attribute.attrName === 'data-file') attribute.keepAttr = !!attribute.attrValue;
  // On a whole drawing, unlike on its parts, these paint it over what is around it (a filter can draw a shifted copy).
  if ((attribute.attrName === 'transform' || attribute.attrName === 'filter') && node.localName === 'svg') attribute.keepAttr = false;
});

// Short texts that are drawn again and again (a narration, a report) are parsed once. Small and bounded: this is not a cache
// of the thread.
const parsed = new Map<string, string>();
const LIMIT = 64;

const copiedAt = new WeakMap<Element, ReturnType<typeof setTimeout>>();
const codeButtons = new WeakSet<Element>();
const mediaSlots = new WeakMap<Element, { key: string; dispose: () => void }>();

function disposeMedia(node: Node): void {
  if (!(node instanceof Element)) return;
  const mounted = mediaSlots.get(node);
  if (mounted) {
    mediaSlots.delete(node);
    mounted.dispose();
    return;
  }
  for (const child of node.children) disposeMedia(child);
}

// The copy button of a code block: only that block's words, and the icon turns into a check for a moment (one timer, set by the click).
function copyCode(button: Element) {
  const words = button.closest('.codeblock')?.querySelector('code')?.textContent ?? '';
  void Promise.resolve(navigator.clipboard.writeText(words)).then(
    () => {
      const mark = button.querySelector('.swap');
      clearTimeout(copiedAt.get(button));
      mark?.classList.add('done');
      copiedAt.set(button, setTimeout(() => mark?.classList.remove('done'), 1600));
    },
    () => {},
  );
}

/** A regular click on a reply link opens the person's browser; a file the answer names opens in the running column; a
 * picture opens full screen; a code block copies itself. */
export function openLinks(e: MouseEvent) {
  const target = e.target as HTMLElement;
  const copy = target.closest('.cb-copy');
  if (copy) return copyCode(copy);
  const a = target.closest('a');
  if (!a) {
    if (target instanceof HTMLImageElement && target.closest('.md')) openViewer(target);
    return;
  }
  e.preventDefault();
  if (a.dataset.file) showFile(a.dataset.file);
  else if (/^https?:\/\//.test(a.href)) attempt(() => api.openLink(a.href));
}

/** The safe HTML of a whole text. */
export function html(text: string): string {
  const known = parsed.get(text);
  if (known !== undefined) return known;
  const made = tidy(marked.parse(text, OPTIONS));
  if (parsed.size >= LIMIT) parsed.clear();
  parsed.set(text, made);
  return made;
}

interface Shown {
  raws: string[];
  nodes: ChildNode[][];
  // The reference link definitions (`[1]: https://…`) the blocks were drawn with: one that appears later changes how an
  // earlier block reads, so a change here draws every block again.
  links: string;
}
const shown = new WeakMap<HTMLElement, Shown>();

/** Enter or Space on a picture of an answer opens it, as a click does (the picture is a button to the keyboard). */
export function pressImage(e: KeyboardEvent) {
  if ((e.key !== 'Enter' && e.key !== ' ') || !(e.target instanceof HTMLImageElement) || !e.target.closest('.md')) return;
  e.preventDefault();
  openViewer(e.target);
}

// What may format the words of a link: nothing that hides, shrinks to nothing, reorders or replaces some of them.
const LINK_KEEPS = 'b, strong, i, em, u, s, del, ins, mark, span, br, code:not(code code), div[data-reply-media]';

// The words of a link as text and as drawn are made the same, or comparing them with its address would prove nothing.
function straighten(link: HTMLAnchorElement) {
  link.removeAttribute('class');
  link.dir = 'auto';
  for (const inner of link.querySelectorAll('*')) {
    if (!inner.matches(LINK_KEEPS)) inner.replaceWith(' ', ...(inner instanceof HTMLImageElement ? [inner.alt] : inner.childNodes), ' ');
    else if (inner.localName === 'br') inner.before(' ');
    for (const name of inner.getAttributeNames()) if (name !== 'data-reply-media') inner.removeAttribute(name);
  }
  const texts = document.createTreeWalker(link, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const text = texts.currentNode as Text;
    const plain = inReadingOrder(text.data);
    if (plain !== text.data) text.data = plain;
  }
}

// A link's words and title come from the answer, and the window has no status line to show an address: the title becomes the
// real address, with the site first, and words that name another site get the real one beside them. Done on the drawn nodes,
// so a link written as HTML counts too.
function sayDestination(link: HTMLAnchorElement) {
  let url: URL;
  try { url = new URL(link.getAttribute('href')!, document.baseURI); } catch { return; }
  if (!/^https?:$/.test(url.protocol) || url.origin === location.origin) return;
  straighten(link);
  const address = url.origin + url.pathname + url.search + url.hash;
  link.title = address.length > 300 ? address.slice(0, 300) + '…' : address;
  const words = link.textContent!.trim();
  if (words ? !namesOtherSite(words, url) : link.querySelector('[data-reply-media]')) return;
  const site = document.createElement('span');
  site.dir = 'ltr';
  site.textContent = `(${url.hostname})`;
  if (words) link.append(' ', site); else link.replaceChildren(site);
}

// Where a picture cannot be shown, its description says what it is; a player has none.
function picturesAsWords(root: DocumentFragment) {
  for (const player of root.querySelectorAll('video, audio, source, track')) player.remove();
  for (const img of root.querySelectorAll('img')) img.replaceWith(img.alt);
}

// A document of the conversation's folder: a link starts from the document's own place, and one the view cannot follow (out
// of the folder, to a heading, to a mail program) is only its words.
function asDocument(root: DocumentFragment, file: string, session?: MediaSession) {
  // With a view of the folder its pictures show, each from the document's own place too.
  if (session) for (const img of root.querySelectorAll('img')) {
    let at = besideFile(file, img.getAttribute('src')?.trim() ?? '') ?? '';
    try { at = decodeURIComponent(at); } catch { /* A name with a percent sign of its own. */ }
    const ref = localMedia(at, img.alt);
    if (ref?.kind !== 'picture') continue;
    session.forget(ref.path);
    const slot = document.createElement('div');
    (img.closest('a') ?? img).replaceWith(slot);
    registerMedia(slot, { raw: '', media: [ref] }, session);
  }
  picturesAsWords(root);
  for (const link of root.querySelectorAll<HTMLAnchorElement>('a')) {
    const named = link.dataset.file;
    const to = named && besideFile(file, named);
    if (to) link.dataset.file = to;
    else if (named || !/^https?:\/\//i.test(link.getAttribute('href') ?? '')) link.replaceWith(...link.childNodes);
  }
}

// Copying an answer. Two versions go to the clipboard: a formatted one for Word, mail and documents, and words without the
// Markdown marks for a chat or a plain text box. Both come from the same safe HTML, with nothing of Faber's own look and
// nothing the other program would load from the web.
const KEPT_IN_COPY = new Set(['href', 'start', 'reversed', 'value', 'colspan', 'rowspan', 'align']);

function forOthers(root: DocumentFragment) {
  picturesAsWords(root);
  for (const extra of root.querySelectorAll('svg, button, .cb-bar, .sr-only')) extra.remove();
  for (const box of root.querySelectorAll('input')) box.replaceWith(box.checked ? '\u2611' : '\u2610');
  for (const el of root.querySelectorAll('*')) {
    // A file on this PC, or a heading of the answer, is an address nobody else can open.
    if (el.localName === 'a' && !/^(?:https?|mailto|tel):/i.test(el.getAttribute('href') ?? '')) { el.replaceWith(...el.childNodes); continue; }
    for (const name of el.getAttributeNames()) if (!KEPT_IN_COPY.has(name)) el.removeAttribute(name);
    // Word draws a table with no lines unless it says so.
    if (el.localName === 'table') el.setAttribute('border', '1');
  }
}

const BLOCKS = new Set(['address', 'article', 'aside', 'blockquote', 'center', 'dd', 'details', 'div', 'dl', 'dt', 'figcaption', 'figure', 'footer', 'h1', 'h2',
  'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'li', 'main', 'nav', 'p', 'section', 'summary']);
// An address as people read it: a letter with an accent is the same one written as `%C3%A3`.
const bareAddress = (text: string) => {
  const bare = text.trim().replace(/^(?:https?:\/\/|mailto:|tel:)/i, '').replace(/\/$/, '');
  try { return decodeURI(bare); } catch { return bare; }
};

/** The words of drawn Markdown as a person would type them: an empty line between blocks, simple bullets, a tab between the
 * cells of a table, and code exactly as it is. */
function plainWords(root: Node, depth = 0): string {
  const blocks: string[] = [];
  let line = '';
  const block = (text = '') => {
    const said = line.replace(/ *\n */g, '\n').replace(/ {2,}/g, ' ').trim();
    line = '';
    blocks.push(...[said, text].filter(Boolean));
  };
  const visit = (node: Node) => {
    if (node instanceof Text) line += node.data.replace(/[ \t\r\n\f]+/g, ' ');
    if (!(node instanceof Element)) return;
    const name = node.localName;
    if (name === 'br') line += '\n';
    else if (name === 'pre') block(node.textContent!.replace(/\n$/, ''));
    else if (node instanceof HTMLTableElement) {
      block([...node.rows].map((row) => [...row.cells].map((cell) => plainWords(cell).replace(/\s+/g, ' ')).join('\t')).join('\n'));
    } else if (name === 'ul' || name === 'ol') {
      const first = Number(node.getAttribute('start') ?? 1);
      block([...node.children].map((item, i) => `${'  '.repeat(depth)}${name === 'ol' ? `${first + i}.` : '-'} ${plainWords(item, depth + 1)}`).join('\n'));
    } else if (BLOCKS.has(name)) {
      block(plainWords(node, depth));
    } else {
      node.childNodes.forEach(visit);
      const address = name === 'a' && node.getAttribute('href');
      if (address && bareAddress(address) !== bareAddress(node.textContent!)) line += ` (${address.replace(/^(?:mailto|tel):/i, '')})`;
    }
  };
  root.childNodes.forEach(visit);
  block();
  return blocks.join(depth ? '\n' : '\n\n');
}

async function writeBoth(root: DocumentFragment, words: string): Promise<void> {
  const box = document.createElement('div');
  box.append(root);
  try {
    await navigator.clipboard.write([new ClipboardItem({
      'text/html': new Blob([box.innerHTML], { type: 'text/html' }),
      'text/plain': new Blob([words], { type: 'text/plain' }),
    })]);
  } catch {
    await navigator.clipboard.writeText(words);
  }
}

/** Copies an answer for another program to paste: formatted where it can be, clean words everywhere else. */
export function copyAnswer(text: string): Promise<void> {
  const template = document.createElement('template');
  template.innerHTML = safe(marked.parse(text, OPTIONS));
  const { content } = template;
  // The other program shows no address either, so words that name another site keep the real one beside them.
  for (const link of content.querySelectorAll('a[href]:not([data-file])')) if (link instanceof HTMLAnchorElement) sayDestination(link);
  forOthers(content);
  const words = plainWords(content);
  // A picture without a description leaves no words: its Markdown at least says where it is.
  return words ? writeBoth(content, words) : navigator.clipboard.writeText(text);
}

/** Copies words chosen on screen: with their formatting when they are part of an answer, exactly as they are in code and
 * anywhere else. The words are taken now, so an answer that goes on changing cannot change them. */
export function chosenWords(range: Range, words: string): () => Promise<void> {
  const from = range.commonAncestorContainer;
  let up = from instanceof Element ? from : from.parentElement;
  if (!up?.closest('.ai .md') || up.closest('pre')) return () => navigator.clipboard.writeText(words);
  const content = range.cloneContents();
  // Rows and list items mean nothing without the table or the list around them.
  for (; up?.matches('table, thead, tbody, tr, ul, ol'); up = up.parentElement) {
    const around = up.cloneNode() as Element;
    around.append(content);
    content.append(around);
  }
  // A numbered list goes on from the first item chosen. The lists the words start in come first in the copy, in the same order.
  const start = range.startContainer;
  const lists: HTMLOListElement[] = [];
  for (let at = start instanceof Element ? start : start.parentElement; at && at !== up; at = at.parentElement) if (at instanceof HTMLOListElement) lists.unshift(at);
  const copies = content.querySelectorAll('ol');
  lists.forEach((list, i) => { copies[i]!.start = list.start + [...list.children].findIndex((item) => range.intersectsNode(item)); });
  // The quieter last words of a heading are Faber's look.
  for (const em of content.querySelectorAll('h3 > em')) em.replaceWith(...em.childNodes);
  forOthers(content);
  return () => writeBoth(content, words);
}

const ALERTS = { note: 'md.note', tip: 'md.tip', important: 'md.important', warning: 'md.warning', caution: 'md.caution' } as const;
/** `> [!NOTE]`, as GitHub writes a notice: its name over the quote, and a colour on its line. */
function alert(quote: HTMLQuoteElement) {
  const first = quote.firstElementChild?.firstChild;
  const found = first instanceof Text && first.parentElement!.localName === 'p' ? /^\s*\[!(note|tip|important|warning|caution)\][ \t]*\n?/i.exec(first.data) : null;
  if (!found) return;
  const kind = found[1]!.toLowerCase() as keyof typeof ALERTS;
  const text = first as Text;
  const line = text.parentElement!;
  text.data = text.data.slice(found[0].length);
  if (text.nextSibling instanceof HTMLBRElement && !text.data) text.nextSibling.remove();
  if (!line.textContent!.trim() && !line.children.length) line.remove();
  const name = document.createElement('p');
  name.className = 'md-alert-name';
  name.textContent = t(ALERTS[kind]);
  quote.className = `md-alert md-alert-${kind}`;
  quote.prepend(name);
}

// A code block gets a bar above it: the language it was written in, when it says one, and a button that copies that block only.
// A picture can be reached and opened with the keyboard.
function dress(root: DocumentFragment) {
  // A link inside a drawing opens nothing, so only the page's own links count.
  for (const link of root.querySelectorAll('a[href]:not([data-file])')) if (link instanceof HTMLAnchorElement) sayDestination(link);
  for (const img of root.querySelectorAll('img')) {
    if (img.closest('a')) continue;
    img.tabIndex = 0;
    img.setAttribute('role', 'button');
    img.setAttribute('aria-label', t('viewer.open', { name: img.alt || t('composer.image') }));
  }
  for (const quote of root.querySelectorAll('blockquote')) alert(quote);
  for (const code of root.querySelectorAll<HTMLElement>('pre > code')) {
    const pre = code.parentElement!;
    // Older conversations hold living-view programs in their replies; Faber no longer draws them.
    if (code.classList.contains('language-faber-view')) { pre.remove(); continue; }
    const box = document.createElement('div');
    box.className = 'codeblock';
    const bar = document.createElement('div');
    bar.className = 'cb-bar';
    const language = document.createElement('span');
    language.className = 'cb-lang';
    language.textContent = /language-([\w+#.-]+)/.exec(code.className)?.[1] ?? '';
    // Lines and corners drawn with characters only meet when the rows touch and every one is as wide as a letter.
    if (/[\u2500-\u259f]/.test(code.textContent!)) box.classList.add('cb-drawn');
    else colourCode(code, language.textContent);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'iconbtn cb-copy';
    codeButtons.add(button);
    button.title = t('code.copy');
    button.setAttribute('aria-label', t('code.copy'));
    button.innerHTML = `<span class="swap">${iconMarkup('copy')}${iconMarkup('check')}</span>`;
    bar.append(language, button);
    pre.replaceWith(box);
    box.append(bar, pre);
  }
  drawFormulas(root, safe);
}

/** The top-level blocks of a text: one entry per paragraph, list, code block, quote or table. A block of raw HTML can open in
 * one block and close in another, so a text that has one is a single block, sanitised whole. */
function lex(text: string, references?: Links) {
  const lexer = new Lexer(OPTIONS);
  if (references) lexer.tokens.links = { ...references };
  return lexer.lex(text);
}
type Block = {
  raw: string;
  tokens?: Token[];
  media?: MediaRef[];
  web?: WebReply;
  webPictures?: WebReply[];
  parts?: Block[];
  pictureSlots?: { marker: Tokens.HTML; picture: Block }[];
  pictureList?: { ordered: boolean; start: number };
};

function paragraphMedia(token: Token, folder: string): MediaRef[] | undefined {
  if (token.type !== 'paragraph') return;
  const refs: MediaRef[] = [];
  for (const part of (token as Tokens.Paragraph).tokens) {
    if (part.type === 'br' || (part.type === 'text' && !part.text.trim())) continue;
    const ref = part.type === 'image' || part.type === 'link' ? localMedia(part.href, part.text, folder)
      : part.type === 'codespan' || (part.type === 'text' && !part.tokens && !/\s/.test(part.text.trim())) ? localMedia(part.text, '', folder)
      : undefined;
    if (!ref) return;
    refs.push(ref);
  }
  if (refs.length === 1 || (refs.length > 1 && refs.every((ref) => ref.kind === 'picture'))) return refs;
}

function paragraphWeb(token: Token) {
  if (token.type !== 'paragraph') return;
  const [part, second] = (token as Tokens.Paragraph).tokens;
  if (second || !part) return;
  if (part.type === 'link' || part.type === 'image') return webReply(part.href, part.text, part.type === 'image');
  if (part.type === 'text') return webReply(part.text.trim(), '', false);
}

function appendWebBlock(blocks: Block[], block: Block) {
  const previous = blocks.at(-1);
  const pictures = (part?: Block) => part?.pictureList ? undefined
    : part?.webPictures ?? (part?.web && isWebPicture(part.web) ? [part.web] : undefined);
  const before = pictures(previous);
  const next = pictures(block);
  if (previous && before && next) {
    previous.raw += '\n\n' + block.raw;
    previous.webPictures = [...before, ...next];
    previous.web = undefined;
  } else {
    blocks.push(block);
  }
}

/** The model can separate standalone media with explicit breaks or put bare filenames on consecutive lines. */
function lineMedia(token: Token, folder: string): Block[] | undefined {
  if (token.type !== 'paragraph') return;
  const paragraph = token as Tokens.Paragraph;
  const inline = paragraph.tokens;
  const [only] = inline;
  if (inline.length === 1 && only?.type === 'text' && !only.tokens && typeof only.text === 'string' && only.text.includes('\n')) {
    const refs = only.text.split('\n').map((line) => {
      const path = line.trim();
      return /\s/.test(path) ? undefined : localMedia(path, '', folder);
    });
    if (refs.every((ref) => ref !== undefined)) {
      if (refs.every((ref) => ref.kind === 'picture')) return [{ raw: '', media: refs }];
      return refs.map((ref) => ({ raw: '', media: [ref] }));
    }
  }
  if (inline.some((part) => part.type === 'br')) {
    const lines: Token[][] = [[]];
    for (const part of inline) {
      if (part.type === 'br') lines.push([]);
      else lines.at(-1)!.push(part);
    }
    const parts = lines.map((tokens) => {
      const line = { ...paragraph, tokens };
      return { raw: '', media: paragraphMedia(line, folder), web: paragraphWeb(line) };
    });
    if (parts.every((part) => part.media || part.web)) {
      const combined: Block[] = [];
      for (const part of parts) appendWebBlock(combined, part);
      return combined;
    }
  }
  // A bare media address on the line after a caption is still a standalone reference.
  const last = inline.at(-1);
  const before = inline.at(-2);
  if (last?.type === 'link' && last.raw === last.href && before?.type === 'text' && before.raw.endsWith('\n')) {
    const web = paragraphWeb({ ...paragraph, tokens: [last] });
    if (web) return [{ raw: '', tokens: [{ ...paragraph, tokens: inline.slice(0, -1) }] }, { raw: '', web }];
  }
}

function imageList(token: Token): Block | undefined {
  if (token.type !== 'list') return;
  const list = token as Tokens.List;
  const pictures = list.items.map((item) => {
    const [line, extra] = item.tokens;
    if (item.task || extra || (line?.type !== 'text' && line?.type !== 'paragraph')) return;
    const [image, other] = line.tokens ?? [];
    if (!other && image?.type === 'image') return webReply(image.href, image.text, true);
  });
  if (!pictures.length || !pictures.every((picture): picture is WebReply => !!picture)) return;
  return {
    raw: token.raw, webPictures: pictures,
    pictureList: { ordered: list.ordered, start: typeof list.start === 'number' ? list.start : 1 },
  };
}

function sentencePictures(token: Token, folder: string, nested = false): Block[] | undefined {
  if ((token.type !== 'paragraph' && token.type !== 'text') || !token.tokens) return;
  const pictures: Block[] = [];
  let hasWords = false;
  let hasLink = false;
  const withoutPictures = (tokens: Token[]): Token[] => tokens.flatMap<Token>((part) => {
    if (part.type === 'image') {
      const media = localMedia(part.href, part.text, folder);
      const web = webReply(part.href, part.text, true);
      if (media?.kind === 'picture' || web) {
        appendWebBlock(pictures, { raw: '', media: media?.kind === 'picture' ? [media] : undefined, web });
        return part.text ? [{ type: 'text', raw: part.text, text: part.text }] : [];
      }
    }
    if ((part.type !== 'link' || nested) && part.type !== 'image' && 'tokens' in part && Array.isArray(part.tokens)) {
      if (part.type === 'link') hasLink = true;
      return [{ ...part, tokens: withoutPictures(part.tokens) }];
    }
    if (part.type !== 'image' && part.type !== 'html' && part.type !== 'br' && part.type !== 'checkbox' && part.raw.trim()) hasWords = true;
    return [part];
  });
  const tokens = withoutPictures(token.tokens);
  if (pictures.length) {
    if (nested && !hasWords) {
      if (hasLink) return;
      const checkbox = token.tokens.filter((part) => part.type === 'checkbox');
      return [...(checkbox.length ? [{ raw: '', tokens: [{ ...token, tokens: checkbox }] }] : []), ...pictures];
    }
    return [{ raw: '', tokens: [{ ...token, tokens }] }, ...pictures];
  }
}

function nestedPictureSlots(token: Tokens.List | Tokens.Blockquote, folder: string) {
  const slots: NonNullable<Block['pictureSlots']> = [];
  marked.walkTokens([token], (child) => {
    if (child.type !== 'list_item' && child.type !== 'blockquote') return;
    const container = child as Tokens.ListItem | Tokens.Blockquote;
    container.tokens = container.tokens.flatMap((line) => {
      const parts = sentencePictures(line, folder, true);
      if (!parts) return [line];
      return parts.flatMap((picture) => {
        if (picture.tokens) return picture.tokens;
        const marker: Tokens.HTML = { type: 'html', raw: '', text: '', block: true, pre: false };
        slots.push({ marker, picture });
        return [marker];
      });
    });
  });
  return slots.length ? slots : undefined;
}

function blocksOf(text: string, references?: Links, folder?: string): { blocks: Block[]; links: Links } {
  const lexed = lex(text, references);
  const blocks: Block[] = [];
  for (const token of lexed) {
    if (token.type === 'space') continue;
    const media = folder === undefined ? undefined : paragraphMedia(token, folder);
    const previous = blocks.at(-1);
    if (media?.[0]?.kind === 'picture' && previous?.media?.[0]?.kind === 'picture') {
      previous.raw += '\n\n' + token.raw;
      previous.media.push(...media);
      previous.tokens!.push(token);
    } else {
      const web = folder === undefined ? undefined : paragraphWeb(token);
      const list = folder === undefined ? undefined : imageList(token);
      const parts = folder === undefined || media || web ? undefined : lineMedia(token, folder) ?? sentencePictures(token, folder);
      const pictureSlots = folder !== undefined && !list && (token.type === 'list' || token.type === 'blockquote')
        ? nestedPictureSlots(token as Tokens.List | Tokens.Blockquote, folder) : undefined;
      appendWebBlock(blocks, list ?? (parts?.length === 1 && parts[0]?.webPictures
        ? { ...parts[0], raw: token.raw }
        : { raw: token.raw, tokens: [token], media, web, parts, pictureSlots }));
    }
  }
  if (lexed.some((token) => token.type === 'html')) {
    return {
      blocks: [{ raw: text, parts: blocks.some((block) => block.media || block.web || block.parts || block.webPictures || block.pictureSlots) ? blocks : undefined }],
      links: lexed.links,
    };
  }
  return { blocks, links: lexed.links };
}

// Reconcile only sanitised Markdown. Keeping compatible nodes avoids losing selection, focus and code scroll on a delta.
function updateNodes(parent: Node, fresh: ChildNode[], start = 0): void {
  for (const [offset, next] of fresh.entries()) {
    const old = parent.childNodes[start + offset];
    if (!old) { parent.appendChild(next); continue; }
    const oldMedia = old instanceof Element ? mediaSlots.get(old) : undefined;
    const nextMedia = next instanceof Element ? mediaSlots.get(next) : undefined;
    if (oldMedia && nextMedia && oldMedia.key === nextMedia.key) {
      disposeMedia(next);
      continue;
    }
    if (old.nodeType !== next.nodeType || old.nodeName !== next.nodeName || oldMedia || nextMedia) {
      parent.replaceChild(next, old);
      disposeMedia(old);
      continue;
    }
    if (old instanceof Text && next instanceof Text) {
      if (next.data.startsWith(old.data)) old.appendData(next.data.slice(old.length));
      else if (old.data !== next.data) old.replaceData(0, old.length, next.data);
    } else if (old instanceof Element && next instanceof Element) {
      for (const name of old.getAttributeNames()) if (!next.hasAttribute(name)) old.removeAttribute(name);
      for (const attribute of next.attributes) if (old.getAttribute(attribute.name) !== attribute.value) old.setAttribute(attribute.name, attribute.value);
      // The copy button owns its temporary success icon; new text must not reset it.
      if (!codeButtons.has(old) || !codeButtons.has(next)) updateNodes(old, [...next.childNodes]);
    } else if (old.nodeValue !== next.nodeValue) old.nodeValue = next.nodeValue;
  }
  while (parent.childNodes.length > start + fresh.length) {
    const removed = parent.lastChild!;
    parent.removeChild(removed);
    disposeMedia(removed);
  }
}

/**
 * Draws `text` into `root` block by block. A block whose source did not change keeps its nodes, so while an answer streams
 * only the changing suffix is parsed and sanitised. Compatible nodes in that suffix are updated in place so selection,
 * keyboard focus and a code block's scroll stay where they are.
 */
// The text is read a second time only when it can hold a definition (`[label]: address`).
const NO_LINKS: Links = {};
export const referenceLinks = (text: string): Links => text.includes(']:') ? marked.lexer(text, OPTIONS).links : NO_LINKS;

export function pageAddress(raw: string): string {
  try { return new URL(raw).href; } catch { return raw; }
}

/** A standalone link is an explicit request to present that destination. */
export function linkedPages(text: string): Set<string> {
  const urls = new Set<string>();
  for (const block of marked.lexer(text, OPTIONS)) {
    if (block.type !== 'paragraph' || block.tokens?.length !== 1) continue;
    const [link] = block.tokens;
    if (link?.type === 'link') urls.add(pageAddress(link.href));
  }
  return urls;
}

/** Preserve the file's Save and Show actions without drawing a second copy of an inline player. */
export function inlineMediaPaths(text: string, folder: string): Set<string> {
  const paths = (block: Block): string[] => block.parts?.flatMap(paths) ?? block.pictureSlots?.flatMap(({ picture }) => paths(picture))
    ?? block.media?.map((ref) => ref.path) ?? [];
  return new Set(blocksOf(text, undefined, folder).blocks.flatMap(paths));
}

function mountMedia(slot: HTMLElement, block: Block, session: MediaSession) {
  if (block.webPictures) return render(() => <ReplyWebPictures pictures={block.webPictures!} list={block.pictureList} session={session}
    mode={session.web?.()?.mode} blocked={session.web?.()?.blocked ?? []}
    canOpen={session.web?.()?.canOpen ?? false}
    open={(url, title) => session.web?.()?.open(url, title) ?? Promise.resolve(false)} />, slot);
  if (block.web) return render(() => <ReplyWebMedia media={block.web!} session={session}
    mode={session.web?.()?.mode} blocked={session.web?.()?.blocked ?? []}
    canOpen={session.web?.()?.canOpen ?? false}
    open={(url, title) => session.web?.()?.open(url, title) ?? Promise.resolve(false)} />, slot);
  const media = block.media!;
  return render(() => media.length === 1 ? <ReplyMedia media={media[0]!} session={session} /> : <ReplyGallery media={media} session={session} />, slot);
}

function registerMedia(slot: HTMLElement, block: Block, session: MediaSession) {
  mediaSlots.set(slot, { key: JSON.stringify(block.media ?? block.web ?? [block.webPictures, block.pictureList]), dispose: mountMedia(slot, block, session) });
}

export function renderMarkdown(root: HTMLElement, text: string, references?: Links, session?: MediaSession, file?: string): void {
  const { blocks, links: ownLinks } = blocksOf(text, references, file === undefined ? session?.folder : undefined);
  const links = references ?? ownLinks;
  const linked = JSON.stringify(links);
  const before = shown.get(root) ?? { raws: [], nodes: [], links: linked };
  let same = 0;
  while (before.links === linked && same < blocks.length && same < before.raws.length && before.raws[same] === blocks[same]!.raw) same++;
  const raws = before.raws.slice(0, same);
  const nodes = before.nodes.slice(0, same);
  const fresh: ChildNode[] = [];
  const sizes: number[] = [];
  for (const block of blocks.slice(same)) {
    const template = document.createElement('template');
    const parse = (part: Block) => marked.parser(Object.assign(part.tokens ?? lex(part.raw, references), { links }), OPTIONS);
    const markup = (part: Block) => (file === undefined ? parse(part) : withPlainSpans(() => parse(part)));
    const marks = new Map<string, Block>();
    const mediaMarker = (part: Block): string => {
      // Keep raw HTML in one sanitising pass. Only renderer-created markers can mount players.
      const key = crypto.getRandomValues(new Uint32Array(4)).join('-');
      marks.set(key, part);
      return `<div data-reply-media="${key}"></div>`;
    };
    const mediaMarkup = (part: Block): string => {
      if (part.parts) return part.parts.map(mediaMarkup).join('');
      for (const { marker, picture } of part.pictureSlots ?? []) marker.text = mediaMarker(picture);
      return part.media || part.web || part.webPictures ? mediaMarker(part) : markup(part);
    };
    const source = block.parts || block.pictureSlots ? mediaMarkup(block) : markup(block);
    template.innerHTML = tidy(source);
    if (file !== undefined) asDocument(template.content, file, session);
    raws.push(block.raw);
    if (session && (block.media || block.web || block.webPictures)) {
      const slot = document.createElement('div');
      registerMedia(slot, block, session);
      template.content.replaceChildren(slot);
    } else {
      if (session) {
        for (const node of template.content.querySelectorAll('video, audio, iframe, source')) node.remove();
        for (const img of template.content.querySelectorAll('img')) {
          img.removeAttribute('srcset');
          const address = img.getAttribute('src')?.trim() ?? '';
          const ref = localMedia(address, img.alt, session.folder);
          const web = replyAddress(address.startsWith('//') ? 'https:' + address : address);
          if (!web && /^(?:https?:)?\/\//i.test(address)) {
            img.replaceWith(document.createTextNode(img.alt));
            continue;
          }
          if (!ref && !web) {
            if (!address.startsWith('data:')) img.removeAttribute('src');
            continue;
          }
          const name = ref?.name ?? (img.alt || web!.href);
          if (img.closest('a')) {
            img.replaceWith(document.createTextNode(name));
            continue;
          }
          const link = document.createElement('a');
          link.href = web?.href ?? '#';
          if (ref) {
            link.className = 'file-ref';
            link.dataset.file = ref.path;
          }
          link.textContent = name;
          img.replaceWith(link);
        }
      }
      dress(template.content);
      if (session && marks.size) {
        for (const slot of template.content.querySelectorAll<HTMLElement>('div[data-reply-media]')) {
          const key = slot.dataset.replyMedia ?? '';
          const refs = marks.get(key);
          if (!refs) continue;
          marks.delete(key);
          const item = slot.parentElement;
          const picture = refs.media?.[0]?.kind === 'picture' || refs.webPictures || (refs.web && isWebPicture(refs.web));
          if (picture && item?.tagName === 'LI' && [...item.childNodes].every(node =>
            node === slot || (node instanceof Element && node.matches('ul, ol')
              && !!(slot.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING))
            || (!node.textContent?.trim() && (!(node instanceof Element)
              || node.matches('input[type="checkbox"], p:has(> input[type="checkbox"]:only-child)')))
          )) {
            item.dataset.replyPictureOnly = '';
          }
          slot.removeAttribute('data-reply-media');
          registerMedia(slot, refs, session);
        }
      }
    }
    sizes.push(template.content.childNodes.length);
    fresh.push(...template.content.childNodes);
  }
  let offset = nodes.reduce((count, block) => count + block.length, 0);
  const had = root.childNodes.length;
  updateNodes(root, fresh, offset);
  // A block that arrives under text already shown only appears (board 8-29); the first draw of an answer is still.
  if (had) for (const node of [...root.childNodes].slice(had)) if (node instanceof HTMLElement) appear(node);
  const drawn = [...root.childNodes];
  for (const size of sizes) {
    nodes.push(drawn.slice(offset, offset + size));
    offset += size;
  }
  shown.set(root, { raws, nodes, links: linked });
}

/** An answer's Markdown. The element it makes holds the blocks; `text` is read on its own, so a change elsewhere in the
 * message never draws it again. */
export const MarkdownReferences = createContext<Accessor<Links>>();

/** `file` is the path of the document the text comes from, for one of the conversation's folder instead of an answer. */
export function Markdown(props: { text: string; links?: Links; file?: string }) {
  // The element exists before the first draw: a render effect runs as soon as it is made.
  const root = (<div class="reply-text" />) as HTMLDivElement;
  const references = useContext(MarkdownReferences);
  const media = useContext(ReplyMediaContext);
  let session: MediaSession | undefined;
  function disposeBlocks() {
    for (const node of root.children) disposeMedia(node);
    shown.delete(root);
  }
  createRenderEffect(() => {
    const current = media?.();
    if (current !== session) {
      disposeBlocks();
      root.replaceChildren();
      session = current;
    }
    renderMarkdown(root, props.text, references?.() ?? props.links, current, props.file);
  });
  root.addEventListener('click', (event) => {
    const link = (event.target as HTMLElement).closest<HTMLAnchorElement>('a[data-file]');
    const ref = link && session && localMedia(link.dataset.file ?? '', link.textContent ?? '', session.folder);
    if (!link || !ref || !session) return;
    event.preventDefault();
    event.stopPropagation();
    void session.open(ref, link);
  });
  onCleanup(disposeBlocks);
  return root;
}
