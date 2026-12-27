import { createComponent } from 'solid-js';
import { render } from 'solid-js/web';
import { api, type FileView } from '../../ui/api.ts';
import { FilePane } from '../../ui/FileView.tsx';
import { t, useLanguage } from '../../ui/i18n.ts';
import { besideFile, linksFile, namesFile, openedFile, showFile } from '../../ui/fileref.ts';
import { html, openLinks } from '../../ui/markdown.tsx';
import { check, deepEqual, equal, ok } from './check.ts';
import { inApp, settle, talked } from './door.ts';

check('file at a line: a code span or link that names a file becomes a link, a member, version or web link does not', () => {
  for (const named of ['src/app.ts:42', 'src/app.ts', 'Thread.tsx', 'engine.rs:12', String.raw`E:\work\app\main.rs`, 'docs/my notes.md', 'a.ts#L4-L9', 'prices.csv', 'prices.tsv']) {
    ok(namesFile(named), `${named} names a file`);
  }
  for (const not of ['console.log', 'c.messages', 'v1.2', '0.5.0', 'origin/dev', 'src/*.ts', 'https://example.com/a.ts', 'npm run build', '.env']) {
    ok(!namesFile(not), `${not} does not name a file`);
  }
  ok(linksFile('src/app.ts:42') && linksFile('Bar.tsx:42') && linksFile('file:///E:/a.ts') && linksFile('E:/work/a.ts'), 'a link to a file');
  ok(!linksFile('https://example.com') && !linksFile('mailto:a@b.c') && !linksFile('#top'), 'a page, a mail or an anchor is not');

  const drawn = document.createElement('div');
  drawn.innerHTML = html('See `src/app.ts:42`, [Bar.tsx:7](ui/Bar.tsx:7), [`x.ts`](lib/x.ts), `console.log`, [docs](https://example.com) and [`y.ts:3`](https://example.com/y).');
  const files = [...drawn.querySelectorAll<HTMLAnchorElement>('a.file-ref')].map((a) => a.dataset.file);
  equal(JSON.stringify(files), JSON.stringify(['src/app.ts:42', 'ui/Bar.tsx:7', 'lib/x.ts']));
  equal(drawn.querySelectorAll('a a').length, 0, 'a code span inside a file link is not a second link');
  equal(drawn.querySelector<HTMLAnchorElement>('a:not(.file-ref)')?.getAttribute('href'), 'https://example.com');
  equal(drawn.querySelectorAll('a.file-ref').length, 3, 'a file named inside a web link stays part of that link');
  const hostile = document.createElement('div');
  hostile.innerHTML = html('[x](a.ts"onmouseover="alert(1))');
  equal(hostile.querySelector('[onmouseover]'), null, 'the address stays a value, never markup');
});

