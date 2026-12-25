// What a reply wrote as HTML, shown as the text it is: no picture's bytes, no folder of this computer, nothing that acts.
import { data, pictureName } from './links.ts';
import type { Paths } from './paths.ts';

/** Stands for the `&` of an entity this file does not know, which goes out as it came. A message never holds this character. */
export const KEPT = '\0';

/** The ASCII signs, which a path or an address can be made of. */
const NAMED: Record<string, string> = {
  Tab: '\t', NewLine: '\n', excl: '!', quot: '"', QUOT: '"', num: '#', dollar: '$', percnt: '%', amp: '&', AMP: '&', apos: "'", lpar: '(',
  rpar: ')', ast: '*', midast: '*', plus: '+', comma: ',', period: '.', sol: '/', colon: ':', semi: ';', lt: '<', LT: '<', equals: '=',
  gt: '>', GT: '>', quest: '?', commat: '@', lsqb: '[', lbrack: '[', bsol: '\\', rsqb: ']', rbrack: ']', Hat: '^', lowbar: '_',
  UnderBar: '_', grave: '`', DiacriticalGrave: '`', lcub: '{', lbrace: '{', verbar: '|', vert: '|', VerticalLine: '|', rcub: '}',
  rbrace: '}', nbsp: '\u00a0', NonBreakingSpace: '\u00a0',
};
/** A letter with its accent, as the name of a person's folder can have. */
const ACCENT: Record<string, string> = {
  acute: '\u0301', grave: '\u0300', circ: '\u0302', uml: '\u0308', tilde: '\u0303', cedil: '\u0327', ring: '\u030a', caron: '\u030c',
};

const numbered = (code: number): string =>
  code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) ? '\ufffd' : String.fromCodePoint(code);

const named = (name: string): string | undefined => {
  if (Object.hasOwn(NAMED, name)) return NAMED[name];
  const accent = ACCENT[name.slice(1)];
  const letter = accent === undefined ? '' : (name[0] + accent).normalize('NFC');
  return letter.length === 1 ? letter : undefined;
};

/** `loose` is HTML's own rule, where a number needs no semicolon after it. */
export const entities = (text: string, loose = false): string =>
  text.replace(
    loose ? /&(?:#(\d+)|#[xX]([\da-fA-F]+)|([A-Za-z]\w*)(?=;)|(amp|lt|gt|quot|nbsp));?/g : /&(?:#(\d{1,7})|#[xX]([\da-fA-F]{1,6})|([A-Za-z]\w*));/g,
    (found: string, decimal?: string, hex?: string, name?: string, bare?: string) => {
      if (decimal !== undefined) return numbered(Number(decimal));
      if (hex !== undefined) return numbered(Number.parseInt(hex, 16));
      return named(name ?? bare ?? '') ?? KEPT + found.slice(1);
    },
  );

const TAG = /<(\/?)([A-Za-z][^\t-\r />]*)/y;
const COMMENT = /<!--([\s\S]*?)(?:-->|$)/y;
const DOCTYPE = /<!doctype[\t-\r ]*([^\t-\r >]*)[^>]*>/iy;
const BOGUS = /<[!?/]([^>]*)>?/y;
const ATTRIBUTE = /[\t-\r /]*(?:(>)|(=?[^\t-\r />=]*)(?:[\t-\r ]*=[\t-\r ]*(?:"([^"]*)"|'([^']*)'|([^\t-\r >]*)))?)/y;

const matched = (pattern: RegExp, text: string, at: number): RegExpExecArray | null => {
  pattern.lastIndex = at;
  return pattern.exec(text);
};

type Attribute = [name: string, value: string];
/** The attributes from `at` on and where the tag ends, or null for a tag that never does. */
const attributes = (text: string, at: number): { said: Attribute[]; end: number } | null => {
  const said: Attribute[] = [];
  for (;;) {
    const found = matched(ATTRIBUTE, text, at);
    if (!found || found[0] === '') return null;
    at += found[0].length;
    if (found[1]) return { said, end: at };
    if (found[2]) said.push([found[2].toLowerCase(), entities(found[3] ?? found[4] ?? found[5] ?? '', true)]);
  }
};

const oneLine = (value: string): string => value.replace(/[\t\n\r]/g, '').trim();

const shownTag = (closing: string, name: string, said: readonly Attribute[], paths: Paths): string => {
  if (!closing && name === 'img') return pictureName(oneLine(said.find(([key]) => key === 'src')?.[1] ?? ''), 1, paths);
  return `<${closing}${name}${said.map(([key, value]) => ` ${key}="${data(oneLine(value)) ?? paths.redact(value)}"`).join('')}>`;
};

export function literalHtml(text: string, paths: Paths): string {
  let out = '';
  let at = 0;
  while (at < text.length) {
    const next = text.indexOf('<', at);
    const end = next < 0 ? text.length : next;
    out += paths.redact(entities(text.slice(at, end), true));
    at = end;
    if (next < 0) break;
    const tag = matched(TAG, text, at);
    if (tag) {
      const rest = attributes(text, at + tag[0].length);
      // A tag cut in the middle shows nothing: what it was carrying cannot be told.
      if (!rest) break;
      out += shownTag(tag[1] ?? '', (tag[2] ?? '').toLowerCase(), rest.said, paths);
      at = rest.end;
      continue;
    }
    const comment = matched(COMMENT, text, at);
    const doctype = comment ? null : matched(DOCTYPE, text, at);
    const bogus = comment ?? doctype ?? matched(BOGUS, text, at);
    if (doctype) out += `<!DOCTYPE ${doctype[1]?.toLowerCase() || 'html'}>`;
    else if (bogus) out += `<!--${paths.redact(bogus[1] ?? '')}-->`;
    else out += '<';
    at += bogus?.[0].length ?? 1;
  }
  return out;
}

