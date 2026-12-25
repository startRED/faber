// What Faber asks over a page of its browser, with no window: whose words, in which order, and who is never asked.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import catalog from '../../../ui/locales/browser-questions.json' with { type: 'json' };
import type { Card, Question, Said } from '../../../src/desktop/pane/card.ts';
import { cardBox, certificateQuestion, isDark, messageQuestion, pickedCertificate, siteName, wordsIn } from '../../../src/desktop/pane/question-rules.ts';
import { createPatience, createQuestions } from '../../../src/desktop/pane/questions.ts';

const words = wordsIn('en');
const box = { x: 100, y: 50, width: 600, height: 400 };
const settle = () => new Promise((done) => setImmediate(done));

function world() {
  const cards: { asked: Question; open: boolean; say(said: Said): void }[] = [];
  let back = 0;
  const questions = createQuestions(async (_over, drawn) => {
    const said = Promise.withResolvers<Said | null>();
    const card = { asked: (drawn as { question: Question }).question, open: true, say: said.resolve };
    cards.push(card);
    return {
      place() {}, count() {}, focus() {}, next: () => said.promise,
      close() {
        card.open = false;
        said.resolve(null);
      },
    } satisfies Card;
  }, () => void (back += 1));
  return { questions, cards, backs: () => back };
}
const question = (title: string): Question => ({ title, buttons: [{ id: 'ok', label: 'OK', main: true }] });
const ok: Said = { id: 'ok', values: [] };

test('questions come one at a time, in order', async () => {
  const { questions, cards, backs } = world();
  questions.place(box);
  const [first, second] = [questions.ask(question('one')), questions.ask(question('two'))];
  await settle();
  assert.deepEqual(cards.map((card) => card.asked.title), ['one']);
  cards[0]?.say(ok);
  assert.deepEqual(await first, ok);
  await settle();
  assert.deepEqual(cards.map((card) => [card.asked.title, card.open]), [['one', false], ['two', true]]);
  cards[1]?.say(ok);
  assert.deepEqual(await second, ok);
  assert.equal(backs(), 2, 'the page has the keys again');
});

test('a page nobody sees is never asked for, and one that goes takes every question along', async () => {
  const { questions, cards } = world();
  assert.equal(await questions.ask(question('unseen')), null);
  questions.place(box);
  const [shown, waiting] = [questions.ask(question('shown')), questions.ask(question('waiting'))];
  await settle();
  questions.drop();
  assert.deepEqual([await shown, await waiting], [null, null]);
  assert.deepEqual(cards.map((card) => [card.asked.title, card.open]), [['shown', false]]);
  const hidden = questions.ask(question('hidden'));
  await settle();
  questions.place(null);
  assert.equal(await hidden, null);
});

test('a page that asks before it is in view is waited for, for a moment', async () => {
  const { questions, cards } = world();
  const early = questions.ask(question('early'), 60_000);
  await settle();
  assert.equal(cards.length, 0);
  questions.place(box);
  await settle();
  cards[0]?.say(ok);
  assert.deepEqual(await early, ok);
  questions.place(null);
  assert.equal(await questions.ask(question('never seen'), 5), null);
  const left = questions.ask(question('its page went'), 60_000);
  questions.drop();
  assert.equal(await left, null);
  assert.equal(cards.length, 1);
});

test('only an unseen timeout offers another chance on the same page', async () => {
  const { questions } = world();
  let missed = 0;
  const ask = () => questions.ask(question('certificate'), 5, () => missed++);
  const old = ask();
  questions.drop();
  await old;
  assert.equal(missed, 0);
  await ask();
  assert.equal(missed, 1);
});

test('three questions the person closes silence a page, and ones nobody saw do not', async () => {
  const { questions, cards } = world();
  const patience = createPatience(questions);
  for (let turn = 0; turn < 4; turn += 1) {
    const unseen = patience.ask(question('unseen'));
    questions.drop();
    assert.equal(await unseen, null);
  }
  questions.place(box);
  const answered = async (said: Said) => {
    const asked = patience.ask(question('seen'));
    await settle();
    cards.at(-1)?.say(said);
    return asked;
  };
  const closed: Said = { id: '', values: [] };
  assert.deepEqual(await answered(ok), ok, 'the first one the person sees');
  for (let turn = 0; turn < 3; turn += 1) assert.deepEqual(await answered(closed), closed);
  assert.equal(await patience.ask(question('one too many')), null);
  assert.equal(cards.length, 4);
  patience.again();
  assert.deepEqual(await answered(ok), ok);
});

test('a certificate goes only when it was picked and sent', () => {
  const list = [{ subjectName: 'ANA', issuerName: 'AC', validExpiry: 1_900_000_000 }, { subjectName: 'WORK', issuerName: 'AC', validExpiry: 1_900_000_000 }];
  const asked = certificateQuestion(words, 'en', 'bank.example', list);
  assert.equal(asked.buttons.find((button) => button.main)?.id, '', 'Enter sends nothing');
  assert.deepEqual(asked.choices?.map((choice) => choice.title), ['ANA', 'WORK']);
  assert.equal(pickedCertificate({ id: 'send', values: [], choice: 1 }, list), list[1]);
  for (const said of [null, { id: '', values: [], choice: 1 }, { id: 'send', values: [], choice: -1 }, { id: 'send', values: [], choice: 2 }]) {
    assert.equal(pickedCertificate(said, list), null);
  }
});

test('a message names its site, and can be silenced from the second one on', () => {
  const asked = { kind: 'prompt', site: 'shop.example', text: 'name?', value: 'Ana', again: false };
  const first = messageQuestion(words, asked);
  assert.equal(first.title, 'shop.example says');
  assert.deepEqual([first.fields?.[0]?.value, first.check], ['Ana', null]);
  assert.ok(messageQuestion(words, { ...asked, again: true }).check);
  assert.equal(messageQuestion(words, { ...asked, kind: 'alert' }).buttons.length, 1);
  assert.ok((messageQuestion(words, { ...asked, text: 'x'.repeat(100_000) }).text?.length ?? 0) < 6000);
});

test('a site is named by the host the network knows', () => {
  assert.equal(siteName('https://xn--pple-43d.com/login', words), 'xn--pple-43d.com');
  assert.equal(siteName('https://аpple.com/', words), 'xn--pple-43d.com');
  assert.equal(siteName('127.0.0.1:8443', words), '127.0.0.1:8443');
  assert.equal(siteName('about:blank', words), 'This page');
  assert.equal(siteName('', words), 'This page');
});

test('a card stays inside the page it is about', () => {
  assert.deepEqual(cardBox(box, 200, false), { x: 190, y: 58, width: 420, height: 200 });
  assert.deepEqual(cardBox({ x: 0, y: 0, width: 200, height: 100 }, 500, false), { x: 8, y: 8, width: 184, height: 84 });
  assert.deepEqual(cardBox(box, 44, true), { x: 352, y: 58, width: 340, height: 44 });
  assert.deepEqual([isDark('#08080a'), isDark('#f4f1ea')], [true, false]);
});

test('every language has every word, with the same holes', () => {
  const holes = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
  for (const [language, own] of Object.entries(catalog)) {
    assert.deepEqual(Object.keys(own), Object.keys(catalog.en), language);
    for (const [key, text] of Object.entries(own)) assert.deepEqual(holes(text), holes(catalog.en[key as keyof typeof catalog.en]), `${language} ${key}`);
  }
  assert.equal(wordsIn('pt_PT')('cancel'), 'Cancelar');
  assert.equal(wordsIn('ja')('cancel'), 'Cancel');
});
