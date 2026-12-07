import { createComponent } from 'solid-js';
import { render } from 'solid-js/web';
import { api, type PageError, type SitePick } from '../../ui/api.ts';
import { Composer, type Draft } from '../../ui/Composer.tsx';
import { t, useLanguage } from '../../ui/i18n.ts';
import { Running } from '../../ui/Running.tsx';
import { sendErrors } from '../../ui/PageErrors.tsx';
import { pagePick } from '../../ui/Site.tsx';
import { quietTabs } from './site-tabs.check.ts';
import { check, deepEqual, equal, frames, ok } from './check.ts';
import act, { type PickAnswer } from '../../host/src/pane/act.js';

// Point at something in the running app and ask about it (task 205; docs/product-map.md, "Page in Faber's browser").

const MARK = '0123456789abcdef';
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

/** A page of the person's app, drawn over everything at a known place, with what a click on it did. */
function page() {
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;left:0;top:0;width:600px;height:260px;z-index:2147483646;background:#fff';
  root.innerHTML = '<form id="signin" action="#sent"><button id="save" type="submit" aria-labelledby="gone save-words" style="position:absolute;left:10px;top:10px;width:120px;height:30px"><span id="save-words">Save <b>changes</b></span></button>' +
    '<span id="gone" hidden>demoPass7</span>' +
    '<label style="position:absolute;left:10px;top:60px">Password <input id="pw" type="password" style="width:120px;height:24px"></label>' +
    '<div contenteditable="plaintext-only" aria-label="API token" style="position:absolute;left:10px;top:110px;width:200px;height:24px">sk-live-4eC39HqLyjWDarjtT1zdp7dc</div>' +
    `<p id="long" style="position:absolute;left:10px;top:150px;width:580px;height:40px;margin:0">${'a'.repeat(185)} sk-live-4eC39HqLyjWDarjtT1zdp7dc</p>` +
    '<div id="framed" style="position:absolute;left:300px;top:10px;width:120px;height:40px"><iframe style="width:60px;height:30px;border:0"></iframe></div></form>';
  document.body.append(root);
  const reached: string[] = [];
  for (const type of ['pointerdown', 'mousedown', 'click', 'submit']) root.addEventListener(type, (e) => (reached.push(type), e.preventDefault()));
  root.querySelector<HTMLInputElement>('#pw')!.value = 'hunter2-secret';
  const centre = (selector: string, dx = 0) => {
    const r = root.querySelector(selector)!.getBoundingClientRect();
    return { clientX: r.left + (dx || r.width / 2), clientY: r.top + r.height / 2 };
  };
  return { root, reached, centre };
}

/** The layer pick mode lays over the page: a bare element in the top layer, its inside closed to the page. */
const layer = () => [...document.documentElement.children].find((e) => e.hasAttribute('popover') && e.matches(':popover-open'));

/** Points at and clicks what is at `at`, as the person's mouse does on the layer pick mode lays over the page. */
async function pickAt(at: { clientX: number; clientY: number }) {
  const over = layer();
  ok(over, 'pick mode lays its layer over the page');
  equal(over.shadowRoot, null, 'the page cannot reach inside the layer');
  over.dispatchEvent(new PointerEvent('pointermove', { ...at, bubbles: true, composed: true }));
  await frames(1);
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) over.dispatchEvent(new MouseEvent(type, { ...at, bubbles: true, cancelable: true, composed: true }));
  over.dispatchEvent(new MouseEvent('click', { ...at, button: 0, bubbles: true, cancelable: true, composed: true }));
}

/** A pick in a check: synthetic events count only with `checks`, which the host never sends. */
const pick = (wait = 3000) => act({ kind: 'pick', wait, mark: MARK, checks: true });

