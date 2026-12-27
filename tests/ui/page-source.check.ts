import { createComponent } from 'solid-js';
import { render } from 'solid-js/web';
import { api, type FileView } from '../../ui/api.ts';
import { FilePane } from '../../ui/FileView.tsx';
import { t, useLanguage } from '../../ui/i18n.ts';
import { localMedia } from '../../ui/Media.tsx';
import { wholePage } from '../../ui/page-source.ts';
import { check, deepEqual, equal, ok } from './check.ts';

const data = (type: string, text: string) => `data:${type};base64,${btoa(text)}`;
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

/** The folder's files, by the name a page beside them writes; every request is kept. */
async function withParts(files: Record<string, string>, run: (asked: string[][]) => Promise<void>) {
  const before = api.pageParts;
  const asked: string[][] = [];
  api.pageParts = async (_id, page, names) => {
    asked.push([String(page), ...names]);
    return Object.fromEntries(names.filter((name) => name in files).map((name) => [name, files[name]!]));
  };
  try { await run(asked); } finally { api.pageParts = before; }
}

check('page source: a page carries its own styles, scripts and pictures, and what a stylesheet names beside it', () => withParts({
  'css/a.css': data('text/css', "@import 'more.css' print; b{background:url(../bg.png)} i{background:url(https://x.test/y.png)}"), 'css/../bg.png': PNG,
  'css/more.css': data('text/css', 'u{}'), 'app.js': data('text/javascript', 'window.a="</script>"'), 'logo.png': PNG,
}, async (asked) => {
  const page = '<!doctype html><html lang="pt"><head><link rel="stylesheet" href="css/a.css" media="screen"><script src="https://cdn.test/x.js"></script></head>'
    + '<body class="dark"><img src="logo.png" srcset="logo2.png 2x"><img src="gone.png"><a href="other.html">x</a><script src="app.js" defer></script></body></html>';
  const doc = new DOMParser().parseFromString(await wholePage('c', 'site/index.html', page), 'text/html');
  equal(doc.documentElement.lang, 'pt');
  equal(doc.body.className, 'dark', 'the page keeps what its own tags say');
  const style = doc.querySelector('style')!;
  equal(style.media, 'screen');
  ok(style.textContent!.includes(`url("${PNG}")`) && style.textContent!.includes('url("https://x.test/y.png")') === false && style.textContent!.includes('https://x.test/y.png'), style.textContent!);
  ok(style.textContent!.startsWith('@media print{u{}}') && !style.textContent!.includes('@import'), style.textContent!);
  equal(doc.querySelector('img')!.getAttribute('src'), PNG);
  equal(doc.querySelector('img')!.hasAttribute('srcset'), false);
  equal(doc.querySelectorAll('img')[1]!.getAttribute('src'), 'gone.png', 'what is not there stays as written');
  equal(doc.querySelector('script')!.getAttribute('src'), 'https://cdn.test/x.js');
  ok(doc.querySelectorAll('script')[1]!.textContent!.startsWith('window.a='));
  deepEqual(asked, [['site/index.html', 'css/a.css', 'logo.png', 'gone.png', 'app.js'], ['site/index.html', 'css/../bg.png', 'css/more.css']]);
}));

check('page source: a page with nothing of its own goes as written, and a piece of one stays a piece', () => withParts({ 'a.png': PNG }, async (asked) => {
  const plain = '<p>Hi</p><img src="data:image/png;base64,AA"><a href="#top">x</a><img src="https://x.test/a.png"><img src="//x.test/a.png">';
  equal(await wholePage('c', 'a.html', plain), plain);
  equal(asked.length, 0, 'nothing is read');
  equal(await wholePage('c', null, '<style>b{color:red}</style><img src="a.png">'), `<style>b{color:red}</style><img src="${PNG}">`);
}));

check('page source: a picture on another folder of this PC is one to show, a network one is not', () => {
  equal(localMedia('C:\\Temp\\out\\shot.png', '', 'E:\\work')?.path, 'C:/Temp/out/shot.png');
  equal(localMedia('/C:/Temp/shot.png', 'Shot', 'E:\\work')?.path, 'C:/Temp/shot.png');
  equal(localMedia('/E:/work/shot.png', '', 'E:\\work')?.name, 'shot.png');
  for (const no of ['\\\\server\\share\\a.png', '//server/share/a.png', 'C:/Temp/../a.png', 'C://server/a.png', '/etc/a.png', '../a.png', 'C:/a.png:x.png']) equal(localMedia(no, '', 'E:\\work'), undefined, no);
});

check('file as a page: a .html shows as the page it is, with its text and its own program one press away', async () => {
  useLanguage('en');
  const probe = crypto.randomUUID();
  const saved = { read: api.readFileAt, open: api.openLinkedFile };
  const text = `<!doctype html><title>Site</title><link rel="stylesheet" href="a.css"><h1>Hello</h1><script>parent.postMessage({ probe: '${probe}', color: getComputedStyle(document.querySelector('h1')).color }, '*')</script>`;
  const opened: [string, boolean][] = [];
  let shown: Partial<FileView> = {};
  api.readFileAt = async () => ({ path: 'site/index.html', first: 1, text, total: 1, tooLarge: false, binary: false, ...shown });
  api.openLinkedFile = async (_id, path, reveal) => { opened.push([path, reveal]); return true; };
  const host = document.createElement('div');
  host.style.cssText = 'position: fixed; top: 0; left: 0; width: 480px; height: 400px; display: flex; flex-direction: column;';
  document.body.append(host);
  const draw = () => render(() => createComponent(FilePane, { conversationId: 'c1', at: 'site/index.html', onBack: () => {}, onClose: () => {} }), host);
  let dispose = () => {};
  const color = new Promise<string>((done, fail) => {
    const guard = setTimeout(() => fail(new Error('the page said nothing')), 20_000);
    window.addEventListener('message', function heard(event) {
      if (event.data?.probe !== probe) return;
      clearTimeout(guard); window.removeEventListener('message', heard); done(event.data.color);
    });
  });
  try {
    await withParts({ 'a.css': data('text/css', 'h1{color:rgb(1, 2, 3)}') }, async () => {
      dispose = draw();
      equal(await color, 'rgb(1, 2, 3)', 'the page has its own stylesheet');
    });
    ok(host.querySelector('iframe')!.getBoundingClientRect().height > 250, 'the page fills the column');
    equal(host.querySelectorAll('h2').length, 1, 'one title');
    const press = (name: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === name)!.click();
    press(t('file.open')); press(t('files.show'));
    deepEqual(opened, [['site/index.html', false], ['site/index.html', true]]);
    press(t('file.source'));
    equal(host.querySelector('iframe'), null);
    ok(host.querySelector('.file-line')!.textContent!.includes('<h1>Hello'));
    dispose();
    shown = { total: 9000 };
    dispose = draw();
    for (let i = 0; i < 50 && !host.querySelector('.file-line'); i++) await new Promise((resolve) => setTimeout(resolve, 10));
    ok(host.querySelector('.file-line'), 'half a page is its lines, never a broken page');
  } finally {
    dispose(); host.remove();
    api.readFileAt = saved.read; api.openLinkedFile = saved.open;
  }
});
