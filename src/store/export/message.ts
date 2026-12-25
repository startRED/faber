// One message's Markdown made safe to give away: each is read and written on its own, so that no scope or reference of it
// reaches the next one. Folders of this computer become names, pictures become their names, and only web links stay links.
import { Marked, type Token, type Tokens } from 'marked';
import { trimEnd, withoutLast } from '../../lib/text.ts';
import { entities, KEPT, literalHtml } from './html.ts';
import { linkTarget, pictureName } from './links.ts';
import type { Paths } from './paths.ts';
import { type Block, type Inline, written } from './writer.ts';

/** More signs of emphasis than this in one paragraph are data somebody pasted, a crontab or code. */
const MANY_SIGNS = 1000;
/** The reader looks at the rest of the paragraph for each sign, so many of them would take it minutes. */
const pasted = (): ((paragraph: string) => boolean) => {
  let last = '';
  let many = false;
  return (paragraph) => {
    if (paragraph !== last) [last, many] = [paragraph, (paragraph.match(/[*_~]/g)?.length ?? 0) > MANY_SIGNS];
    return many;
  };
};
const isPasted = pasted();
/** All the signs here as one piece of text: the reader would look at the rest of the text again after each. */
const asText = (source: string): Tokens.Text | undefined => {
  const [raw] = /^(?:[*_]+|~+)/.exec(source) ?? [];
  return raw === undefined ? undefined : { type: 'text', raw, text: raw, escaped: false };
};
const reader = new Marked({
  gfm: true,
  tokenizer: {
    // Bare addresses stay text: only what the writer marked as a link is one.
    url: () => undefined,
    // `false` leaves the sign to the reader's own rule.
    emStrong: (source, paragraph) => (isPasted(paragraph) ? (asText(source) as Tokens.Em | undefined) : false),
    del: (source, paragraph) => (isPasted(paragraph) ? (asText(source) as Tokens.Del | undefined) : false),
  },
});

interface Reading {
  paths: Paths;
  pictures: number;
}

function say(out: Inline[], text: string): void {
  const last = out.at(-1);
  if (text === '') return;
  if (last?.kind === 'text') last.text += text;
  else out.push({ kind: 'text', text });
}

/** The lines of a text, without the spaces around each break. */
const trimmedLines = (text: string): string[] =>
  text.split('\n').map((line, i, all) => {
    const end = i < all.length - 1 ? withoutLast(line, ' \t') : line;
    return i > 0 ? end.replace(/^[ \t]+/, '') : end;
  });
function inlines(tokens: readonly Token[], reading: Reading): Inline[] {
  const { paths } = reading;
  const out: Inline[] = [];
  // The reader cuts text at escapes and entities, and a path can go across the cuts.
  let pending = '';
  const flush = (): void => {
    say(out, paths.redact(pending));
    pending = '';
  };
  for (const token of tokens) {
    if (token.type === 'text') {
      const afterBreak = pending === '' && out.at(-1)?.kind === 'break';
      const [first = '', ...rest] = trimmedLines((token as Tokens.Text).text);
      pending += entities(afterBreak ? first.trimStart() : first);
      for (const line of rest) {
        flush();
        out.push({ kind: 'break', hard: false });
        pending = entities(line);
      }
      continue;
    }
    if (token.type === 'escape') {
      pending += (token as Tokens.Escape).text;
      continue;
    }
    flush();
    inlineToken(token, out, reading);
  }
  flush();
  return out;
}

const MARKS = { em: '*', strong: '**', del: '~~' } as const;

function inlineToken(token: Token, out: Inline[], reading: Reading): void {
  const { paths } = reading;
  switch (token.type) {
    case 'em':
    case 'strong':
    case 'del':
      out.push({ kind: 'span', mark: MARKS[token.type as keyof typeof MARKS], inside: inlines(token.tokens ?? [], reading) });
      return;
    case 'codespan':
      out.push({ kind: 'code', text: paths.redact((token as Tokens.Codespan).text) });
      return;
    case 'br':
      out.push({ kind: 'break', hard: true });
      return;
    case 'html':
      say(out, literalHtml(token.raw, paths));
      return;
    case 'image':
      say(out, pictureName(entities((token as Tokens.Image).href), ++reading.pictures, paths));
      return;
    case 'link': {
      const { href, title } = token as Tokens.Link;
      const inside = inlines(token.tokens ?? [], reading);
      const target = linkTarget(entities(href), paths);
      if ('to' in target) {
        out.push({ kind: 'link', to: target.to, title: paths.redact(entities(title ?? '')), inside });
        return;
      }
      for (const node of inside) {
        if (node.kind === 'text') say(out, node.text);
        else out.push(node);
      }
      say(out, ` (${target.text})`);
    }
  }
}

const ended = (text: string): string => (text === '' || text.endsWith('\n') ? text : `${text}\n`);

function block(token: Token, reading: Reading): Block | null {
  const { paths } = reading;
  switch (token.type) {
    case 'paragraph':
    case 'text':
      return { kind: token.type, inside: inlines(token.tokens ?? [], reading) };
    case 'heading':
      return { kind: 'heading', level: (token as Tokens.Heading).depth, inside: inlines(token.tokens ?? [], reading) };
    case 'code': {
      const { lang, text, codeBlockStyle } = token as Tokens.Code;
      // An unfinished fence is closed by ending its last line.
      return { kind: 'code', info: codeBlockStyle === 'indented' ? null : paths.redact(entities(lang ?? '')), text: ended(paths.redact(text)) };
    }
    case 'blockquote':
      return { kind: 'quote', inside: blocks(token.tokens ?? [], reading) };
    case 'list': {
      const { ordered, start, loose, items } = token as Tokens.List;
      return {
        kind: 'list',
        start: ordered ? Number(start) : null,
        loose,
        items: items.map((item) => ({ done: item.task ? item.checked === true : null, inside: blocks(item.tokens, reading) })),
      };
    }
    case 'table': {
      const { align, header, rows } = token as Tokens.Table;
      return { kind: 'table', align, rows: [header, ...rows].map((row) => row.map((cell) => inlines(cell.tokens, reading))) };
    }
    case 'html':
      return { kind: 'paragraph', inside: [{ kind: 'text', text: literalHtml(ended(token.raw), paths) }] };
    case 'hr':
      return { kind: 'rule' };
    default:
      return null;
  }
}

const blocks = (tokens: readonly Token[], reading: Reading): Block[] => tokens.map((token) => block(token, reading)).filter((b) => b !== null);

export function messageMarkdown(text: string, paths: Paths): string {
  const tokens = reader.lexer(text.replaceAll(KEPT, '\ufffd'));
  return trimEnd(written(blocks(tokens, { paths, pictures: 0 })).replaceAll(KEPT, '&'));
}
