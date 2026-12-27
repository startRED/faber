// Formulas in a reply: `$x^2$`, `\(x^2\)`, `$$...$$`, `\[...\]` and a `math` fence, drawn as MathML, which the window draws
// itself with no fonts of its own. The reader of formulas loads with the first one, so a conversation without any pays nothing.
import type { TokenizerAndRendererExtension } from 'marked';

const escaped = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const written = (tex: string, block: boolean) => block ? `<pre><code class="language-math">${escaped(tex)}</code></pre>` : `<code class="language-math">${escaped(tex)}</code>`;

// Money is not a formula: `R$ 10`, `US$5 or $10`. A dollar opens one only when no letter stands before it, no space after it
// and what it holds has a sign of math, or is one letter.
const INLINE = /^\$(?!\s)((?:\\[^\n]|[^\\$\n]){1,300}?)(?<!\s)\$(?![\d\w])/;
// `$5/day or R$ 10`: an amount with words after it, or one that ends at the sign of the next price.
const MONEY = /^\d[^\\^_={}]*?(?<=[\s/])[A-Za-z]{3}/;
const NEXT_PRICE = /(?:^|[^\w\\])[A-Z]{1,3}$/;
const price = (tex: string, after: string) => /^\d/.test(tex) && (MONEY.test(tex) && !/[\\^_={}]/.test(tex) || NEXT_PRICE.test(tex) && /^\s*\d/.test(after));
const SIGNS = /[\\^_={}<>+*/|]|^[A-Za-z](?:'|\([a-z]\))?$/;
export const formulas: TokenizerAndRendererExtension[] = [
  {
    name: 'mathBlock', level: 'block',
    start: (src) => /(?:^|\n) {0,3}(?:\$\$|\\\[)/.exec(src)?.index,
    tokenizer(src) {
      const found = /^ {0,3}(?:\$\$([\s\S]{1,4000}?)\$\$|\\\[([\s\S]{1,4000}?)\\\])[ \t]*(?:\n|$)/.exec(src);
      const tex = (found?.[1] ?? found?.[2])?.trim();
      return tex ? { type: 'mathBlock', raw: found![0], text: tex } : undefined;
    },
    renderer: (token) => written(token.text as string, true),
  },
  {
    name: 'mathInline', level: 'inline',
    start: (src) => { const found = /(?:^|[^\w$\\])\$(?![\s$])|\\\(/.exec(src); return found ? found.index + found[0].length - (found[0].endsWith('(') ? 2 : 1) : undefined; },
    tokenizer(src) {
      const dollars = INLINE.exec(src);
      const found = dollars && SIGNS.test(dollars[1]!) && !price(dollars[1]!, src.slice(dollars[0].length, dollars[0].length + 8)) ? dollars : /^\\\(([^\n]{1,300}?)\\\)/.exec(src);
      return found ? { type: 'mathInline', raw: found[0], text: found[1]!.trim() } : undefined;
    },
    renderer: (token) => written(token.text as string, false),
  },
];

let reader: typeof import('temml').default | undefined;
let loading: Promise<unknown> | undefined;

/** Draws every formula under `root`; one it cannot read stays as it was written. `safe` is the reply's own sanitiser. */
export function drawFormulas(root: ParentNode, safe: (markup: string) => string): void {
  const all = [...root.querySelectorAll<HTMLElement>('code.language-math')];
  if (!all.length) return;
  if (!reader) {
    loading ??= import('temml').then((found) => { reader = found.default; }, () => { loading = undefined; });
    void loading.then(() => { if (reader) for (const code of all) if (code.isConnected) draw(code, safe); });
    return;
  }
  for (const code of all) draw(code, safe);
}

function draw(code: HTMLElement, safe: (markup: string) => string) {
  const block = code.closest('.codeblock') ?? (code.parentElement?.localName === 'pre' ? code.parentElement : null);
  try {
    const box = document.createElement(block ? 'div' : 'span');
    box.className = block ? 'math math-block' : 'math';
    box.innerHTML = safe(reader!.renderToString(code.textContent!, { displayMode: !!block, throwOnError: true, trust: false, maxExpand: 200, maxSize: [20, 200] }));
    if (box.querySelector('math')) (block ?? code).replaceWith(box);
  } catch { /* It stays as written. */ }
}