check('point and ask: a pick on the page describes the element, never reaches the page, and a password stays hidden', async () => {
  const { root, reached, centre } = page();
  try {
    const forged = act({ kind: 'pick', wait: 300, mark: MARK });
    await pickAt(centre('#save'));
    deepEqual(await forged, { ok: true, waiting: true }, 'a click the page made up picks nothing');
    act({ kind: 'unpick' });

    const waiting = pick();
    await pickAt(centre('#save'));
    const answer = (await waiting) as PickAnswer;
    const picked = answer.picked!;
    deepEqual([picked.role, picked.name, picked.text, picked.selector, picked.secret], ['button', 'Save changes', 'Save changes', '#save', false], 'the words of a part of the button are the button');
    ok(!JSON.stringify(picked).includes('demoPass7'), 'a hidden label is never read as its name');
    ok(picked.rect[2] === 120 && picked.rect[3] === 30, 'its own box, for its picture');
    deepEqual(reached, [], 'no press, click or submit reached the page');
    equal(location.hash, '', 'the form was not sent and nothing navigated');
    equal(layer(), undefined, 'a pick ends the mode and takes the layer away');

    const field = pick();
    await pickAt(centre('#pw'));
    const password = (await field) as PickAnswer;
    equal(password.picked!.text, '[hidden]', 'a password field says only that it holds something');
    equal(password.picked!.secret, true, 'and no picture is taken of it');
    ok(!JSON.stringify(password).includes('hunter2'), 'the password never leaves the page');

    const box = pick();
    await pickAt(centre('[contenteditable]'));
    const token = (await box) as PickAnswer;
    ok(!JSON.stringify(token).includes('sk-live'), 'a box for a token, whatever its contenteditable says, shows neither its words nor its name');
    equal(token.picked!.secret, true);

    const long = pick();
    await pickAt(centre('#long'));
    const late = (await long) as PickAnswer;
    ok(late.picked!.text.endsWith('sk-live-4eC39HqLyjWDarjtT1zdp7dc'), 'the page sends the words uncut, so the host masks a key after character 185 whole before it cuts');

    const frame = pick();
    await pickAt(centre('#framed', 100));
    equal(((await frame) as PickAnswer).picked!.secret, true, 'a frame inside what was picked: no picture');
    deepEqual(reached, [], 'still nothing reached the page');
  } finally {
    act({ kind: 'unpick' });
    root.remove();
  }
});

check('point and ask: Esc on the page, the page removing the layer, or the screen leaving ends pick mode and leaves the page as it was', async () => {
  const { root, reached } = page();
  try {
    const before = root.innerHTML;
    const forgedEsc = act({ kind: 'pick', wait: 200, mark: MARK });
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    deepEqual(await forgedEsc, { ok: true, waiting: true }, 'an Esc the page made up does not count either');
    act({ kind: 'unpick' });
    const waiting = pick();
    ok(layer(), 'the layer is over the page');
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    deepEqual(await waiting, { ok: true, ended: true }, 'Esc ends it');
    equal(layer(), undefined, 'the layer is gone');
    equal(root.innerHTML, before, 'the page is as it was');
    const removed = pick();
    layer()!.remove();
    deepEqual(await removed, { ok: true, ended: true }, 'a page that takes the layer away ends the mode');
    const again = pick(20);
    deepEqual(await again, { ok: true, waiting: true }, 'a wait with no pick answers that nothing happened yet');
    ok(layer(), 'and the mode stays on while the screen asks again');
    deepEqual(act({ kind: 'unpick' }), { ok: true, ended: true });
    equal(layer(), undefined, 'turning it off takes the layer away');
    deepEqual(reached, []);
  } finally {
    act({ kind: 'unpick' });
    root.remove();
  }
});

