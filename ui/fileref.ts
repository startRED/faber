import { Renderer, type Tokens } from 'marked';
import { createSignal } from 'solid-js';
import { mediaKind } from './Media.tsx';

// A file the agent names (`src/app.ts:42`, or a link to it) becomes a link that opens it in the running column (parity P2):
// `data-file` holds what the agent wrote, and the engine decides whether it is a file inside the conversation's folder.
const LINE_AT = /(?::\d+(?:[:-]\d+)?|#L\d+(?:-L?\d+)?)$/;
const SOURCE = /\.(?:ts|tsx|js|jsx|mjs|cjs|rs|md|json|jsonc|toml|ya?ml|css|scss|html?|py|go|java|kt|swift|c|h|cc|cpp|hpp|cs|rb|php|sh|ps1|sql|txt|xml|svg|vue|svelte|lock|ini|cfg|csv|tsv)$/i;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** Whether a code span reads as a file: a path with folders, a name with a line, or a source file's name (`Thread.tsx`), never
 * a member such as `console.log`, a version or a glob. */
export function namesFile(raw: string): boolean {
  const text = raw.trim();
  if (!text || text.length > 300 || /[\n<>"|?*]/.test(text) || (/^[a-z][a-z0-9+.-]*:\/\//i.test(text) && !/^file:\/\//i.test(text))) return false;
  const path = text.replace(LINE_AT, '');
  const name = path.split(/[\\/]/).pop() ?? '';
  if (!/^[^\s.].*\.[A-Za-z][A-Za-z0-9]{0,7}$/.test(name)) return false;
  const folders = /[\\/]/.test(path);
  if (/\s/.test(path) && !folders) return false;
  return folders || path !== text || SOURCE.test(name) || mediaKind(name) !== undefined;
}

/** Whether a link's address names a file rather than a page: no web or mail scheme, or a drive letter, or `file:`. */
export function linksFile(href: string): boolean {
  if (!href || href.startsWith('#') || href.startsWith('//')) return false;
  if (/^[a-z]:[\\/]/i.test(href) || /^file:/i.test(href)) return true;
  // `Bar.tsx:42` reads like a scheme; `mailto:a@b.c` and `javascript:` are not files.
  return !SCHEME.test(href) || (namesFile(href) && /^[^:]*\.[A-Za-z][A-Za-z0-9]{0,7}:\d/.test(href));
}

/** Where an address written inside the document `from` leads, from the conversation's folder; nothing when it leaves that folder. */
export function besideFile(from: string, address: string): string | undefined {
  if (/^(?:[a-z]:|[\\/]|file:)/i.test(address)) return;
  // The engine reads `%20` as a space, so a `%` in the document's own folder is written as one.
  const parts = from.replace(/%/g, '%25').split('/').slice(0, -1);
  for (const part of address.replace(/#(?!L\d).*$/, '').split(/[\\/]/)) {
    if (part === '..') { if (!parts.pop()) return; } else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/') || undefined;
}

// A bare `name.word` in a link's words is a site only with an ending people know as one: `console.log` and `os.path` are not.
const SITE_ENDING = /^(?:[a-z]{2}|com|org|net|edu|gov|mil|int|info|biz|dev|app|cloud|online|site|website|page|shop|store|blog|tech|xyz|bank)$|[^\x00-\x7f]/i;
const HOST = /^(?:[\p{L}\p{N}-]+\.)+(\p{L}[\p{L}\p{N}-]+)$/u;
const plainHost = (host: string) => host.toLowerCase().replace(/^www\.|\.$/g, '');

// Endings of source files that are countries too: with a path after it, `docs.rs/serde` is a site and `Node.js/Express` is not.
const FILE_OR_SITE = /^(?:cc|md|py|rs|sh)$/i;
// What a reader does not see (invisible characters, spaces of a hair's width) and what looks like the dot or slash of an address.
const UNSEEN = /(?![\t\n\f\r])[\p{C}\p{Default_Ignorable_Code_Point}\u2005-\u200a\u2028\u2029\u202f\u205f]/gu;
const asRead = (words: string) => words.replace(UNSEEN, '').normalize('NFKC')
  .replace(/(?<=[a-z\d])[\u00b7\u2027\u2219\u22c5\u3002](?=[a-z\d])/gi, '.').replace(/[\u2044\u2215\u2571\u29f8]/g, '/');

/** The words without the marks that make a text draw in another order than it reads (`moc.buhtig` drawn as `github.com`). */
export const inReadingOrder = (words: string) => words.replace(/\p{Bidi_Control}/gu, '');

/** Whether a link's words read as the address of another site than the one it opens: a different host, or the same one spelt
 * with letters of two alphabets, which look like those of a site the person knows. */
export function namesOtherSite(words: string, url: URL): boolean {
  return asRead(words).split(/\s+/).some((word) => {
    const address = word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}/]+$/gu, '');
    const scheme = /^https?:[\\/]*/i.exec(address)?.[0] ?? '';
    const [, site = '', path = ''] = /^([^\\/?#]*)(.*)$/s.exec(address.slice(scheme.length))!;
    // `github.com@other.example`, `github.com:80` and `github.com's` read as what comes first, so every part counts.
    return site.split(/[^\p{L}\p{M}\p{N}._-]+/u).some((part, at) => {
      const ending = HOST.exec(part)?.[1];
      if (!ending && !(scheme && at === 0)) return false;
      if (!scheme && !/^www\./i.test(part)) {
        const file = namesFile(part);
        if (path ? file && (!FILE_OR_SITE.test(ending!) || /^#L\d/.test(path)) : file || !SITE_ENDING.test(ending!)) return false;
      }
      if (/\p{Script=Latin}/u.test(part) && /[^\p{Script=Latin}\P{L}]/u.test(part)) return true;
      try { return plainHost(new URL(`http://${part}`).hostname) !== plainHost(url.hostname); } catch { return false; }
    });
  });
}

const attr = (text: string) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** The Markdown renderer of answers: as marked draws, with file links. */
export const fileRenderer = new Renderer();
const renderer = fileRenderer;
const plainLink = renderer.link;
const plainCode = renderer.codespan;
const plainParagraph = renderer.paragraph;
// A code span inside any link stays plain: one link, never one inside another.
let inLink = false;
let inDocument = false;
renderer.link = function (token: Tokens.Link) {
  const before = inLink;
  inLink = true;
  try {
    if (!linksFile(token.href)) return plainLink.call(this, token);
    return `<a class="file-ref" href="#" data-file="${attr(token.href)}">${this.parser.parseInline(token.tokens)}</a>`;
  } finally {
    inLink = before;
  }
};
/** Draws a document: its links open files, and its code spans, which say nothing about where a file is, stay words. */
export function withPlainSpans(draw: () => string): string {
  inLink = true;
  inDocument = true;
  try { return draw(); } finally { inLink = inDocument = false; }
}
/** Prose cut by hand at the width of a terminal: every line but the last is about as long. */
const wrapped = (lines: readonly string[]): boolean => lines.slice(0, -1).every((line) => line.length >= 60 && line.length <= 110);
// Markdown joins lines written one under the other, and an answer means them: a list of names, an address, a poem.
renderer.paragraph = function (token: Tokens.Paragraph) {
  const lines = token.raw.trim().split('\n');
  if (inDocument || lines.length < 2 || wrapped(lines) || token.tokens.some((part) => part.type === 'html')) return plainParagraph.call(this, token);
  const words = this.parser.parseInline(token.tokens).split(/(<[^<>]*>)/);
  return `<p>${words.map((part, at) => at % 2 ? part : part.replaceAll('\n', '<br>\n')).join('')}</p>\n`;
};
renderer.codespan = function (token: Tokens.Codespan) {
  const code = plainCode.call(this, token);
  return !inLink && namesFile(token.text) ? `<a class="file-ref" href="#" data-file="${attr(token.text.trim())}">${code}</a>` : code;
};

const [opened, setOpened] = createSignal<{ ref: string }>();
/** The file a reply named that is open in the running column, for the conversation on screen. */
export const openedFile = opened;
/** Opens a file a reply named in the running column, or goes back. A new object each time, so the same file opens again. */
export const showFile = (ref?: string) => setOpened(ref === undefined ? undefined : { ref });
