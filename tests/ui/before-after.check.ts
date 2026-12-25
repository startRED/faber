import { Composer, PAGE_PICK, type PagePick } from '../../ui/Composer.tsx';
import { PictureCrop } from '../../ui/PictureCrop.tsx';
import { pictureDiff, setShowPictureChanges, showPictureChanges } from '../../ui/picture-diff.ts';
import { createComponent, createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { api, type AnswerPage, type Message, type PlanPart } from '../../ui/api.ts';
import { Thread } from '../../ui/Thread.tsx';
import { t } from '../../ui/i18n.ts';
import { check, equal, frames, ok } from './check.ts';

// A picture the fake host gives for each name: a small coloured square, so each shown picture says which file it is.
const picture = (name: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="160" height="100"><title>${name}</title><rect width="160" height="100" fill="${name.startsWith('before') ? '#c33' : '#3c3'}"/></svg>`)}`;

// The comparison draws where the agent asks for it.
const shows = (id: string) => ({ id: `view-${id}`, name: 'ShowView', input: { id: `ba-${id}`, title: 'Before and after', source: 'before_after' }, ok: true });
const answer = (id = 'reply-1', status: Message['status'] = 'done'): Message => ({ id, role: 'assistant', at: 1, text: 'The header is fixed.', wrapUp: { recap: 'Fixed.' }, status, tools: [shows(id)] });

/** Draws a project thread over a fake host whose answers kept `pictured` (each read of a conversation gives the next map,
 * the last one stays; a conversation with no list never answers), and records what it asked for. */
async function thread(
  pictured: Record<string, AnswerPage[]>[] | Record<string, Record<string, AnswerPage[]>[]>,
  messages: Message[] = [answer()],
  options: { conversation?: () => string; style?: string; background?: import('../../ui/api.ts').BackgroundCommand[] } = {},
) {
  const original = { answerPictures: api.answerPictures, sitePicture: api.sitePicture };
  const asked: string[] = [];
  const shown: string[] = [];
  const lists = Array.isArray(pictured) ? { 'before-after': pictured } : pictured;
  Object.assign(api, {
    answerPictures: (id: string) => {
      asked.push(id);
      const list = lists[id];
      if (!list) return new Promise(() => {});
      const n = asked.filter((one) => one === id).length;
      return Promise.resolve(list[Math.min(n, list.length) - 1]!);
    },
    sitePicture: async (id: string, name: string) => { shown.push(`${id}/${name}`); return picture(name); },
  });
  const host = document.createElement('div');
  host.className = 'col';
  // Rows load their pictures only in view: the thread sits at the top of the screen unless a check places it elsewhere.
  host.style.cssText = options.style ?? 'position:absolute;left:0;top:0;width:600px';
  document.body.append(host);
  const dispose = render(() => createComponent(Thread, {
    get conversationId() { return options.conversation?.() ?? 'before-after'; },
    area: 'project', options: [], from: 0, onBranch: () => {}, background: options.background,
    messages: [{ id: 'q', role: 'user', at: 0, text: 'Fix the header.' }, ...messages],
  }), host);
  await frames(2);
  return {
    host, asked, shown,
    close: () => { dispose(); host.remove(); Object.assign(api, original); },
  };
}

async function until(found: () => unknown, what: string, tries = 100) {
  for (let i = 0; i < tries; i++) {
    if (found()) return;
    await new Promise((done) => setTimeout(done, 20));
  }
  throw new Error(`${what} never came`);
}

check('before-after: a stored pair shows before then after for each page and opens the viewer', async () => {
  const view = await thread([{
    'reply-1': [
      { page: 1, before: 'before-reply-1-1.jpg', after: 'after-reply-1-1.jpg' },
      { page: 2, before: null, after: 'after-reply-1-2.jpg' },
      { page: 3, before: 'before-reply-1-3.jpg', after: 'after-reply-1-3.jpg' },
    ],
    'reply-0': [{ page: 1, before: 'before-reply-0-1.jpg', after: 'after-reply-0-1.jpg' }],
  }], [answer('reply-0'), answer('reply-1')]);
  try {
    await until(() => view.host.querySelectorAll('.before-after').length === 2, 'both picture rows');
    // Rows release their pictures offscreen. Align the first at the top so both intersect the hosted window.
    view.host.querySelector('.before-after')!.scrollIntoView({ block: 'start', behavior: 'instant' });
    await until(() => view.host.querySelectorAll('.before-after img').length === 6, 'the six pictures').catch((error: Error) => {
      const rows = [...view.host.querySelectorAll('.before-after')].map((row) => `${Math.round(row.getBoundingClientRect().top)}: ${row.querySelectorAll('img').length}`);
      throw new Error(`${error.message} (window ${innerWidth}x${innerHeight}, hidden ${document.hidden}, scrolled ${scrollY}, rows at y: pictures ${rows.join(', ')}, reads ${view.asked.length}, loaded ${view.shown.length})`);
    });
    equal(view.asked.join(','), 'before-after', 'one read for the whole thread, not one per answer');
    const rows = view.host.querySelectorAll<HTMLElement>('.before-after');
    equal(rows.length, 2, 'each pictured answer has its row');
    equal(rows[0]!.querySelectorAll('img').length, 2, 'the older answer shows its own pair');
    const row = rows[1]!;
    ok(row.getAttribute('aria-labelledby'), 'the row is named');
    equal(document.getElementById(row.getAttribute('aria-labelledby')!)?.textContent, t('answer.pictures.label'));
    const images = [...row.querySelectorAll<HTMLImageElement>('img')];
    equal(images.length, 4);
    const names = images.map((img) => decodeURIComponent(img.src).match(/<title>(.*?)<\/title>/)?.[1]);
    equal(names.join(','), 'before-reply-1-1.jpg,after-reply-1-1.jpg,before-reply-1-3.jpg,after-reply-1-3.jpg', 'before then after, page by page; a page without both is left out');
    equal(images[0]!.alt, t('answer.pictures.pageBefore', { page: 1 }));
    equal(images[3]!.alt, t('answer.pictures.pageAfter', { page: 3 }));
    equal([...row.querySelectorAll('figcaption')].map((c) => c.textContent).join(','), [1, 2, 3, 4].map((i) => t(i % 2 ? 'answer.pictures.before' : 'answer.pictures.after')).join(','));
    ok(!view.shown.includes('before-after/after-reply-1-2.jpg'), 'a page without a pair loads no picture');
    const second = images[1]!.closest('button')!;
    second.click();
    const viewer = document.querySelector<HTMLElement>('.viewer');
    ok(viewer, 'the picture viewer opened');
    await until(() => viewer.querySelector<HTMLImageElement>('.viewer-img')?.src === images[1]!.src, 'the after picture in the viewer');
    equal(viewer.querySelector('.viewer-count')?.textContent, t('viewer.count', { n: 2, total: 4 }), 'the viewer moves through this answer\'s pictures');
    viewer.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await until(() => viewer.querySelector<HTMLImageElement>('.viewer-img')?.src === images[2]!.src, 'the next page\'s before picture');
    viewer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await until(() => !document.querySelector('.viewer'), 'the viewer closing');
  } finally {
    document.querySelector('.viewer')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    view.close();
  }
});

check('before-after: an answer with no pair, or still running, shows nothing', async () => {
  const cases: [Record<string, AnswerPage[]>, Message[], boolean][] = [
    [{}, [answer()], true],
    [{ 'reply-1': [{ page: 1, before: 'before-reply-1-1.jpg', after: null }] }, [answer()], true],
    [{ 'reply-1': [{ page: 1, before: 'before-reply-1-1.jpg', after: 'after-reply-1-1.jpg' }] }, [answer('reply-1', 'streaming')], false],
  ];
  for (const [pictured, messages, asks] of cases) {
    const view = await thread([pictured], messages);
    try {
      if (asks) await until(() => view.asked.length, 'the ask');
      await frames(3);
      equal(view.asked.length, asks ? 1 : 0, 'a thread with no finished answer does not ask');
      equal(view.host.querySelector('.before-after'), null, 'no row');
      equal(view.shown.length, 0, 'no picture loads');
    } finally { view.close(); }
  }
});

const pair = { 'reply-1': [{ page: 1, before: 'before-reply-1-1.jpg', after: 'after-reply-1-1.jpg' }] };
const closed = (present?: NonNullable<Message['wrapUp']>['present']): Message => ({ ...answer(), wrapUp: { recap: 'Done.', done: true, present } });

check('before-after: only a thread whose agent showed the comparison reads pictures', async () => {
  for (const [message, asked] of [[answer(), true], [closed(), true], [{ ...answer(), tools: undefined }, false]] as const) {
    const view = await thread([pair], [message]);
    try {
      await frames(4);
      equal(view.asked.length, asked ? 1 : 0, asked ? 'the pictures are read' : 'nothing to draw reads nothing');
      equal(!!view.host.querySelector('.before-after'), asked);
    } finally { view.close(); }
  }
});

check('before-after: written pictures and opened pages show only when chosen', async () => {
  const original = { mediaEnter: api.mediaEnter, mediaGrant: api.mediaGrant, mediaRelease: api.mediaRelease, mediaLeave: api.mediaLeave };
  Object.assign(api, { mediaEnter: async () => 'present-test', mediaGrant: async () => picture('after-x.png'), mediaRelease: async () => {}, mediaLeave: async () => {} });
  const tools = [
    { id: 'w', name: 'Write', input: { file_path: 'shot.png' }, ok: true },
    { id: 'b', name: 'Browser', input: { url: 'https://example.org/' }, ok: true, output: ["Opened https://example.org/ in Faber's browser; the person can see it there.", 'Title: Example', '', 'Text.', '---'].join('\n') },
  ];
  try {
    for (const [present, media, sites] of [[undefined, false, false], ['media', true, false], ['sites', false, true], ['summary', false, false]] as const) {
      const view = await thread([{}], [{ ...closed(present), tools: [shows('reply-1'), ...tools] }]);
      try {
        await frames(3);
        equal(!!view.host.querySelector('.reply-media-shell'), media, `media with ${present}`);
        equal(!!view.host.querySelector('.files[aria-label="Pages opened"]'), sites, `pages with ${present}`);
      } finally { view.close(); }
    }
    const login = { ...tools[1]!, output: "Opened https://example.org/ in Faber's browser\nTitle: Example\nYour turn: the page asks for a login, which only the person does." };
    const view = await thread([{}], [{ ...closed(), tools: [shows('reply-1'), login] }]);
    try {
      ok(view.host.querySelector('.files .site'), 'a page needing the person stays available');
    } finally { view.close(); }
  } finally { Object.assign(api, original); }
});

check('before-after: a local app remains available from a link or running command after its startup line leaves the log', async () => {
  const wrapped = String.raw`"C:\Program Files\PowerShell\7\pwsh.exe" -Command 'npm run dev'`;
  const prefixed = 'export PATH=/opt/node/bin:$PATH && npm run dev';
  for (const [vendor, name, input, command] of [
    ['codex', 'commandExecution', wrapped, wrapped],
    ['claude', 'Bash', { command: prefixed }, prefixed],
  ] as const) {
    const tool = { id: 'dev', name, input, output: 'Local: http://localhost:3000', ok: true };
    for (const mode of ['linked', 'running', 'unrelated', 'finished']) {
      const view = await thread([{}], [{ ...closed(), text: mode === 'linked' ? '[App](http://localhost:3000)' : 'Started.', tools: [tool] }], {
        background: mode === 'linked' ? [] : [{ id: 'live', conversationId: 'before-after', vendor, command: mode === 'unrelated' ? 'npm test' : command,
          output: 'A later log line.', started: 1, state: mode === 'finished' ? 'done' : 'running', stoppable: true }],
      });
      try { equal(!!view.host.querySelector('.files .site'), mode === 'linked' || mode === 'running', vendor + ' ' + mode); }
      finally { view.close(); }
    }
  }
});

check('before-after: the thread asks again while its newest answer waits for an after picture', async () => {
  const before = { page: 1, before: 'before-reply-1-1.jpg', after: null };
  const view = await thread([{ 'reply-1': [before] }, { 'reply-1': [{ ...before, after: 'after-reply-1-1.jpg' }] }]);
  try {
    await until(() => view.host.querySelectorAll('.before-after img').length === 2, 'the pair after the second read', 300);
    equal(view.asked.join(','), 'before-after,before-after', 'the whole thread was read again, once');
  } finally { view.close(); }
});

check('before-after: a row holds its pictures only while it is in view', async () => {
  const pair = { 'reply-1': [{ page: 1, before: 'before-reply-1-1.jpg', after: 'after-reply-1-1.jpg' }] };
  const view = await thread([pair], [answer()], { style: 'position:absolute;left:0;top:300vh;width:600px' });
  try {
    await until(() => view.host.querySelector('.before-after'), 'the row');
    await frames(4);
    equal(view.shown.length, 0, 'a row below the screen loads nothing');
    view.host.style.top = '0';
    await until(() => view.host.querySelectorAll('.before-after img').length === 2, 'the pictures once in view');
    equal(view.shown.join(','), 'before-after/before-reply-1-1.jpg,before-after/after-reply-1-1.jpg');
    // Leaving the screen lets the pictures go; coming back reads them again.
    view.host.style.top = '300vh';
    await until(() => view.host.querySelectorAll('.before-after img').length === 0, 'the pictures let go off screen');
    ok(view.host.querySelector('.before-after'), 'the row itself stays');
    view.host.style.top = '0';
    await until(() => view.host.querySelectorAll('.before-after img').length === 2, 'the pictures read again in view');
    equal(view.shown.length, 4, 'each picture read once more');
  } finally { view.close(); }
});

check("before-after: another conversation on screen never shows the last one's pictures", async () => {
  const [conversation, setConversation] = createSignal('first');
  const pair = { 'reply-1': [{ page: 1, before: 'before-reply-1-1.jpg', after: 'after-reply-1-1.jpg' }] };
  // The second conversation, a branch with the same message ids, has not answered yet.
  const view = await thread({ first: [pair] }, [answer()], { conversation });
  try {
    await until(() => view.host.querySelectorAll('.before-after img').length === 2, "the first conversation's pair");
    setConversation('second');
    await frames(3);
    equal(view.asked.join(','), 'first,second', 'the new conversation is read');
    equal(view.host.querySelector('.before-after'), null, "the first conversation's row is gone while the second is read");
  } finally { view.close(); }
});

const image = (width: number, height: number) => `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"/>`,
)}`;
const desktop = image(800, 450);
const phone = image(390, 844);
const at = 1_790_000_000_000;
const views = 'Size 1 of 2: a PC, 1280x720 at 1x: fits.\nSize 2 of 2: a phone, 390x844 at 3x: fits.';
const mount = (
  pictures: string[],
  before?: string,
  available: Record<string, string | Promise<string>> = {},
  withSizes = false,
) => {
  const original = api.sitePicture;
  const requested: string[] = [];
  api.sitePicture = async (_id, call) => { requested.push(call); return available[call] ?? null; };
  const root = document.createElement('div');
  document.body.append(root);
  const part: PlanPart = {
    id: 'total', area: 'Cart', name: 'Show the shipping total', state: 'done',
    since: at, removed: false, pictures, before,
  };
  const tools = ['baseline', 'old', 'middle', 'new'].map((id, i) => ({
    id, name: 'Browser', input: {}, ok: true, ended: at + i * 1000,
    output: withSizes ? views : undefined, parent: 'child',
  }));
  const messages: Message[] = [
    { id: 'u', role: 'user', text: 'Improve the cart', at },
    { id: 'a', role: 'assistant', text: 'The cart is ready.', at, tools: [...tools, { id: 'view-plan', name: 'ShowView', input: { id: 'plan', title: 'Plan', source: 'plan' }, ok: true }] },
  ];
  const dispose = render(() => createComponent(Thread, {
    messages, area: 'project', conversationId: 'before-after-test', from: 0, options: [], onBranch: () => {},
    plan: { at, steps: [], parts: [part] },
  }), root);
  const button = () => root.querySelector<HTMLButtonElement>('.plan-map-compare');
  const open = () => {
    const opener = button();
    ok(opener, 'the request map offers a comparison');
    opener.focus();
    opener.click();
    const dialog = document.querySelector<HTMLDialogElement>('dialog.before-after[open]');
    ok(dialog, 'the comparison opens as a modal');
    return dialog;
  };
  return { open, button, requested, close: () => { dispose(); root.remove(); api.sitePicture = original; } };
};

check('before-after: two distinct calls open from the map, one call with size variants does not', () => {
  const first = mount(['old', 'new']);
  try { first.open(); }
  finally { first.close(); }
  const same = mount(['old', 'old-s1', 'old-s2'], 'old-s1');
  try { equal(same.button(), null); }
  finally { same.close(); }
});

check('before-after: explicit before wins, ordered captures use call times and Escape restores focus', async () => {
  const middle = image(900, 500);
  const view = mount(['old', 'old-s1', 'middle', 'new', 'middle-s2'], 'baseline', {
    baseline: desktop, old: image(1400, 700), middle, new: desktop,
  });
  try {
    const dialog = view.open();
    const close = dialog.querySelector<HTMLButtonElement>('.before-after-close')!;
    equal(document.activeElement, close);
    // Pictures show once decoded, which took more than two frames on GitHub's Macs: each check waits for the picture itself.
    await until(() => dialog.querySelector<HTMLImageElement>('.before-after-wide img')?.src === desktop, 'the before picture');
    ok(dialog.querySelector('.before-after-request')?.textContent?.includes('Show the shipping total'));
    const strip = [...dialog.querySelectorAll<HTMLButtonElement>('.before-after-strip button')];
    equal(strip.map((item) => item.querySelector('time')?.dateTime).join(), [0, 1, 2, 3].map((i) => new Date(at + i * 1000).toISOString()).join());
    equal(strip.at(-1)?.getAttribute('aria-pressed'), 'true');
    ok(strip.at(-1)?.textContent?.includes('Latest'));
    const before = dialog.querySelector<HTMLImageElement>('.before-after-wide img');
    equal(before?.src, desktop);
    ok(view.requested.includes('baseline'), 'the explicit before capture loads');
    strip[2]!.click();
    await until(() => dialog.querySelector<HTMLImageElement>('.before-after-overlay img')?.src === middle, 'selected picture loads');
    equal(dialog.querySelector<HTMLImageElement>('.before-after-overlay img')?.src, middle);
    equal(strip[2]?.getAttribute('aria-pressed'), 'true');
    equal(strip.at(-1)?.getAttribute('aria-pressed'), 'false');
    ok(strip.at(-1)?.textContent?.includes('Latest'));
    close.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    equal(dialog.isConnected, false);
    await Promise.resolve();
    equal(document.activeElement, view.button());
  } finally { view.close(); }
});

check('before-after: saved screen variants change the comparison and portrait photos work without size metadata', async () => {
  const variants = mount(['old', 'new'], undefined, {
    old: desktop, new: desktop, 'old-s1': desktop, 'new-s1': desktop, 'old-s2': phone, 'new-s2': phone,
  }, true);
  try {
    const dialog = variants.open();
    const phoneToggle = () => [...dialog.querySelectorAll('button')].find((button) => button.textContent === 'Phone');
    await until(() => dialog.querySelector('input[type=range]') && phoneToggle(), 'both computer pictures and the phone variant');
    const phoneButton = phoneToggle();
    ok(phoneButton, 'a saved phone variant offers a toggle');
    phoneButton.click();
    await until(() => dialog.querySelectorAll('.before-after-phones img').length === 2, 'both phone pictures');
    equal(dialog.querySelector<HTMLImageElement>('.before-after-phones img')?.src, phone);
    dialog.querySelector<HTMLButtonElement>('.before-after-close')!.click();
    equal(dialog.isConnected, false);
  } finally { variants.close(); }
  const portrait = mount(['old', 'new'], undefined, { old: phone, new: phone });
  try {
    const dialog = portrait.open();
    await until(() => dialog.querySelectorAll('.before-after-phones img').length === 2, 'both portrait pictures');
    equal(dialog.querySelector('.before-after-devices'), null);
  } finally { portrait.close(); }
});

check('before-after: discarded variants leave the main captures usable', async () => {
  const view = mount(['old', 'new'], undefined, { old: desktop, new: desktop }, true);
  try {
    const dialog = view.open();
    await until(() => dialog.querySelectorAll('.before-after-wide img').length === 2, 'both main pictures');
    equal(dialog.querySelector('.before-after-devices'), null);
  } finally { view.close(); }
});

check('before-after: pictures delivered after closing do not start decoding', async () => {
  let release!: (src: string) => void;
  const promise = new Promise<string>((resolve) => { release = resolve; });
  const original = HTMLImageElement.prototype.decode;
  let decoded = 0;
  HTMLImageElement.prototype.decode = async function () { decoded++; return original.call(this); };
  const view = mount(['old', 'new'], undefined, { old: promise, new: promise });
  try {
    const dialog = view.open();
    ok(view.requested.includes('old'), 'the dialog started reading the before picture');
    dialog.querySelector<HTMLButtonElement>('.before-after-close')!.click();
    release(desktop);
    await frames();
    equal(decoded, 0);
  } finally {
    view.close();
    HTMLImageElement.prototype.decode = original;
  }
});

check('picture changes: tolerance, boxes and the 40 percent limit', () => {
  const before = new Uint8ClampedArray(100 * 100 * 4), after = before.slice();
  after[0] = 20;
  equal(pictureDiff(before, after, 100, 100).boxes.length, 0, 'antialiasing is ignored');
  after[0] = 255;
  equal(pictureDiff(before, after, 100, 100).boxes.length, 1, 'a change is marked');
  after.fill(255);
  const result = pictureDiff(before, after, 100, 100);
  ok(result.almostEverything, 'a mostly changed picture is named');
  equal(result.boxes.length, 0, 'a mostly changed picture has no marks');
  equal(pictureDiff(before, after, 99, 100).boxes.length, 0, 'different sizes have no marks');
  setShowPictureChanges(false);
  equal(showPictureChanges(), false, 'the choice turns marks off');
  setShowPictureChanges(true);
});

check('picture crop: Escape cancels and dragging returns a PNG', async () => {
  const canvas = document.createElement('canvas'); canvas.width = 40; canvas.height = 40;
  const source = canvas.toDataURL('image/png');
  const host = document.createElement('div'); document.body.append(host);
  let image: { mediaType: string; base64: string } | undefined;
  const dispose = render(() => createComponent(PictureCrop, { src: source, partName: 'Header', onDone: (value) => { image = value; } }), host);
  try {
    const button = host.querySelector('button')!;
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    ok(host.querySelector('.picture-crop-image'), 'selection opened');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    ok(!host.querySelector('.picture-crop-image'), 'Escape cancels');
    ok(!image, 'cancel does not attach');
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    const picture = host.querySelector('img')!;
    await picture.decode();
    const area = host.querySelector<HTMLElement>('.picture-crop-image')!;
    const bounds = picture.getBoundingClientRect();
    area.setPointerCapture = () => {};
    area.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, clientX: bounds.left + 2, clientY: bounds.top + 2 }));
    area.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, clientX: bounds.right - 2, clientY: bounds.bottom - 2 }));
    equal((image as { mediaType: string } | undefined)?.mediaType, 'image/png', 'selection attaches PNG');
  } finally { dispose(); host.remove(); canvas.width = canvas.height = 0; }
});

check('picture crop: the PNG and part name reach the right composer without losing its draft', async () => {
  const key = 'picture-crop-check';
  const host = document.createElement('div'); document.body.append(host);
  const canvas = document.createElement('canvas'); canvas.width = 20; canvas.height = 20;
  const source = canvas.toDataURL('image/png');
  const dispose = render(() => [createComponent(Composer, { draftKey: key, vendors: ['codex'], options: [], choice: { vendor: 'auto' }, busy: false, placeholder: 'Ask', onChoice: () => {}, onStop: () => {}, onWarm: () => {}, onPause: () => {}, onSend: () => {} }), createComponent(PictureCrop, { src: source, partName: 'Header', onDone: (image, name) => { const detail: PagePick = { conversationId: key, name: name!, block: `About '${name}': `, image }; document.dispatchEvent(new CustomEvent(PAGE_PICK, { detail })); } })], host);
  try {
    await until(() => host.querySelector('form')?.getAttribute('aria-busy') === 'false', 'composer ready');
    const field = host.querySelector('textarea')!;
    field.value = 'Keep this'; field.dispatchEvent(new InputEvent('input', { bubbles: true }));
    host.querySelector<HTMLButtonElement>('.picture-crop button')!.click();
    await until(() => host.querySelector('.thumb'), 'picture attached');
    ok(field.value.includes('Keep this') && field.value.includes("About 'Header': "), 'draft and named line are kept');
    equal(document.activeElement, field, 'the composer is focused');
  } finally { dispose(); host.remove(); localStorage.removeItem('faber.unsent.' + key); canvas.width = canvas.height = 0; }
});

check('before-after: pointing keeps the picture in place and Escape cancels the overlay', async () => {
  const view = mount(['old', 'new'], undefined, { old: desktop, new: desktop });
  try {
    const dialog = view.open();
    await until(() => dialog.querySelector('.before-after-overlay img'), 'after picture');
    const frame = dialog.querySelector<HTMLElement>('.before-after-wide')!;
    const before = frame.getBoundingClientRect();
    const button = dialog.querySelector<HTMLButtonElement>('.picture-crop button')!;
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    const after = frame.getBoundingClientRect();
    equal(after.x, before.x, 'the picture stays horizontally in place');
    equal(after.y, before.y, 'the picture stays vertically in place');
    equal(after.width, before.width, 'the picture stays the same width');
    equal(button.textContent, t('beforeAfter.cancelPoint'));
    ok(dialog.querySelector('.picture-crop-hint')?.textContent?.includes(t('beforeAfter.pointHint')));
    ok(dialog.querySelector('.before-after-overlay .picture-crop-overlay'), 'the selection is over the after picture');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    ok(dialog.isConnected, 'Escape keeps the comparison open');
    equal(dialog.querySelector('.picture-crop-overlay'), null, 'Escape cancels selection');
  } finally { view.close(); }
});
