// The name a conversation gets after its first answer. Ported from `engine/tests/title.rs` and the rename case of
// `running.rs`.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import type { SideQuestion } from '../../../src/contract/ports.ts';
import { titleOf, typedTitle } from '../../../src/engine/conversations/title.ts';
import { cleanTitle } from '../../../src/engine/turns/naming.ts';
import type { SendRequest } from '../../../src/shared/engine.ts';
import type { Settings } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { type DeskOptions, openDesk, settled } from './support/desk.ts';

const root = temporaryFolder('titles');
let desks = 0;

test('a title is six words without quotes or invisible characters, and a link alone is named by its site in the person\'s language without its secrets', () => {
  assert.equal(cleanTitle('"Um título\u{202e} curto com seis palavras extras"\n'), 'Um título curto com seis palavras');
  assert.equal(cleanTitle('\n\u{200b}""'), '');
  assert.equal(cleanTitle('a'.repeat(200)).length, 120);
  for (const [language, expected] of [['en', 'Link: example.com'], ['pt-BR', 'Link: example.com'], ['es', 'Enlace: example.com'], ['fr', 'Lien : example.com'], ['de', 'Link: example.com'], ['unknown', 'Link: example.com']] as const) {
    assert.equal(titleOf('https://user:secret@example.com/private?q=secret#fragment', language), expected, language);
  }
  assert.equal(titleOf('Explain https://example.com', 'es'), 'Explain https://example.com');
});

test('a typed name keeps no character nobody sees, and keeps the joiners that spell Persian and emoji', () => {
  assert.equal(typedTitle('  A\u{7}B\u{202e}C\u{200b}D\u{2028}E\u{2029}\n '), 'ABCDE');
  assert.equal(typedTitle('\u{7}\u{200b} \u{202e}'), '');
  for (const spelled of ['\u{646}\u{627}\u{645}\u{647}\u{200c}\u{627}\u{6cc}', '\u{1f468}\u{200d}\u{1f469}\u{200d}\u{1f467}']) assert.equal(typedTitle(spelled), spelled);
});

const desk = async (settings: Settings = {}, options: Partial<DeskOptions> = {}) => {
  const off = new Set<string>();
  const d = await openDesk({ folder: join(root, String((desks += 1))), settings, world: { switches: { automatic: (name: string) => !off.has(`automatic:${name}`), off: (name: string) => off.has(name) } as never }, ...options });
  const asked: SideQuestion[] = [];
  const model = { answer: '"Consertar o computador de casa agora mesmo"' as string | null, meanwhile: (): void => {} };
  Object.assign(d.s.sessions, { ask: async (question: SideQuestion) => (question.part === 'title' ? (asked.push(question), model.meanwhile(), model.answer) : null) });
  const send = async (text: string, more: Partial<SendRequest> = {}): Promise<string> => {
    const id = await d.s.turns.send({ area: 'chat', text, images: [], files: [], choice: { vendor: 'claude' }, ...more } as SendRequest);
    await settled();
    return id;
  };
  const answered = async (id: string): Promise<void> => {
    d.done(id);
    await settled();
  };
  const title = (id: string): string | undefined => d.s.conversations.get(id)?.title;
  return { d, off, asked, model, send, answered, title };
};

test('the title is asked once, after the first answer and not before, in the message\'s language with the Settings language for links and code', async () => {
  const t = await desk({ language: 'pt-BR' });
  const id = await t.send('Meu computador não liga');
  assert.equal(t.asked.length, 0, 'nothing runs before the first answer');
  await t.answered(id);
  assert.equal(t.title(id), 'Consertar o computador de casa agora');
  const [question] = t.asked;
  for (const said of [/language of the first user message/, /only links or code/]) assert.match(question?.instructions ?? '', said);
  assert.match(question?.text ?? '', /Settings language: pt-BR/);
  assert.match(question?.text ?? '', /Meu computador não liga/);
  assert.equal(question?.withinMs, 30_000, 'a later answer is no answer');
  await t.send('E agora?', { conversationId: id });
  await t.answered(id);
  assert.equal(t.asked.length, 1);
});

test('controls disappear before counting title words', () => {
  assert.equal(cleanTitle('Project\nReview two three four five six seven'), 'ProjectReview two three four five six');
});

test('a repeated router title ends naming', async () => {
  const t = await desk();
  const id = await t.send('Short request');
  t.d.s.conversations.title(id, 'Short request', 'router');
  await t.answered(id);
  assert.equal(t.asked.length, 0);
  assert.equal(t.title(id), 'Short request');
});

test('the title reads the first exchange only, and a branch, a started or a picked up conversation is not named', async () => {
  const t = await desk();
  const id = await t.send('Primeira mensagem');
  t.d.s.conversations.edit(id, 'turns', (c) => void (c.messages as object[]).push({ id: 'next', role: 'user', text: 'Newer message', at: 9 }));
  await t.answered(id);
  assert.equal(t.asked.length, 1);
  assert.doesNotMatch(t.asked[0]?.text ?? '', /Newer message/);
  for (const more of [{ branchOf: { conversationId: id, messageId: 'm' } }, { startedBy: { conversationId: id } }, { sessions: { claude: 'kept' } }]) {
    const { id: other } = t.d.s.conversations.create({ area: 'chat', choice: { vendor: 'claude' }, ...(more as object) });
    await t.send('Imported name', { conversationId: other });
    await t.answered(other);
    assert.equal(t.asked.length, 1, JSON.stringify(more));
  }
});

test('a name the person typed wins over the model\'s, even when it is the first one again, and so does a name changed meanwhile', async () => {
  const t = await desk();
  const typed = await t.send('Original name');
  await t.d.call('rename', { id: typed, title: 'My name' });
  await t.d.call('rename', { id: typed, title: 'Original name' });
  await t.answered(typed);
  assert.equal(t.title(typed), 'Original name');
  const changed = await t.send('Another name');
  t.d.s.conversations.title(changed, 'Changed elsewhere', 'router');
  await t.answered(changed);
  assert.equal(t.title(changed), 'Changed elsewhere');
  const late = await t.send('Third name');
  t.model.meanwhile = () => t.d.s.conversations.title(late, 'Changed while asking', 'router');
  await t.answered(late);
  assert.equal(t.title(late), 'Changed while asking');
});

test('an account with no quota or billed per use is never asked for a title', async () => {
  const t = await desk();
  const kinds: unknown[] = [];
  let why: string | null = null;
  const { whyNot } = t.d.s.routing;
  Object.assign(t.d.s.routing, { whyNot: (vendor: never, model: never, byHand: never, kind: string) => (kind === 'background' ? (kinds.push(kind), why) : whyNot(vendor, model, byHand, kind as never)) });
  for (why of ['error.quotaOut', 'error.billedPerUse']) {
    const id = await t.send('No paid titles');
    await t.answered(id);
    assert.deepEqual([t.asked.length, t.title(id)], [0, 'No paid titles'], why);
  }
  assert.ok(kinds.length > 0);
});

test('with titles turned off the start of the message stays and nobody is asked, whether it was off at the start or since', async () => {
  const t = await desk();
  t.off.add('title');
  const id = await t.send('Why is the sky blue?');
  await t.answered(id);
  t.off.delete('title');
  t.off.add('automatic:title');
  const since = await t.send('Why is the sea blue?');
  await t.answered(since);
  assert.deepEqual([t.asked.length, t.title(id), t.title(since)], [0, 'Why is the sky blue?', 'Why is the sea blue?']);
});
