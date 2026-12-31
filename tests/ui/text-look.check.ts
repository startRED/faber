import { colourCode } from '../../ui/code-colours.ts';
import { t, useLanguage } from '../../ui/i18n.ts';
import { copyAnswer, renderMarkdown } from '../../ui/markdown.tsx';
import { check, deepEqual, equal, ok } from './check.ts';

const drawn = (text: string) => { const root = document.createElement('div'); root.className = 'md'; renderMarkdown(root, text); return root; };
const parts = (language: string, text: string) => {
  const code = document.createElement('code');
  code.textContent = text;
  colourCode(code, language);
  equal(code.textContent, text, `${language}: the words never change`);
  return [...code.children].map((el) => `${el.className.slice(3)}:${el.textContent}`);
};
const until = async (seen: () => unknown) => { for (let i = 0; i < 300 && !seen(); i++) await new Promise((done) => setTimeout(done, 10)); ok(seen(), 'it drew in time'); };

check('text look: code has its colours, and what is not known stays plain', () => {
  deepEqual(parts('ts', "// a 'b'\nconst x = soma(1.5, 'oi // não'); /* fim"), ['c:// a \'b\'', 'k:const', 'f:soma', 'n:1.5', "s:'oi // não'", 'c:/* fim']);
  deepEqual(parts('rust', "fn a<'a>(x: &'a str) { let c = 'z'; }"), ['k:fn', 'k:let', "s:'z'"]);
  deepEqual(parts('bash', 'npm i a#b # note\necho "$HOME"'), ['c:# note', 'k:echo', 's:"$HOME"']);
  deepEqual(parts('sql', 'SELECT id FROM t -- x'), ['k:SELECT', 'k:FROM', 'c:-- x']);
  deepEqual(parts('html', '<a href="x">oi</a><!-- c -->'), ['k:<a', 'n:href', 's:"x"', 'k:>', 'k:</a', 'k:>', 'c:<!-- c -->']);
  deepEqual(parts('diff', '--- a\n+++ b\n@@ -1 +1 @@\n-old\n+new\n same'), ['at:@@ -1 +1 @@\n', 'del:-old\n', 'add:+new\n']);
  deepEqual(parts('klingon', 'if x = 1'), []);
  deepEqual(parts('ts', `const a = 1;${' '.repeat(21_000)}`), [], 'a very long listing stays plain');
  const began = performance.now();
  parts('html', 'a'.repeat(20_000));
  ok(performance.now() - began < 100, 'one long word costs one reading');
  const block = drawn('```ts\nconst a = "<b>x</b>"\n```');
  equal(block.querySelector('.tk-s')!.textContent, '"<b>x</b>"');
  equal(block.querySelector('b'), null);
});

check('text look: a block that grows keeps its words while its colours change', () => {
  const root = document.createElement('div');
  const whole = 'Veja:\n\n```js\nconst a = "texto"; // fim\nfunction b() { return 2 }\n```\n\nPronto.';
  for (let i = 1; i <= whole.length; i++) renderMarkdown(root, whole.slice(0, i));
  equal(root.querySelector('code')!.innerHTML, drawn(whole).querySelector('code')!.innerHTML);
  equal(root.lastElementChild!.textContent, 'Pronto.');
});

check('text look: lines written one under the other stay so, and prose cut at the width of a terminal flows', () => {
  const list = drawn('Oi!\n\nBanana\n**Maçã** & `uva`\nPera');
  equal(list.querySelectorAll('br').length, 2);
  equal(list.lastElementChild!.innerHTML.replaceAll('\n', ''), 'Banana<br><strong>Maçã</strong> &amp; <code>uva</code><br>Pera');
  const line = 'This line was cut by hand near the width of a terminal, as some do,';
  equal(drawn(`${line}\n${line}\nand it ends.`).querySelector('br'), null);
  equal(drawn('One  \nTwo\nThree').querySelectorAll('br').length, 2, 'a break written as one is not doubled');
  equal(drawn('A <span\ntitle="x">word</span>\nhere').querySelector('br'), null, 'a reply in HTML breaks its own lines');
  const page = document.createElement('div');
  renderMarkdown(page, 'A document\ncut anywhere.', undefined, undefined, 'README.md');
  equal(page.querySelector('br'), null);
  const began = performance.now();
  drawn(`${'< a\n'.repeat(4_000)}`);
  ok(performance.now() - began < 1500, 'a long list costs one reading');
});

