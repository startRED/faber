import { createComponent, createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { Thread } from '../../ui/Thread.tsx';
import type { Message } from '../../ui/api.ts';
import { lang, useLanguage } from '../../ui/i18n.ts';
import { check, equal, ok } from './check.ts';

check('review 1: every block of a tool-free or legacy multi-block answer stays prominent', () => {
  const root = document.createElement('div');
  document.body.append(root);
  const text = '🔎 Explanation.\n\nFirst result.\n\nSecond result.';
  const [message, setMessage] = createSignal<Message>({ id: 'review', role: 'assistant', at: 0, status: 'done', text,
    textBreaks: ['🔎 Explanation.\n\n'.length, '🔎 Explanation.\n\nFirst result.\n\n'.length] });
  const dispose = render(() => createComponent(Thread, { get messages() { return [message()]; }, from: 0,
    conversationId: 'review', options: [], onBranch: () => {} }), root);
  try {
    for (const tools of [undefined, [{ id: 'tool', name: 'Bash', input: 'check', ok: true }]]) {
      setMessage({ ...message(), tools });
      const answer = root.querySelector('.ai > .md')!.textContent!;
      for (const block of ['🔎 Explanation.', 'First result.', 'Second result.']) ok(answer.includes(block), `${block} must remain visible`);
      if (!tools) equal(root.querySelector('.steps'), null, 'text blocks alone are not work steps');
    }
    setMessage({ ...message(), activityEnd: '🔎 Explanation.'.length });
    const answer = [...root.querySelectorAll('.ai > .md')].map((part) => part.textContent).join('');
    ok(answer.includes('First result.') && answer.includes('Second result.'), 'all final blocks after the last tool stay visible');
    ok(answer.includes('Explanation.'), 'the words before the step remain visible');
    for (const end of ['🔎 Explanation.'.length, -1, 9999]) {
      setMessage({ ...message(), text: '🔎 Explanation.', activityEnd: end });
      ok(root.querySelector('.ai > .md')!.textContent!.includes('🔎 Explanation.'), 'tool-terminated turns and invalid boundaries keep the text');
    }
  } finally { dispose(); root.remove(); }
});

check('review 6: current activity is a polite atomic status outside any busy ancestor', () => {
  useLanguage('en');
  const root = document.createElement('div');
  document.body.append(root);
  const [message, setMessage] = createSignal<Message>({ id: 'review', role: 'assistant', at: 0, status: 'streaming', text: '',
    tools: [] });
  const dispose = render(() => createComponent(Thread, { get messages() { return [message()]; }, from: 0,
    conversationId: 'review', options: [], onBranch: () => {} }), root);
  try {
    const status = root.querySelector<HTMLElement>('.activity-latest')!;
    equal(status.getAttribute('role'), 'status');
    equal(status.getAttribute('aria-live'), 'polite');
    equal(status.getAttribute('aria-atomic'), 'true');
    equal(status.closest('[aria-busy="true"]'), null);
    setMessage({ ...message(), thinking: '**First**\n\nDetails\n\n**Latest headline**', tools: [{ id: 'read', name: 'Read', input: { file_path: 'a.ts' }, ok: true }] });
    equal(root.querySelector('.activity-latest')?.textContent, 'Thinking… Latest headline');
    setMessage({ ...message(), now: 'Checking the result' });
    equal(root.querySelector('.activity-latest')?.textContent, 'Checking the result');
    setMessage({ ...message(), now: '   ', thinking: undefined });
    equal(root.querySelector('.activity-latest')?.textContent, 'Thinking…');
    setMessage({ ...message(), tools: [{ id: 'second', name: 'Bash', input: { command: 'check two' } }] });
    equal(root.querySelector('.activity-latest'), null, 'the running step itself replaces the status');
    ok(root.querySelector('.step')?.textContent?.includes('check two'), 'the running step remains visible');
  } finally { dispose(); root.remove(); }
});

/** Clicks Copy on an answer and gives what reached the clipboard: both versions, or the plain words of the fallback. */
async function copyOf(text: string, refuse = false, more: Partial<Message> = {}) {
  const root = document.createElement('div');
  document.body.append(root);
  const before = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  const got: { html?: string; plain?: string; fallback?: string } = {};
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
    write: async ([item]: ClipboardItem[]) => {
      if (refuse) throw new DOMException('no', 'NotAllowedError');
      got.html = await (await item!.getType('text/html')).text();
      got.plain = await (await item!.getType('text/plain')).text();
    },
    writeText: async (value: string) => { got.fallback = value; },
  } });
  const dispose = render(() => createComponent(Thread, { messages: [{ id: 'review', role: 'assistant', at: 0, status: 'done', text,
    tools: [{ id: 'tool', name: 'Bash', input: 'check', ok: true }], ...more }], from: 0, conversationId: 'review', options: [], onBranch: () => {} }), root);
  try {
    root.querySelector<HTMLButtonElement>('.answer-header-actions button')!.click();
    for (let i = 0; i < 50 && got.plain === undefined && got.fallback === undefined; i++) await new Promise((resolve) => setTimeout(resolve, 10));
    return got;
  } finally {
    if (before) Object.defineProperty(navigator, 'clipboard', before); else delete (navigator as { clipboard?: unknown }).clipboard;
    dispose();
    root.remove();
  }
}

