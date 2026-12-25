// The menu, the bar that looks for words and what a person allowed a site, with no window.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import type { Card, Said } from '../../../src/desktop/pane/card.ts';
import { createFind } from '../../../src/desktop/pane/find.ts';
import { type MenuActs, menuOf } from '../../../src/desktop/pane/menu.ts';
import { siteKey } from '../../../src/desktop/pane/policy.ts';
import { asksPerson, permissionQuestion, privateQuestion, signInQuestion, wordsIn } from '../../../src/desktop/pane/question-rules.ts';
import { keyIn } from '../../../src/desktop/pane/shortcuts.ts';
import { createTrust, mayPass } from '../../../src/desktop/pane/trust.ts';

const words = wordsIn('en');
const can = { canUndo: true, canRedo: false, canCut: true, canCopy: true, canPaste: true, canDelete: true, canSelectAll: true, canEditRichly: false };
const bare = { x: 1, y: 2, linkURL: '', mediaType: 'none' as const, hasImageContents: false, srcURL: '', isEditable: false, selectionText: '', editFlags: can };
const names = (items: { label?: string }[]) => items.map((item) => item.label ?? '-');

test('the menu offers what fits the place, and nothing that opens a window or saves a file', () => {
  const did: unknown[] = [];
  const note = (name: string) => (...given: unknown[]) => void did.push([name, ...given]);
  const acts = { key: note('key'), find: note('find'), print: note('print'), copyText: note('text'), copyImage: note('image'), edit: note('edit') } as MenuActs;
  const menu = (on: object) => menuOf(words, { ...bare, ...on }, { back: false, forward: true }, acts);
  const page = menu({});
  assert.deepEqual(names(page), ['Back', 'Forward', 'Reload', '-', 'Find…', 'Print…']);
  assert.deepEqual(page.slice(0, 2).map((item) => item.enabled), [false, true]);
  const picture = menu({ linkURL: 'https://a.test/', mediaType: 'image', hasImageContents: true, srcURL: 'https://a.test/p.png' });
  assert.deepEqual(names(picture), ['Copy link', '-', 'Copy image', 'Copy image address']);
  for (const item of picture) item.click?.();
  assert.deepEqual(did, [['text', 'https://a.test/'], ['image', 1, 2], ['text', 'https://a.test/p.png']]);
  assert.deepEqual(names(menu({ linkURL: 'javascript:alert(1)', selectionText: 'some words' })), ['Copy']);
  const field = menu({ isEditable: true, selectionText: 'x' });
  assert.deepEqual(names(field), ['Undo', 'Redo', '-', 'Cut', 'Copy', 'Paste', 'Paste as plain text', 'Select all']);
  assert.equal(field[1]?.enabled, false);
});

test('the bar looks as the person types, goes on from there and leaves with the page', async () => {
  const asked: unknown[] = [];
  const page = Object.assign(new EventEmitter(), {
    findInPage: (text: string, options: object) => asked.push([text, options]), stopFindInPage: (what: string) => void asked.push(what), isDestroyed: () => false,
  });
  let say: (said: Said | null) => void = () => {};
  const counts: string[] = [];
  let open = 0;
  let back = 0;
  const card: Card = {
    place() {}, focus() {}, count: (text) => void counts.push(text), close: () => say(null),
    next: () => new Promise((done) => { say = done; }),
  };
  const find = createFind(page as never, () => words, async () => {
    open += 1;
    return card;
  }, () => void (back += 1));
  const turn = () => new Promise((done) => setImmediate(done));
  await find.open();
  assert.equal(open, 0, 'no page to look at');
  find.place({ x: 0, y: 0, width: 500, height: 500 });
  void find.open();
  await turn();
  say({ id: 'typed', values: ['apple'] });
  await turn();
  say({ id: 'previous', values: ['apple'] });
  await turn();
  find.step(true);
  assert.deepEqual(asked, [['apple', { forward: true, findNext: true }], ['apple', { forward: false, findNext: false }], ['apple', { forward: true, findNext: false }]]);
  page.emit('found-in-page', {}, { finalUpdate: true, activeMatchOrdinal: 2, matches: 7 });
  assert.deepEqual(counts, ['2 of 7']);
  say({ id: 'close', values: [] });
  await turn();
  assert.deepEqual([asked.at(-1), back, page.listenerCount('found-in-page')], ['keepSelection', 1, 0]);
  void find.open();
  await turn();
  find.place(null);
  await turn();
  assert.deepEqual([open, back], [2, 1], 'the page went: the keys are not taken from where they are now');
});

test('what a person allows is one site\'s, one certificate\'s, and goes with the profile', () => {
  const trust = createTrust();
  trust.pass('a.test', 'sha256/one');
  assert.deepEqual([trust.passes('a.test', 'sha256/one'), trust.passes('a.test', 'sha256/two'), trust.passes('b.test', 'sha256/one')], [true, false, false]);
  trust.decide('https://a.test/map?x=1', 'geolocation', true);
  assert.deepEqual([trust.answer('https://a.test/', 'geolocation'), trust.answer('https://a.test/', 'notifications')], [true, undefined]);
  assert.deepEqual(['http://a.test/', 'https://a.test:8443/', 'https://b.a.test/'].map((address) => trust.answer(address, 'geolocation')), [undefined, undefined, undefined]);
  trust.clear();
  assert.deepEqual([trust.passes('a.test', 'sha256/one'), trust.answer('https://a.test/', 'geolocation')], [false, undefined]);
  assert.deepEqual([mayPass('net::ERR_CERT_AUTHORITY_INVALID'), mayPass('net::ERR_CERT_REVOKED'), mayPass('ERR_CERT_REVOKED')], [true, false, false]);
});

test('Enter is always the careful answer, except to a password the person typed', () => {
  const main = (question: { buttons: { id: string; main?: boolean }[] }) => question.buttons.find((button) => button.main)?.id;
  assert.equal(main(privateQuestion(words, 'a.test', 'net::ERR_CERT_DATE_INVALID')), '');
  assert.equal(main(permissionQuestion(words, 'a.test', 'geolocation')), 'block');
  assert.equal(main(signInQuestion(words, { site: 'a.test', proxy: false, open: true })), 'send');
  assert.match(signInQuestion(words, { site: 'a.test', proxy: false, open: true }).text ?? '', /not protected/);
  assert.deepEqual(['geolocation', 'notifications', 'media', 'clipboard-read', 'toString'].map(asksPerson), [true, true, false, false, false]);
});

test('a key counts only as the listener tells it', () => {
  assert.equal(keyIn('Runtime.bindingCalled', { name: 'faberKey', payload: 'c f' }), 'find');
  for (const [method, params] of [
    ['Runtime.bindingCalled', { name: 'other', payload: 'c f' }], ['Runtime.bindingCalled', { name: 'faberKey', payload: 'constructor' }], ['Runtime.consoleAPICalled', { name: 'faberKey', payload: 'c f' }],
    ['Runtime.bindingCalled', null],
  ] as const) assert.equal(keyIn(method, params), null);
});

test('F5 is the browser\'s, as Ctrl+R', () => {
  const press = { type: 'keyDown', key: 'F5', code: 'F5', control: false, shift: false, alt: false, meta: false };
  assert.equal(siteKey(press), 'reload');
  assert.equal(siteKey({ ...press, control: true }), null, 'Ctrl+F5 is the window\'s');
});