check('text look: a notice as GitHub writes it has its name and colour, and a quote stays a quote', () => {
  useLanguage('en');
  const root = drawn('> [!WARNING]\n> Do not **close** it.\n\n> [!NOTE] In one line\n\n> [!OTHER] x\n\n> Just a quote');
  const [warning, note, other, quote] = root.querySelectorAll('blockquote');
  equal(warning!.className, 'md-alert md-alert-warning');
  equal(warning!.textContent!.replace(/\s+/g, ' ').trim(), `${t('md.warning')} Do not close it.`.replace(' Do', 'Do').replace('Warning', 'Warning '));
  equal(note!.querySelector('.md-alert-name')!.textContent, t('md.note'));
  ok(note!.textContent!.includes('In one line') && !note!.textContent!.includes('[!'));
  equal(other!.className, '');
  equal(quote!.className, '');
});

check('text look: a formula is drawn, money is not a formula, and one that cannot be read stays as written', async () => {
  const root = drawn('Energia $E = mc^2$ e \\(a_1\\), com $x$ e $2x + 3 = R$.\n\n$$\n\\frac{a}{b} = \\sqrt{x^2 + 1}\n$$\n\n\\[ \\sum_{i=1}^n i \\]\n\n```math\n\\alpha\n```\n\nErrada: $\\nada{$');
  document.body.append(root);
  try {
    await until(() => root.querySelectorAll('math').length >= 7);
    equal(root.querySelectorAll('.math-block math').length, 3);
    ok(root.querySelector('mfrac') && root.querySelector('msqrt') && root.querySelector('msup'));
    ok(root.lastElementChild!.textContent!.includes('\\nada{'), root.lastElementChild!.textContent!);
    equal(root.querySelector('[style], script, a'), null);
  } finally { root.remove(); }
  for (const money of ['Custa R$ 10 ou R$ 200 por mês.', 'De US$5 a US$10', 'It costs $5 or $10 a month.', '$5 and 6$', 'Use $HOME and $PATH', 'echo $a/$b', 'Budget: $5/day or R$ 10/day.', 'Um $5/mês ou US$ 10', '$5 = R$ 27']) {
    const plain = drawn(money);
    equal(plain.querySelector('code, math'), null, money);
    equal(plain.textContent!.trim(), money);
  }
});

check('text look: a table keeps the side each column asks for, and lines drawn with characters meet', () => {
  const root = drawn('| a | b | c |\n|---|---:|:---:|\n| 1 | 2 | 3 |\n\n```\n┌──┐\n│ a│\n└──┘\n```');
  document.body.append(root);
  try {
    deepEqual([...root.querySelectorAll('td')].map((cell) => getComputedStyle(cell).textAlign), ['left', 'right', 'center']);
    const code = root.querySelector('.cb-drawn pre')!;
    ok(parseFloat(getComputedStyle(code).lineHeight) <= parseFloat(getComputedStyle(code).fontSize) * 1.25);
  } finally { root.remove(); }
});

check('text look: copying an answer gives its words, with no colour and no mark', async () => {
  const saved = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  let words = '';
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { write: async ([item]: ClipboardItem[]) => { words = await (await item!.getType('text/plain')).text(); }, writeText: async (text: string) => { words = text; } } });
  try {
    await copyAnswer('Veja $x^2$:\n\n```js\nconst a = 1\n```');
    equal(words, 'Veja x^2:\n\nconst a = 1');
  } finally { if (saved) Object.defineProperty(navigator, 'clipboard', saved); else delete (navigator as { clipboard?: unknown }).clipboard; }
});