check('review 7: Copy writes every generated block as clean words, and the words before steps, with the code exactly as it is', async () => {
  const text = 'Explanation.\n\n```js\nconst  answer = "**42**";\n\n\treturn 1;\n```\n\nAll done.';
  const { plain, html } = await copyOf(text, false, { textBreaks: [text.indexOf('All done.')] });
  equal(plain, 'Explanation.\n\nconst  answer = "**42**";\n\n\treturn 1;\n\nAll done.');
  ok(html!.includes('<pre><code>const  answer = "**42**";\n\n\treturn 1;\n</code></pre>'), html);
});

check('copy an answer: a document keeps its headings, bold and tables, and a chat app gets words without the marks', async () => {
  const text = [
    '### Price list for the shop', 'A **bold** word, `src/app.ts:4`, [the site](https://example.com/a) and <https://example.com/b>.',
    '- one\n  1. inner\n- two', '3. three\n4. four', '- [x] paid\n- [ ] sent', '| Item | Price |\n| --- | ---: |\n| Tea | **2** |\n| Milk<br>fresh | 3 |',
    '![a cat](https://example.com/cat.png)', '> said\n\n---\n\nEnd  \nof it.',
  ].join('\n\n');
  const { html, plain } = await copyOf(text);
  equal(plain, [
    'Price list for the shop', 'A bold word, src/app.ts:4, the site (https://example.com/a) and https://example.com/b.',
    '- one\n  1. inner\n- two', '3. three\n4. four', '- ☑ paid\n- ☐ sent', 'Item\tPrice\nTea\t2\nMilk fresh\t3', 'a cat', 'said', 'End\nof it.',
  ].join('\n\n'));
  const page = new DOMParser().parseFromString(html!, 'text/html');
  equal(page.querySelector('h3')!.innerHTML, 'Price list for the shop', 'the quieter last words of a heading are a look, not part of the text');
  equal(page.querySelector('strong')!.textContent, 'bold');
  equal([...page.querySelectorAll('table tr')].length, 3);
  equal(page.querySelector('ol[start]')!.getAttribute('start'), '3');
  equal([...page.querySelectorAll('a')].map((a) => a.getAttribute('href')).join(), 'https://example.com/a,https://example.com/b', 'a file inside this PC is words, a page stays a link');
  equal(page.querySelector('[class], [data-file], button, input, img, svg'), null, 'nothing of Faber and no picture from the web');
});

check('copy an answer: what could run or load somewhere else never reaches the clipboard', async () => {
  const { html, plain } = await copyOf('Hi <b onclick="alert(1)" style="background:url(https://x.example/a)">you</b><script>alert(2)</script>\n\n<video src="https://x.example/v.mp4"></video><table background="https://x.example/b.png"><tr><td>cell</td></tr></table>\n\n[bad](javascript:alert(3)) [top](#top)');
  ok(!/script|onclick|x\.example|<video|#top/.test(html!), html);
  ok(plain!.startsWith('Hi you') && plain!.includes('cell') && plain!.endsWith('bad top'), plain);
});

check('copy an answer: an address with accents is written once, and a picture without a description is never an empty copy', async () => {
  equal((await copyOf('See https://pt.wikipedia.org/wiki/Ação now.')).plain, 'See https://pt.wikipedia.org/wiki/Ação now.');
  equal((await copyOf('![](https://example.com/cat.png)')).fallback, '![](https://example.com/cat.png)');
});

check('copy an answer: a clipboard that refuses two versions still gets the clean words', async () => {
  const { html, fallback } = await copyOf('## Plan\n\nDo **this**.', true);
  equal(html, undefined);
  equal(fallback, 'Plan\n\nDo this.');
});

check('review 15: completed steps use localized past tense in every hand-written locale', () => {
  const previous = lang();
  try {
    for (const [language, expected] of [['en', 'Ran a command'], ['de', 'Befehl ausgeführt'], ['es', 'Ejecutó un comando'], ['fr', 'A exécuté une commande'], ['pt-BR', 'Rodou um comando']]) {
      useLanguage(language);
      const root = document.createElement('div');
      const dispose = render(() => createComponent(Thread, { messages: [{ id: 'review', role: 'assistant', at: 0, status: 'done', text: 'Done.',
        tools: [{ id: 'tool', name: 'Bash', input: 'check', ok: true }] }], from: 0,
        conversationId: 'review', options: [], onBranch: () => {} }), root);
      try { equal(root.querySelector('.step-line b')!.textContent, expected, language); }
      finally { dispose(); }
    }
  } finally { useLanguage(previous); }
});
