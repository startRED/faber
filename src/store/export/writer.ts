// A message's own small tree of Markdown, written back as text. Every sign that means something to Markdown is escaped, so
// what was plain text stays plain text; the spacing is the one the exported files always had.
import { isAlphanumeric } from '../../lib/text.ts';

export type Inline =
  | { kind: 'text'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'break'; hard: boolean }
  | { kind: 'span'; mark: '*' | '**' | '~~'; inside: Inline[] }
  | { kind: 'link'; to: string; title: string; inside: Inline[] };
export interface Item {
  /** The box of a task, or null in an ordinary list. */
  done: boolean | null;
  inside: Block[];
}
export type Block =
  | { kind: 'text' | 'paragraph'; inside: Inline[] }
  | { kind: 'heading'; level: number; inside: Inline[] }
  /** `info` is null for a block made by indentation. */
  | { kind: 'code'; info: string | null; text: string }
  | { kind: 'quote'; inside: Block[] }
  | { kind: 'list'; start: number | null; loose: boolean; items: Item[] }
  | { kind: 'table'; align: ('left' | 'center' | 'right' | null)[]; rows: Inline[][][] }
  | { kind: 'rule' };

/** The page so far. A line's prefix is written with the line, so leaving a list changes only the lines after it. */
interface Page {
  text: string;
  prefix: string;
  lineStart: boolean;
  newlines: number;
  /** How many line ends must stand before the next block. */
  gap: number;
}

function put(page: Page, text: string): void {
  for (const part of text.match(/[^\n]*\n|[^\n]+/g) ?? []) {
    page.text += (page.lineStart ? page.prefix : '') + part;
    page.lineStart = part.endsWith('\n');
    if (part !== '\n') page.newlines = 0;
    if (page.lineStart) page.newlines++;
  }
}
function separate(page: Page, lines: number): void {
  while (page.newlines < lines) put(page, '\n');
  page.gap = 0;
}

// ---- Inside a line ----

interface Around {
  heading: boolean;
  table: boolean;
  /** The sign of the emphasis this text is in. */
  emphasis: string;
}

/** A place where `_` can open or close: anything but a letter or a digit. */
const edge = (c: string | undefined): boolean => c === undefined || c === '' || /[\p{White_Space}\p{P}\p{S}]/u.test(c);
const firstOf = (next: Inline | undefined): string | undefined => (next?.kind === 'text' ? Array.from(next.text.slice(0, 2))[0] : undefined);
const lastOf = (text: string): string | undefined => Array.from(text.slice(-2)).at(-1);

