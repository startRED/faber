// The title a conversation gets once, from its first exchange (the first engine's `tests/title.rs`). Left out: a run that
// replaces the router starts no title (`opts.ask`, which only its own tests set), and a benchmark run without titles
// (`tests/node/engine/switches.test.ts` has the switches).
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import type { SendRequest } from '../../../src/shared/engine.ts';
import { titleOf, typedTitle } from '../../../src/engine/conversations/title.ts';
import { cleanTitle } from '../../../src/engine/turns/naming.ts';
import { type DeskOptions, openDesk, settled } from './support/desk.ts';

/** A desk whose cheapest model answers a title when `answer` is called. */
const deskOf = async (t: TestContext, options: Partial<DeskOptions> = {}) => {
  const folder = await mkdtemp(join(process.env['FABER_TEST_TMP'] ?? tmpdir(), 'title-'));
  const desk = await openDesk({ folder, ...options });
  t.after(async () => {
    await desk.engine.stop();
    await rm(folder, { recursive: true, force: true, maxRetries: 5 });
  });
  const asked: { readonly instructions: string; readonly text: string; readonly withinMs: number; readonly model: string; readonly stop?: AbortSignal; answer(title: string | null): Promise<void> }[] = [];
  Object.assign(desk.s.sessions, {
    ask: (request: { instructions: string; text: string; withinMs: number; model: string; stop?: AbortSignal }) => {
      const { promise, resolve } = Promise.withResolvers<string | null>();
      asked.push({ ...request, answer: async (title) => (resolve(title), settled()) });
      return promise;
    },
  });
  Object.assign(desk.s.switches, { automatic: () => true });
  const send = async (text: string, more: Partial<SendRequest> = {}): Promise<string> => {
    const id = await desk.s.turns.send({ area: 'chat', text, images: [], files: [], choice: { vendor: 'claude' }, ...more } as SendRequest);
    await settled();
    return id;
  };
  const answers = async (id: string, text = 'Vamos resolver isso.', ok = true): Promise<void> => {
    desk.says(id, { type: 'text', text });
    desk.done(id, ok);
    await settled();
  };
  const title = (id: string): string | undefined => desk.s.conversations.get(id)?.title;
  return { desk, asked, send, answers, title };
};

test('a title has six words, no quotes and nothing unseen; a link alone gives its site in the language of the screen', () => {
  assert.equal(cleanTitle('"Um título\u{202e} curto com seis palavras extras"\n'), 'Um título curto com seis palavras');
  assert.equal(cleanTitle('\n\u{200b}""'), '');
  assert.equal(cleanTitle('a'.repeat(200)).length, 120);
  for (const [language, expected] of [['en', 'Link: example.com'], ['pt-BR', 'Link: example.com'], ['es', 'Enlace: example.com'], ['fr', 'Lien : example.com'], ['de', 'Link: example.com'], ['unknown', 'Link: example.com']]) {
    assert.equal(titleOf('https://user:secret@example.com/private?q=secret#fragment', language), expected);
  }
  assert.equal(titleOf('Explain https://example.com', 'es'), 'Explain https://example.com');
  assert.equal(typedTitle(' \u{200b} '), '');
  // A long request keeps whole words and says it goes on; one word with no end is cut where the room ends.
  assert.equal(titleOf('Copie contato.html para equipe2.html usando um comando do terminal'), 'Copie contato.html para equipe2.html usando um comando do…');
  assert.equal(titleOf('a'.repeat(80)), `${'a'.repeat(59)}…`);
});

test('the first answer names it once, from the first exchange alone', async (t) => {
  const { desk, asked, send, answers, title } = await deskOf(t, { settings: { language: 'pt-BR' } });
  const id = await send('Meu computador não liga');
  assert.deepEqual([title(id), asked.length], ['Meu computador não liga', 0], 'nothing runs before the first answer');
  await answers(id);
  assert.equal(asked.length, 1);
  const { instructions, text, withinMs } = asked[0]!;
  assert.match(instructions, /language of the first user message.*only links or code/s);
  assert.match(text, /^Settings language: pt-BR\nExchange \(user, assistant\): \["Meu computador não liga","Vamos resolver isso\."\]$/);
  assert.equal(withinMs, 30_000);
  await send('E agora?', { conversationId: id });
  await asked[0]!.answer('"Consertar o computador de casa agora mesmo"');
  assert.equal(title(id), 'Consertar o computador de casa agora');
  assert.equal(desk.s.conversations.get(id)?.titledByFaber, true);
  await answers(id);
  assert.equal(asked.length, 1, 'the second answer asks nobody');
});

test('a first answer that failed, or one that came while the title was turned off, leaves the first words', async (t) => {
  const { desk, asked, send, answers, title } = await deskOf(t);
  const failed = await send('It fails');
  await answers(failed, 'Half', false);
  Object.assign(desk.s.switches, { automatic: (name: string) => name !== 'title' });
  const off = await send('Why is the sky blue?');
  await answers(off);
  assert.deepEqual([asked.length, title(failed), title(off)], [0, 'It fails', 'Why is the sky blue?']);
});

test('a name the person typed wins, also one equal to the first', async (t) => {
  const { desk, asked, send, answers, title } = await deskOf(t);
  for (const names of [['My name'], ['My name', 'Original name']]) {
    for (const before of [true, false]) {
      const id = await send('Original name');
      const rename = async (): Promise<void> => {
        for (const name of names) await desk.call('rename', { id, title: name });
      };
      if (before) await rename();
      await answers(id);
      if (!before) await rename();
      await asked.pop()?.answer('Generated name');
      assert.equal(title(id), names.at(-1), `${names.join(', ')}; ${before ? 'before' : 'after'} the answer`);
    }
  }
});

test('no model is asked without quota, or on an account billed by use', async (t) => {
  const { desk, asked, send, answers, title } = await deskOf(t);
  for (const why of ['error.quotaOut', 'error.billedPerUse']) {
    const purposes: unknown[] = [];
    Object.assign(desk.s.routing, { whyNot: (_v: string, _m: string, byHand: boolean, purpose: string) => (purpose === 'background' ? (purposes.push(byHand), why) : null) });
    const id = await send(`No title: ${why}`);
    await answers(id);
    assert.deepEqual([title(id), asked.length], [`No title: ${why}`, 0]);
    assert.ok(purposes.length > 0 && !purposes.includes(true), 'asked as work nobody sent by hand');
  }
});

test('an answer that is empty, or comes for a conversation that is gone, changes nothing', async (t) => {
  const { desk, asked, send, answers, title } = await deskOf(t);
  const empty = await send('https://example.com/private');
  await answers(empty);
  await asked[0]!.answer(null);
  assert.equal(title(empty), 'Link: example.com');
  const gone = await send('Delete this');
  await answers(gone);
  assert.equal(asked[1]!.stop?.aborted, false);
  await desk.call('remove', { id: gone });
  assert.deepEqual(asked.map(({ stop }) => stop?.aborted), [false, true], 'its question ends with it');
  await asked[1]!.answer('Late answer');
  assert.equal(desk.s.conversations.get(gone), undefined);
  assert.equal(desk.disk.has(gone), false);
});
