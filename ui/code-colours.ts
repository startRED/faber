// The colours of a code block in a reply: comments, words in quotes, numbers and the language's own words, enough to read it
// by eye. One small reader for every language instead of a grammar for each; what it does not know stays plain.

const words = (text: string) => new Set(text.split(' '));
const C = 'if else for while do switch case default break continue return new this null true false class struct enum interface static public private protected const void try catch finally throw import';
const JS = words(`${C} async await function let var of in typeof instanceof extends implements export from as type undefined super yield delete readonly keyof satisfies`);
const CLIKE = words(`${C} async await using namespace package override virtual abstract final int float double bool boolean char string byte long short unsigned func fun fn let var val mut pub impl trait match mod use where self Self nil defer go chan map range select guard extension protocol extends implements throws include define ifdef endif nullptr auto template typename operator sizeof in is as out ref when object companion data sealed foreach echo function fallthrough init`);
const PY = words('and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield match case self end then do begin rescue ensure module require unless until puts elsif nil true false local function echo fi done esac export set param foreach');
const SQL = words('select from where insert into values update set delete create table drop alter add index view join left right inner outer on as and or not null is in like order by group having limit offset union all distinct primary key foreign references default case when then else end exists between asc desc with begin commit rollback integer text varchar boolean timestamp');

/** `char`: a single quote holds one character, so the `'a` of a Rust lifetime opens nothing. */
type Family = { comment: string; words: Set<string>; fold?: boolean; char?: boolean };
const SLASH = '\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?(?:\\*\\/|$)';
const HASH = '(?<![^\\s;(])#[^\\n]*';
const FAMILIES: [RegExp, Family][] = [
  [/^(?:js|jsx|mjs|cjs|ts|tsx|javascript|typescript|json|jsonc|json5)$/, { comment: SLASH, words: JS }],
  [/^(?:c|h|cc|cpp|c\+\+|hpp|cs|csharp|c#|java|kt|kotlin|swift|go|rs|rust|scala|zig|glsl|hlsl|wgsl|proto)$/, { comment: SLASH, words: CLIKE, char: true }],
  [/^(?:php|dart)$/, { comment: SLASH, words: CLIKE }],
  [/^(?:css|scss|less)$/, { comment: SLASH, words: words('important') }],
  [/^(?:py|python|rb|ruby|sh|bash|zsh|shell|console|ps1|powershell|pwsh|yaml|yml|toml|ini|conf|env|dockerfile|make|makefile|r|perl|elixir|gdscript|gd)$/, { comment: HASH, words: PY }],
  [/^(?:lua|luau|haskell|hs)$/, { comment: '--(?:\\[\\[[\\s\\S]*?(?:\\]\\]|$)|[^\\n]*)', words: words('and break do else elseif end false for function if in local nil not or repeat return then true until while continue type export self') }],
  [/^(?:sql|mysql|postgres|postgresql|sqlite)$/, { comment: '--[^\\n]*|\\/\\*[\\s\\S]*?(?:\\*\\/|$)', words: SQL, fold: true }],
];
const MARKUP = /^(?:html|xml|svg|vue|svelte|xaml)$/;
/** Longer than this stays plain: a listing, not something to read, and each colour is a node. */
const LIMIT = 20_000;

const DOUBLE = '"(?:\\\\.|[^"\\\\\\n])*"?|`(?:\\\\.|[^`\\\\])*`?|';
const SINGLE = "'(?:\\\\.|[^'\\\\\\n])*'?";
const CHARACTER = "'(?:\\\\[^\\n]{1,8}?|[^'\\\\\\n])'";
const readers = new Map<Family, RegExp>();
const reader = (family: Family) => {
  let found = readers.get(family);
  if (!found) readers.set(family, found = new RegExp(`(?<c>${family.comment})|(?<s>${DOUBLE}${family.char ? CHARACTER : SINGLE})|(?<n>(?<![\\w$#.-])-?(?:0x[\\da-f]+|\\d[\\d_]*(?:\\.\\d+)?(?:e[+-]?\\d+)?)[a-z%]*\\b)|(?<w>[A-Za-z_$][\\w$]*)`, 'gi'));
  return found;
};
const TAGS = /(?<c><!--[\s\S]*?(?:-->|$))|(?<k><\/?[A-Za-z][\w:.-]*|\/?>)|(?<n>(?<![\w:@.-])[\w:@.-]+)(?==["'])|(?<s>(?<==)(?:"[^"]*"?|'[^']*'?))/g;

/** Writes `code`'s own text again with its parts marked (`tk-c` comment, `tk-s` text, `tk-n` number, `tk-k` word, `tk-f`
 * call; in a diff `tk-add`, `tk-del`, `tk-at`). The text itself never changes, so copying it gives the same words. */
export function colourCode(code: HTMLElement, language: string, limit = LIMIT): void {
  const text = code.textContent ?? '';
  const name = language.toLowerCase();
  if (!text || text.length > limit) return;
  const out = document.createDocumentFragment();
  let at = 0;
  const mark = (from: number, to: number, kind: string) => {
    if (from > at) out.append(text.slice(at, from));
    const span = document.createElement('span');
    span.className = `tk-${kind}`;
    span.textContent = text.slice(from, to);
    out.append(span);
    at = to;
  };
  if (name === 'diff' || name === 'patch') {
    for (const line of text.matchAll(/^(?:([+])|([-])|(@@)).*\n?/gm)) {
      if (/^(?:\+\+\+|---) /.test(line[0])) continue;
      mark(line.index, line.index + line[0].length, line[1] ? 'add' : line[2] ? 'del' : 'at');
    }
  } else if (MARKUP.test(name)) {
    for (const found of text.matchAll(TAGS)) {
      const [kind] = Object.entries(found.groups!).find(([, value]) => value !== undefined)!;
      mark(found.index, found.index + found[0].length, kind);
    }
  } else {
    const family = FAMILIES.find(([names]) => names.test(name))?.[1];
    if (!family) return;
    for (const found of text.matchAll(reader(family))) {
      const { c, s, n, w } = found.groups!;
      const end = found.index + found[0].length;
      const kind = c !== undefined ? 'c' : s !== undefined ? 's' : n !== undefined ? 'n'
        : family.words.has(family.fold ? w!.toLowerCase() : w!) ? 'k' : text[end] === '(' ? 'f' : undefined;
      if (kind) mark(found.index, end, kind);
    }
  }
  if (!at) return;
  if (at < text.length) out.append(text.slice(at));
  code.replaceChildren(out);
}

/** A file is opened to be read, so more of it is coloured than of a block in a reply. */
const FILE_LIMIT = 60_000;
/** The same colours for a file shown line by line: what each line holds, or nothing when it stays plain. */
export function colouredLines(text: string, path: string): Node[][] | undefined {
  const code = document.createElement('code');
  code.textContent = text;
  colourCode(code, /\.([^./]+)$/.exec(path)?.[1] ?? '', FILE_LIMIT);
  if (!code.firstElementChild) return undefined;
  const lines: Node[][] = [[]];
  // A comment or a text of many lines is cut at each line's end, and each piece keeps its colour.
  for (const node of [...code.childNodes]) for (const [n, piece] of (node.textContent ?? '').split('\n').entries()) {
    if (n > 0) lines.push([]);
    if (!piece) continue;
    const held = node.cloneNode(false);
    held.textContent = piece;
    lines.at(-1)!.push(held);
  }
  return lines;
}