check('file at a line: a click on a named file opens it, and the pane marks the line in the middle of what it shows', async () => {
  useLanguage('en');
  const drawn = document.createElement('div');
  drawn.innerHTML = html('Look at `src/app.ts:42`.');
  document.body.append(drawn);
  drawn.addEventListener('click', openLinks);
  const before = api.readFileAt;
  const asked: string[] = [];
  const text = Array.from({ length: 80 }, (_, i) => `line ${i + 1}`).join('\n');
  api.readFileAt = async (id: string, at: string): Promise<FileView> => {
    asked.push(`${id} ${at}`);
    return at === 'gone.ts'
      ? { path: '', first: 1, text: '', total: 0, tooLarge: false, binary: false, error: 'error.file.outside' }
      : { path: 'src/app.ts', line: 42, first: 1, text, total: 80, tooLarge: false, binary: false };
  };
  const host = document.createElement('div');
  host.style.cssText = 'position: fixed; top: 0; left: 0; width: 360px; height: 300px; display: flex; flex-direction: column;';
  document.body.append(host);
  try {
    drawn.querySelector<HTMLAnchorElement>('a.file-ref')!.click();
    equal(openedFile()?.ref, 'src/app.ts:42', 'the click opens what the reply named');
    const dispose = render(() => createComponent(FilePane, { conversationId: 'c1', at: openedFile()!.ref, onBack: () => {}, onClose: () => {} }), host);
    try {
      for (let i = 0; i < 50 && !host.querySelector('.file-line'); i++) await new Promise((resolve) => setTimeout(resolve, 10));
      await new Promise((resolve) => setTimeout(resolve, 30));
      equal(asked.join(), 'c1 src/app.ts:42');
      equal(host.querySelectorAll('.file-line').length, 80);
      const marked = [...host.querySelectorAll<HTMLElement>('.file-line.mark')];
      equal(marked.length, 1);
      equal(marked[0]!.textContent, 'line 42');
      equal(marked[0]!.dataset.n, '42');
      const body = host.querySelector<HTMLElement>('.file-view')!;
      ok(body.scrollTop > 0, 'the marked line is scrolled into view');
      equal(host.querySelector('h2')!.textContent, 'app.ts');
    } finally {
      dispose();
    }
    const refused = render(() => createComponent(FilePane, { conversationId: 'c1', at: 'gone.ts', onBack: () => {}, onClose: () => {} }), host);
    try {
      for (let i = 0; i < 50 && !host.textContent?.includes('only opens'); i++) await new Promise((resolve) => setTimeout(resolve, 10));
      await new Promise((resolve) => setTimeout(resolve, 30));
      ok(host.textContent?.includes('only opens files inside'), host.textContent ?? '');
      equal(host.querySelectorAll('.file-line').length, 0);
    } finally {
      refused();
    }
  } finally {
    api.readFileAt = before;
    showFile(undefined);
    drawn.remove();
    host.remove();
  }
});

/** The file view over one text, as the engine would give it. */
async function pane(path: string, text: string, more: Partial<FileView>, look: (host: HTMLElement) => void | Promise<void>) {
  useLanguage('en');
  const before = api.readFileAt;
  api.readFileAt = async () => ({ path, first: 1, text, total: text.split('\n').length, tooLarge: false, binary: false, ...more });
  const host = document.createElement('div');
  host.style.cssText = 'position: fixed; top: 0; left: 0; width: 360px; height: 300px; display: flex; flex-direction: column;';
  document.body.append(host);
  const dispose = render(() => createComponent(FilePane, { conversationId: 'c1', at: path, onBack: () => {}, onClose: () => {} }), host);
  try {
    for (let i = 0; i < 50 && !host.querySelector('.file-text, .md'); i++) await new Promise((resolve) => setTimeout(resolve, 10));
    await look(host);
  } finally {
    api.readFileAt = before;
    showFile(undefined);
    dispose();
    host.remove();
  }
}
const side = (host: HTMLElement, name: string) => [...host.querySelectorAll<HTMLButtonElement>('.seg-ctl button')].find((b) => b.textContent === name);

check('file at a line: an open file stays while the reply goes on, and another conversation closes it', async () => {
  const before = api.readFileAt;
  api.readFileAt = async (): Promise<FileView> => ({ path: 'src/app.ts', first: 1, text: 'const open = 1;', total: 1, tooLarge: false, binary: false });
  try {
    await inApp(talked('file-stays', 'chat'), async (root, _asked, hear) => {
      showFile('src/app.ts');
      await settle(80);
      ok(root.querySelector('.file-line'), 'the file is open');
      for (const text of ['Hi. One', 'Hi. One more', 'Hi. One more word']) {
        hear({ type: 'message', conversationId: 'file-stays', message: { id: 'a', role: 'assistant', text, at: 1, status: 'streaming', vendor: 'claude' } });
        await settle();
      }
      ok(root.textContent!.includes('One more word'), 'the reply went on');
      equal(openedFile()?.ref, 'src/app.ts', 'and the file is still open');
      ok(root.querySelector('.file-line'), 'on screen');
      api.open = async () => talked('other-one', 'chat');
      root.querySelector<HTMLButtonElement>('[data-conversation-id="other-one"] .item')!.click();
      await settle(80);
      equal(openedFile(), undefined, 'another conversation closes it');
    });
  } finally { api.readFileAt = before; showFile(undefined); }
});

