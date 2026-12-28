// A picture another AI draws is one new file of the working folder, and nothing goes out when it may not.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { Services, SideQuestion } from '../../../src/contract/ports.ts';
import { makePicture, placeOf } from '../../../src/engine/make_picture.ts';

const base = realpathSync(mkdtempSync(join(tmpdir(), 'faber-picture-')));
after(() => rmSync(base, { recursive: true, force: true }));
const root = join(base, 'work');
mkdirSync(join(root, '.git'), { recursive: true });
mkdirSync(join(root, 'art'));
mkdirSync(join(base, 'outside'));
symlinkSync(join(base, 'outside'), join(root, 'link'), 'junction');
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('picture')]);

const bench = ({ permissions = 'dontAsk', codex = true, room = true, stands = true, data = PNG.toString('base64') as string | null } = {}) => {
  const asked: SideQuestion[] = [];
  const services = {
    news: { on: () => () => {} }, log: () => {}, launcher: { cli: () => (codex ? {} : undefined) },
    routing: { whyNot: () => (room ? null : 'limit'), codexModels: () => [{ id: 'gpt-6.1-terra' }] }, turns: { stands: () => stands },
    sessions: {
      live: () => ({ permissions, folder: root }),
      ask: async (question: SideQuestion) => {
        asked.push(question);
        question.heard?.({ type: 'toolResult', id: 'i', ok: data !== null, declined: false, text: data === null ? 'over the limit' : '', parts: data === null ? [] : [{ type: 'image', mime: 'image/png', data }] });
        return 'done';
      },
    },
  } as unknown as Services;
  const call = async (input: unknown): Promise<[boolean, string] | undefined> => {
    let said: [boolean, string] | undefined;
    await makePicture(services)({ conversation: 'c' } as never, { type: 'toolboxCall', id: 'x', input }, (ok, text) => void (said = [ok, text]));
    return said;
  };
  return { asked, call };
};

test('the picture is saved as a new file and the call says where', async () => {
  const { asked, call } = bench();
  const said = await call({ prompt: 'A red circle', path: 'art/circle.png' });
  assert.deepEqual(said, [true, `Saved ${join(root, 'art', 'circle.png')}. Look at it before you use it.`]);
  assert.deepEqual(readFileSync(join(root, 'art', 'circle.png')), PNG);
  assert.deepEqual([asked[0]?.vendor, asked[0]?.text], ['codex', 'A red circle']);
  assert.equal((await call({ prompt: 'Another', path: 'art/circle.png' }))?.[0], false, 'a file that is there is never replaced');
  assert.equal(asked.length, 1, 'and nothing is spent to find out');
});

test('a place outside the folder, in .git or behind a link is refused', async () => {
  writeFileSync(join(root, 'taken.png'), '');
  for (const path of ['../out.png', join(base, 'outside', 'a.png'), 'link/a.png', '.git/a.png', 'missing/a.png', 'taken.png', 'a.txt:b.png']) assert.equal(await placeOf(root, path), null, path);
  assert.equal(await placeOf(root, 'new.png'), join(root, 'new.png'));
});

test('a mode, a plan or an answer without a picture ends in words, never in a file', async () => {
  const ask = { prompt: 'A red circle', path: 'none.png' };
  for (const [more, words] of [[{ permissions: 'isolated' }, /this mode/], [{ permissions: 'plan' }, /this mode/], [{ codex: false }, /connected/], [{ room: false }, /no room/]] as const) {
    const { asked, call } = bench(more);
    const said = await call(ask);
    assert.ok(said?.[0] === false && words.test(said[1]), JSON.stringify(more));
    assert.equal(asked.length, 0);
  }
  assert.match((await bench({ data: null }).call(ask))![1], /No picture came back\. over the limit/);
  assert.equal((await bench({ data: 'bm90IGEgcG5n' }).call(ask))?.[0], false, 'only a PNG is saved');
  assert.equal(await bench({ stands: false }).call(ask), undefined, 'a stopped turn saves nothing');
  assert.equal(await placeOf(root, 'none.png'), join(root, 'none.png'));
  for (const input of [{ prompt: '', path: 'a.png' }, { prompt: 'x', path: 'a.jpg' }, { prompt: 'x' }]) assert.equal((await bench().call(input))?.[0], false);
});