function escaped(page: Page, text: string, atStart: boolean, next: Inline | undefined, around: Around): string {
  const lineStart = atStart || page.lineStart || page.text === '';
  const second = text[1];
  const marker = lineStart && (second === undefined ? !next || next.kind === 'break' : /[\s=+-]/.test(second));
  const digits = /^\d*/.exec(text)?.[0].length ?? 0;
  const sign = (c: string, i: number): string => {
    if (c === '\n') return '&#10;';
    if (c === '\r') return '&#13;';
    if (c === '&') return '&amp;';
    if (c === ' ' || c === '\t') return i === 0 && lineStart ? (c === ' ' ? '&#32;' : '&#9;') : c;
    const meant =
      '*[]`<~|'.includes(c) ||
      (c === '\\' && /^(?:[!-/:-@[-`{-~]|$)/.test(text.slice(i + 1, i + 2))) ||
      (c === '>' && i === 0) ||
      (c === '^' && !isAlphanumeric(lastOf(text.slice(0, i)) ?? '')) ||
      (c === '_' && !(isAlphanumeric(lastOf(text.slice(0, i)) ?? '') && isAlphanumeric(Array.from(text.slice(i + 1, i + 3))[0] ?? ''))) ||
      (c === '#' && (i === 0 || around.heading)) ||
      ('-+='.includes(c) && i === 0 && marker) ||
      ('.)'.includes(c) && i > 0 && i === digits) ||
      (c === '!' && i + 1 === text.length && next?.kind === 'link');
    return meant ? `\\${c}` : c;
  };
  return text.replace(/[\n\r& \t*[\]`<~|\\>^_#+=.)!-]/g, sign);
}

const longestRun = (text: string, sign: string): number => {
  let longest = 0;
  let run = 0;
  for (const c of text) longest = Math.max(longest, (run = c === sign ? run + 1 : 0));
  return longest;
};

function codeSpan(text: string, table: boolean): string {
  const said = table ? text.replaceAll('|', '\\|') : text;
  if (/^ *$/.test(said)) return `\`${said}\``;
  const ticks = '`'.repeat(longestRun(said, '`') + 1);
  const space = /^`|`$|^ .* $/s.test(said) ? ' ' : '';
  return ticks + space + said + space + ticks;
}

/** An address needs `<…>` when a space or an odd parenthesis would end it early. */
function bracketed(to: string): boolean {
  let depth = 0;
  for (const c of to) {
    if (c === ' ') return true;
    if (c === '(') depth++;
    if (c === ')') depth--;
    if (depth < 0 || depth > 3) return true;
  }
  return depth !== 0;
}
const ADDRESS_SIGNS: Record<string, string> = { '&': '&amp;', '\n': '&#10;', '\r': '&#13;' };
function linkEnd(to: string, title: string): string {
  const address = to.replace(/[&\n\r\\<>]/g, (c) => ADDRESS_SIGNS[c] ?? `\\${c}`);
  const named = title === '' ? '' : ` "${title.replace(/[&"\\]/g, (c) => (c === '&' ? '&amp;' : `\\${c}`))}"`;
  return `](${bracketed(to) ? `<${address}>` : address}${named})`;
}

/** `*`, or `_` where a second `*` would join the one it stands beside. */
function markOf(page: Page, mark: string, before: Inline | undefined, next: Inline | undefined, around: Around): string {
  if (mark === '~~') return mark;
  const joined = (before?.kind === 'span' && page.text.endsWith('*')) || (mark === '*' && around.emphasis === mark);
  return joined && edge(lastOf(page.text)) && edge(firstOf(next)) ? '_'.repeat(mark.length) : mark;
}

function inline(page: Page, nodes: readonly Inline[], around: Around, atStart = true): void {
  nodes.forEach((node, i) => {
    const next = nodes[i + 1];
    switch (node.kind) {
      case 'text':
        return put(page, escaped(page, node.text, atStart && i === 0, next, around));
      case 'code':
        return put(page, codeSpan(node.text, around.table));
      case 'break':
        return put(page, node.hard ? '  \n' : '\n');
      case 'span': {
        const mark = markOf(page, node.mark, nodes[i - 1], next, around);
        put(page, mark);
        inline(page, node.inside, node.mark === '*' ? { ...around, emphasis: mark } : around);
        return put(page, mark);
      }
      case 'link':
        put(page, '[');
        inline(page, node.inside, around);
        return put(page, linkEnd(node.to, node.title));
    }
  });
}

// ---- Blocks ----

interface Place {
  /** Directly inside an item of a list without blank lines between its items. */
  tight: boolean;
  nested: boolean;
  /** The signs of the lists without numbers around this place, the nearest one last. */
  bullets: readonly string[];
}
/** What stands before a block: `start` when nothing of the item was written yet. */
interface Before {
  block: Block | undefined;
  start: boolean;
  /** The sign the list right before this one used, so that the two stay two. */
  sign: string;
}

const plain: Around = { heading: false, table: false, emphasis: '' };
const absorbs = (block: Block): boolean => block.kind === 'paragraph' || block.kind === 'table' || (block.kind === 'code' && block.info === null);

function spaceBefore(page: Page, block: Block, before: Block | undefined, place: Place): void {
  if (before?.kind === 'text') page.gap = Math.max(page.gap, 1);
  if (place.tight) page.gap = Math.min(page.gap, 1);
  if (before?.kind === 'quote' && block.kind === 'quote') page.gap = 2;
  else if (before?.kind === 'quote' && place.tight) {
    // The quote is closed by its own empty line: a blank one would spread the whole list.
    separate(page, 1);
    page.text += `${page.prefix} >\n`;
    page.gap = 1;
  }
  if ((before?.kind === 'table' || before?.kind === 'list') && absorbs(block)) page.gap = 2;
  separate(page, page.gap);
}

function table(page: Page, { align, rows }: Extract<Block, { kind: 'table' }>): void {
  const length = (cell: Inline[]): number =>
    cell.reduce((sum, node) => sum + ('inside' in node ? length(node.inside) : node.kind === 'text' ? Array.from(node.text).length : node.kind === 'code' ? Array.from(node.text).length + 2 : 0), 0);
  rows.forEach((row, i) => {
    separate(page, i ? 1 : 0);
    for (const cell of row) {
      put(page, '|');
      inline(page, cell, { ...plain, table: true });
    }
    put(page, '|');
    if (i) return;
    const line = row.map((cell, column) => {
      const side = align[column];
      const dashes = '-'.repeat(Math.max(length(cell), side === 'center' ? 3 : side ? 2 : 1));
      return (side === 'left' || side === 'center' ? ':' : dashes[0]) + dashes.slice(1, -1) + (dashes.length < 2 ? '' : side === 'right' || side === 'center' ? ':' : '-');
    });
    put(page, `\n|${line.join('|')}|`);
  });
  page.gap = 2;
}

function code(page: Page, { info, text }: Extract<Block, { kind: 'code' }>, start: boolean): void {
  if (!start && page.newlines === 0) put(page, '\n');
  if (info === null) {
    if (start) put(page, '    ');
    const outer = page.prefix;
    page.prefix += '    ';
    put(page, text);
    page.prefix = outer;
  } else {
    const sign = info.includes('`') ? '~' : '`';
    const fence = sign.repeat(Math.max(3, longestRun(text, sign) + 1));
    put(page, `${fence}${info.replaceAll('&', '&amp;').replaceAll('\\', '\\\\')}\n`);
    put(page, text);
    put(page, fence);
  }
  page.gap = 2;
}

function items(page: Page, list: Extract<Block, { kind: 'list' }>, sign: string, wide: boolean, place: Place): void {
  const tight = !list.loose && list.items.some((item) => item.done !== null || item.inside.some((b) => b.kind === 'text'));
  const marker = `${wide ? '   ' : ''}${list.start ?? ''}${sign}${wide ? '    ' : ' '}`;
  const outer = page.prefix;
  list.items.forEach((item, i) => {
    if (i) separate(page, tight ? 1 : 2);
    put(page, marker + (item.done === null ? '' : item.done ? '[x] ' : '[ ] '));
    page.prefix = outer + ' '.repeat(marker.length);
    blocks(page, item.inside, { tight, nested: true, bullets: list.start === null ? [...place.bullets, sign] : place.bullets }, item.done === null);
    page.prefix = outer;
    page.gap = Math.max(page.gap, 1);
  });
  if (!place.nested) page.gap = 2;
}

function write(page: Page, block: Block, before: Before, next: Block | undefined, place: Place): string {
  switch (block.kind) {
    case 'text':
    case 'paragraph':
      inline(page, block.inside, plain, before.start || page.lineStart);
      if (block.kind === 'paragraph') page.gap = 2;
      return '';
    case 'heading': {
      const under = block.inside.some((node) => node.kind === 'break');
      if (!under) put(page, `${'#'.repeat(block.level)} `);
      inline(page, block.inside, { ...plain, heading: true });
      if (under) put(page, block.level === 1 ? '\n===' : '\n---');
      page.gap = 2;
      return '';
    }
    case 'code':
      code(page, block, before.start);
      return '';
    case 'quote': {
      if (!before.start && page.newlines === 0) put(page, '\n');
      put(page, before.start ? '> ' : ' > ');
      page.gap = before.start ? 0 : 1;
      const outer = page.prefix;
      page.prefix += ' > ';
      blocks(page, block.inside, { ...place, tight: false }, false);
      page.prefix = outer;
      page.gap = 2;
      return '';
    }
    case 'list': {
      const [usual, other] = block.start === null ? ['-', '*'] : ['.', ')'];
      const taken = before.sign === usual || (before.start && block.start === null && place.bullets.at(-1) === usual);
      const sign = (taken ? other : usual) as string;
      items(page, block, sign, next?.kind === 'code' && next.info === null, place);
      return sign;
    }
    case 'table':
      table(page, block);
      return '';
    case 'rule':
      put(page, before.block?.kind === 'text' || (before.start && place.bullets.includes('-')) ? '***' : '---');
      page.gap = 2;
      return '';
  }
}

function blocks(page: Page, all: readonly Block[], place: Place, start: boolean): void {
  let sign = '';
  all.forEach((block, i) => {
    const before = all[i - 1];
    if (i) spaceBefore(page, block, before, place);
    else separate(page, page.gap);
    sign = write(page, block, { block: before, start: start && i === 0, sign }, all[i + 1], place);
  });
}

export function written(all: readonly Block[]): string {
  const page: Page = { text: '', prefix: '', lineStart: false, newlines: 0, gap: 0 };
  blocks(page, all, { tight: false, nested: false, bullets: [] }, false);
  return page.text;
}