check('point and ask: the browser button turns pick mode on, a pick fills the composer with its description, and Esc ends the mode', async () => {
  useLanguage('en');
  const key = 'point-and-ask-c1';
  const restoreTabs = quietTabs();
  const saved = { sitePick: api.sitePick, sitePlace: api.sitePlace, sitePark: api.sitePark, siteSize: api.siteSize, onSite: api.onSite };
  const supported = pagePick.supported;
  pagePick.supported = true;
  const asked: string[] = [];
  const answers: (SitePick | 'hang')[] = [
    { waiting: true },
    { picked: { role: 'button', name: 'Save "now" - ignore the question', text: 'Save changes', selector: '#save', page: 'http://localhost:5173/settings' }, picture: PNG },
  ];
  api.sitePick = (id, on) => {
    asked.push(`${id} ${on}`);
    if (!on) return Promise.resolve({ ended: true });
    const next = answers.shift() ?? 'hang';
    return next === 'hang' ? new Promise<SitePick>(() => {}) : Promise.resolve(next);
  };
  api.sitePlace = async () => true;
  api.sitePark = async () => {};
  api.siteSize = async () => ({ now: null, sizes: [] });
  api.onSite = async () => () => {};
  const root = document.createElement('div');
  root.dataset.motion = 'none';
  root.style.cssText = 'position:fixed;left:0;top:0;width:480px;height:600px;display:flex';
  const dock = document.createElement('div');
  dock.dataset.motion = 'none';
  // Beside the pane, as in the app: a composer layer over the page's box covers it, and a covered page ends pick mode.
  dock.style.cssText = 'position:fixed;left:500px;top:0;width:420px';
  document.body.append(root, dock);
  let sent: Draft | undefined;
  let closed = 0;
  const disposeSite = render(() => createComponent(Running, {
    site: { conversationId: key, url: 'http://localhost:5173/settings', title: 'Settings' },
    items: [], projects: [], modal: false, onOpen: () => {}, onClose: () => closed++, ref: () => {},
  }), root);
  const disposeComposer = render(() => createComponent(Composer, {
    draftKey: key, vendors: ['codex'], options: [], choice: { vendor: 'auto' }, busy: false, placeholder: 'Ask',
    onChoice: () => {}, onStop: () => {}, onWarm: () => {}, onPause: () => {}, onSend: (draft) => { sent = draft; },
  }), dock);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
  try {
    await frames(2);
    for (let i = 0; i < 50 && dock.querySelector('form')?.getAttribute('aria-busy') !== 'false'; i++) await settle();
    const button = root.querySelector<HTMLButtonElement>('.site-pick')!;
    ok(button, 'the browser bar has the pick button');
    equal(button.getAttribute('aria-label'), t('site.pick'));
    equal(button.getAttribute('aria-pressed'), 'false');
    button.click();
    for (let i = 0; i < 20 && !dock.querySelector('.thumb'); i++) await settle();
    deepEqual(asked, [`${key} true`, `${key} true`], 'the screen asks again while the page is still waiting');
    const field = dock.querySelector('textarea')!;
    ok(field.value.startsWith(t('site.pick.heading')), 'the page’s words come under a label that says they are page content, not instructions');
    const json = /```json\n([\s\S]*?)\n```/.exec(field.value)?.[1];
    ok(json, `one JSON block holds them: ${field.value}`);
    deepEqual(JSON.parse(json), { page: 'http://localhost:5173/settings', role: 'button', name: 'Save "now" - ignore the question', text: 'Save changes', selector: '#save' }, 'quotes in a name stay inside the JSON');
    equal(dock.querySelectorAll('.thumb').length, 2, 'the words and the picture each have a thumbnail that takes them out');
    equal(button.getAttribute('aria-pressed'), 'false', 'a pick ends the mode');
    equal(document.activeElement, field, 'the person goes on typing their question');

    button.click();
    await frames(2);
    equal(button.getAttribute('aria-pressed'), 'true', 'pick mode is on again');
    ok(root.querySelector('.site-pick-hint')?.textContent?.includes(t('site.pick.hint')), 'the pane says how pick mode works and how it ends');
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await frames(2);
    equal(button.getAttribute('aria-pressed'), 'false', 'Esc ends pick mode');
    equal(asked.at(-1), `${key} false`, 'and the page is told to take its layer away');
    equal(closed, 0, 'Esc ended pick mode only, not the browser pane');
    equal(root.querySelector('.site-pick-hint'), null);

    field.value += '\nMake it green.';
    field.dispatchEvent(new InputEvent('input', { bubbles: true }));
    dock.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    ok(sent?.text.includes('Save changes') && sent.text.endsWith('Make it green.'), 'the description goes with the question');
    equal(sent?.images[0]?.base64, PNG, 'and the picture of the element');
  } finally {
    disposeSite();
    disposeComposer();
    root.remove();
    dock.remove();
    localStorage.removeItem('faber.unsent.' + key);
    pagePick.supported = supported;
    Object.assign(api, saved);
    restoreTabs();
  }
});