check('file as a document: a .md opens as a page to read, and Source shows its lines', async () => {
  const text = '---\ntitle: Trip\n---\n# The plan\n\nSome **bold** words, `src/app.ts`, [next](steps.md), [up](../README.md#start), [out](../../x.md), [disk](C:/x.md), [top](#the-plan), '
    + '[web](https://example.com).\n\n![a map](map.png)\n\n<script>window.bad = 1</script><img src=x onerror="window.bad = 1">\n\n| a | b |\n|---|---|\n| 1 | 2 |';
  await pane('docs/plan.md', text, {}, async (host) => {
    equal(host.querySelector('.md h1')?.textContent, 'The plan');
    ok(!/#|\*\*|\|/.test(host.querySelector('.md')!.textContent!), host.querySelector('.md')!.textContent!);
    equal(host.querySelector('.md pre')!.textContent, 'title: Trip\n', 'the settings at the top of a file are not a heading');
    equal(host.querySelectorAll('.md td').length, 2);
    equal(host.querySelector('.md img, .md script'), null);
    ok(host.querySelector('.md')!.textContent!.includes('a map'), 'a picture is its description');
    deepEqual([...host.querySelectorAll<HTMLAnchorElement>('.md a')].map((a) => a.dataset.file ?? a.getAttribute('href')),
      ['docs/steps.md', 'README.md', 'https://example.com'], 'a link starts from the document, and one that leaves the folder is words');
    host.querySelector<HTMLAnchorElement>('.md a')!.click();
    equal(openedFile()?.ref, 'docs/steps.md');
    equal(side(host, t('file.read'))?.getAttribute('aria-pressed'), 'true');
    side(host, t('file.source'))!.click();
    equal(host.querySelectorAll('.file-line').length, text.split('\n').length);
    equal(host.querySelector('.md'), null);
  });
  equal((window as { bad?: number }).bad, undefined, 'nothing in the document ran');
  equal(besideFile('100% done/a.md', 'b.md'), '100%25 done/b.md', 'the engine reads escapes');
});

check('file as a document: a named line or a file that was cut opens in Source, and code has no other view', async () => {
  await pane('plan.md', '# One\n\nTwo', { line: 3 }, (host) => {
    equal(host.querySelector('.file-line.mark')?.textContent, 'Two');
    side(host, t('file.read'))!.click();
    equal(host.querySelector('.md h1')?.textContent, 'One', 'the page is one press away');
  });
  await pane('plan.md', '# One\n\nTwo', { total: 9000 }, (host) => {
    equal(host.querySelectorAll('.file-line').length, 3);
    ok(host.textContent!.includes(t('file.longSource')), 'it says why');
  });
  await pane('src/app.ts', 'const a = 1;', {}, (host) => equal(host.querySelector('.seg-ctl'), null));
});

check('file as a document: a table file opens as a table, with the separator each country writes', async () => {
  const cells = (host: HTMLElement) => [...host.querySelectorAll('.md tr')].map((row) => [...row.children].map((cell) => cell.textContent));
  await pane('preise.csv', '\ufeffName, Ort;Preis;Notiz\n"Tee; grün";1,50;"erste Zeile\nzweite ""Zeile"""\n\n<img src=x onerror="window.bad = 1">;2,00;x', {}, (host) => {
    deepEqual(cells(host), [['Name, Ort', 'Preis', 'Notiz'], ['Tee; grün', '1,50', 'erste Zeile\nzweite "Zeile"'], ['<img src=x onerror="window.bad = 1">', '2,00', 'x']]);
    equal(host.querySelectorAll('th').length, 3, 'the first row names the columns');
    equal(host.querySelector('.md img'), null);
  });
  equal((window as { bad?: number }).bad, undefined, 'a cell is text');
  await pane('a.tsv', 'a,b\tc\n1\t2', {}, (host) => deepEqual(cells(host), [['a,b', 'c'], ['1', '2']]));
  await pane('b.csv', 'a,b,c\n1,"2,5"\n3,"4;5",', {}, (host) => deepEqual(cells(host), [['a', 'b', 'c'], ['1', '2,5', ''], ['3', '4;5', '']]));
  await pane('long.csv', Array.from({ length: 700 }, (_, i) => `${i},x`).join('\n'), {}, (host) => {
    equal(host.querySelectorAll('.md tr').length, 501);
    ok(host.textContent!.includes(t('file.rows', { count: 500 })), 'it says that more is left');
  });
  await pane('cut.csv', Array.from({ length: 4000 }, (_, i) => `${i},x`).join('\n'), { total: 9000 }, (host) => {
    equal(host.querySelector('.md'), null, 'a file that was cut opens in Source');
    side(host, t('file.read'))!.click();
    equal([...host.querySelectorAll('.file-view .side-meta')].map((note) => note.textContent).join(), t('file.rows', { count: 500 }), 'one note, for what is on screen');
  });
});

check('file as a document: a table file with very many columns shows the first ones and says so', async () => {
  const shape = (host: HTMLElement) => [host.querySelectorAll('.md tr').length, host.querySelectorAll('.md thead th').length, host.querySelectorAll('.md th, .md td').length];
  const note = (host: HTMLElement) => [...host.querySelectorAll('.file-view .side-meta')].map((each) => each.textContent).join();
  const wide = Array.from({ length: 20_000 }, (_, i) => `${i}`).join(',');
  await pane('wide.csv', `${wide}\n${wide}`, {}, (host) => {
    deepEqual(shape(host), [2, 100, 200]);
    equal(note(host), t('file.columns', { count: 100 }));
  });
  await pane('matrix.csv', Array(400).fill(Array(300).fill('1').join(';')).join('\n'), {}, (host) => {
    deepEqual(shape(host), [100, 100, 10_000], 'the names of the columns count too');
    equal(note(host), t('file.rowsColumns', { rows: 99, columns: 100 }));
  });
  await pane('broken.csv', `a,b\n${'1,2\n'.repeat(3000)}${wide}`, {}, (host) => {
    deepEqual(shape(host), [501, 2, 1002], 'a broken line further down does not widen what is shown');
    equal(note(host), t('file.rows', { count: 500 }));
  });
});

check('file as a document: a table file reads right with old line ends, a title above it or its separator named first', async () => {
  const cells = (host: HTMLElement) => [...host.querySelectorAll('.md tr')].map((row) => [...row.children].map((cell) => cell.textContent));
  await pane('old.csv', 'a,b\r1,"x\ry"\r3,4\r', {}, (host) => deepEqual(cells(host), [['a', 'b'], ['1', 'x\ny'], ['3', '4']]));
  await pane('title.csv', 'Sales report\n\nItem,Price\nTea,2\nMilk,3', {}, (host) => deepEqual(cells(host), [['Sales report', ''], ['Item', 'Price'], ['Tea', '2'], ['Milk', '3']]));
  await pane('excel.csv', 'sep=;\nItem;Price\nTea;1,50', {}, (host) => deepEqual(cells(host), [['Item', 'Price'], ['Tea', '1,50']]));
});

check('file as a document: a very long page opens in Source, and Read is one press away', async () => {
  await pane('book.md', `# One\n\n${'word '.repeat(70_000)}`, {}, (host) => {
    equal(host.querySelector('.md'), null);
    ok(host.textContent!.includes(t('file.longSource')), 'it says why');
    side(host, t('file.read'))!.click();
    equal(host.querySelector('.md h1')?.textContent, 'One');
    ok(!host.textContent!.includes(t('file.longSource')));
  });
});