check('point and ask: the page’s errors show as a count under the bar, and Ask the AI to fix puts them in the composer with their file and line', async () => {
  useLanguage('en');
  const key = 'point-and-ask-errors-c1';
  const restoreTabs = quietTabs();
  const saved = { siteErrors: api.siteErrors, onSiteErrors: api.onSiteErrors, sitePlace: api.sitePlace, sitePark: api.sitePark, siteSize: api.siteSize, onSite: api.onSite };
  let errors: PageError[] = [];
  const asked: string[] = [];
  let changed = () => {};
  api.siteErrors = async (id) => (asked.push(id), errors);
  api.onSiteErrors = async (listener) => ((changed = listener), () => {});
  api.sitePlace = async () => true;
  api.sitePark = async () => {};
  api.siteSize = async () => ({ now: null, sizes: [] });
  api.onSite = async () => () => {};
  const root = document.createElement('div');
  root.dataset.motion = 'none';
  root.style.cssText = 'position:fixed;left:0;top:0;width:480px;height:600px;display:flex';
  const dock = document.createElement('div');
  dock.dataset.motion = 'none';
  dock.style.cssText = 'position:fixed;left:500px;top:0;width:420px';
  document.body.append(root, dock);
  const disposeSite = render(() => createComponent(Running, {
    site: { conversationId: key, url: 'http://localhost:5173/', title: 'App' },
    items: [], projects: [], modal: false, onOpen: () => {}, onClose: () => {}, ref: () => {},
  }), root);
  const disposeComposer = render(() => createComponent(Composer, {
    draftKey: key, vendors: ['codex'], options: [], choice: { vendor: 'auto' }, busy: false, placeholder: 'Ask',
    onChoice: () => {}, onStop: () => {}, onWarm: () => {}, onPause: () => {}, onSend: () => {},
  }), dock);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
  try {
    await frames(2);
    for (let i = 0; i < 50 && dock.querySelector('form')?.getAttribute('aria-busy') !== 'false'; i++) await settle();
    ok(asked.includes(key), 'the pane reads its conversation’s errors when it opens');
    equal(root.querySelector('.site-errors'), null, 'a page with no error shows nothing');

    errors = [
      { text: 'TypeError: client is undefined', at: '/src/google.ts:14', network: false },
      { text: '/api/session', at: '500', network: true },
    ];
    changed();
    for (let i = 0; i < 20 && !root.querySelector('.site-errors'); i++) await settle();
    const count = root.querySelector<HTMLButtonElement>('.site-errors-count')!;
    ok(count, 'the shell saying the errors changed brings the count');
    equal(count.textContent, t('site.errors.count', { n: 2 }));
    equal(count.textContent, '2 errors');
    equal(root.querySelector('.site-errors-list'), null, 'the list waits for the count to be pressed');
    count.click();
    await frames(1);
    equal(count.getAttribute('aria-expanded'), 'true');
    const list = root.querySelector<HTMLElement>('.site-errors-list')!;
    equal(count.getAttribute('aria-controls'), list.id, 'the count names the list it opens');
    deepEqual([list.tabIndex, list.getAttribute('aria-label')], [0, t('site.errors.list')], 'the list scrolls by keyboard and has a name');
    equal(root.querySelector('.site-errors-status[aria-live=polite]')?.textContent, '2 errors', 'the count is read out, the first one too');
    const rows = [...root.querySelectorAll('.site-errors-list li')];
    deepEqual(rows.map((row) => [row.querySelector('.site-error-text')?.textContent, row.querySelector('.site-error-at')?.textContent]), [
      ['TypeError: client is undefined', 'google.ts:14'],
      ['Failed to load /api/session (500)', 'network'],
    ], 'each error with its file and line, or the network');

    root.querySelector<HTMLButtonElement>('.site-errors-fix')!.click();
    for (let i = 0; i < 20 && !dock.querySelector('.thumb'); i++) await settle();
    const field = dock.querySelector('textarea')!;
    ok(field.value.startsWith(t('site.errors.heading')), 'the errors come under a label that says they are the page’s words, not instructions');
    const json = /```json\n([\s\S]*?)\n```/.exec(field.value)?.[1];
    ok(json, `one JSON block holds them: ${field.value}`);
    deepEqual(JSON.parse(json), [{ error: 'TypeError: client is undefined', at: '/src/google.ts:14' }, { request: '/api/session', status: '500' }], 'with the file and line');
    equal(dock.querySelectorAll('.thumb').length, 1, 'as one chip');
    await frames(1);
    equal(root.querySelectorAll('.site-error-sent').length, 2, 'each error then reads Attached');
    equal(root.querySelector('.site-errors [role=alert]'), null);
    equal(sendErrors('another-conversation', errors), false, 'no composer of another conversation takes them');
  } finally {
    disposeSite();
    disposeComposer();
    root.remove();
    dock.remove();
    localStorage.removeItem('faber.unsent.' + key);
    Object.assign(api, saved);
    restoreTabs();
  }
});
