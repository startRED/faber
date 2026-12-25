import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { type Token, Marked, type Tokens } from 'marked';
import { detect, saveValue } from '../../../src/core/pieces.ts';
import type { Conversation, Message } from '../../../src/shared/model.ts';
import { openArchive } from '../../../src/store/archive.ts';
import { exportConversation, markdown, Paths } from '../../../src/store/export.ts';
import { messageMarkdown } from '../../../src/store/export/message.ts';
import { temporaryFolder } from '../temp.ts';
import { exported, said } from './support.ts';

const words = { you: 'You', auto: 'Auto', attachments: 'Attachments', files: 'Files changed', view: 'View: {name}' };
const nowhere = new Paths('', '', true);
const home = new Paths('D:\\work\\Garden', 'C:/Users/Ann', true);
const utc = (): number => 0;
const written = (c: Conversation, paths = nowhere): Promise<string> => markdown(c, words, paths, utc);
const shown = (text: string, paths = home): string => messageMarkdown(text, paths);
const replying = (text: string, more: Partial<Message> = {}): Conversation => exported({ messages: [{ id: 'answer', role: 'assistant', text, at: 2, ...more }], pieceValues: [] });
const fixtures = join(import.meta.dirname, '../../fixtures');

/** The fenced blocks of an exported file, as a Markdown reader sees them. */
const fences = (text: string): { language: string; source: string }[] => {
  const found: { language: string; source: string }[] = [];
  const reader = new Marked();
  reader.walkTokens(reader.lexer(text), (token: Token) => {
    if (token.type === 'code') found.push({ language: (token as Tokens.Code).lang ?? '', source: (token as Tokens.Code).text });
  });
  return found;
};
const snapshots = (text: string): any[] => fences(text).filter((f) => f.language === 'json').map((f) => JSON.parse(f.source));

test('the whole record is the one the first engine wrote, with nothing private in it', async () => {
  const text = await markdown(exported(), words, nowhere, () => -180);
  assert.equal(text, readFileSync(join(fixtures, 'conversation-export.md'), 'utf8').replaceAll('\r\n', '\n'));
  assert.doesNotMatch(text, /PRIVATE|private/);
});

test('every piece goes out with its content and the current choice, for both CLIs', async () => {
  for (const vendor of ['claude', 'codex']) {
    const said = readFileSync(join(fixtures, vendor, 'visual-pieces.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line).msg);
    const c = replying(said.map((m) => m.event?.delta?.text ?? (m.method === 'item/agentMessage/delta' ? m.params.delta : '')).join(''));
    const choices: [number, unknown][] = [[3, 7], [4, [true, false]], [5, 1], [6, 1], [7, 1]];
    for (const [block, value] of choices) assert.equal(saveValue(c, 'answer', block, value), null);
    const text = await written(c);
    const found = snapshots(text);
    assert.equal(found.length, 10, vendor);
    detect(c.messages[0]!, c.pieceValues ?? []).forEach((piece, i) => {
      assert.deepEqual(found[i].piece, piece.data);
      assert.ok(!('source' in found[i]) && !('messageId' in found[i]));
    });
    for (const [block, value] of choices) assert.deepEqual(found[block].value, value);
    assert.equal(found[3].result, 110);
    for (const { source } of c.pieceValues ?? []) assert.ok(!text.includes(source), 'digests stay inside');
    const ordinary = fences(text).filter((f) => f.language === 'faber-piece').map((f) => f.source);
    assert.equal(ordinary.length, 3, 'unknown, invalid and unfinished pieces stay ordinary code');
    assert.deepEqual(JSON.parse(ordinary[0]!), { type: 'unknown', title: 'Fallback' });
    assert.deepEqual(JSON.parse(ordinary[1]!), { type: 'notice', title: 'Broken', text: false });
    assert.match(ordinary[2]!, /Still streaming/);
  }
});

test('a piece shows a choice that holds, and hides folders before its text becomes JSON', async () => {
  const data = { type: 'form', title: 'Choose <plan> `now`', options: ['C:\\Users\\Ann\\private\\file.md', 'Other'] };
  const c = replying(`\`\`\`faber-piece\n${JSON.stringify(data)}\n\`\`\``);
  assert.equal(saveValue(c, 'answer', 0, 1), null);
  c.pieceValues![0]!.value = 999;
  const text = await written(c, home);
  const [found, ...more] = snapshots(text);
  assert.deepEqual(more, []);
  assert.deepEqual(found, { piece: { ...data, options: ['~\\private\\file.md', 'Other'] }, value: 0 });
  assert.doesNotMatch(text, /Ann/);
  c.messages[0]!.text = c.messages[0]!.text.replace('Other', 'Changed');
  c.pieceValues![0]!.value = 1;
  assert.equal(snapshots(await written(c))[0].value, 0, 'the choice of a piece that changed is not its own');
});

test('only the final answer goes out, cut where the screen cuts it', async () => {
  const piece = (title: string, item: string): string => `\`\`\`faber-piece\n{"type":"checklist","title":"${title}","items":["${item}"]}\n\`\`\``;
  const work = `Work 🧩\n\n${piece('Private work', 'Hidden')}\n\n`;
  const tools = [{ id: 'tool', name: 'Read', input: 'PRIVATE_METADATA' }];
  const c = replying(`${work}Final 🧩\n\n${piece('Final', 'Read <this>')}\n\nAfter.`, { activityEnd: work.length, status: 'done', tools });
  assert.equal(saveValue(c, 'answer', 0, [true]), null);
  assert.equal(saveValue(c, 'answer', 1, [true]), null);
  const text = await written(c);
  assert.doesNotMatch(text, /Private work|Hidden|PRIVATE_METADATA/);
  assert.match(text, /After\./);
  assert.deepEqual(snapshots(text), [{ piece: { type: 'checklist', title: 'Final', items: ['Read <this>'] }, value: [true] }]);
  for (const kept of [{ status: 'streaming' as const }, { tools: [] }, { activityEnd: 6 }, { activityEnd: c.messages[0]!.text.length }]) {
    assert.match(await written({ ...c, messages: [{ ...c.messages[0]!, ...kept }] }), /Private work/, `${Object.keys(kept)}: nothing to cut`);
  }
});

test('a reply that is only a drawing leaves its title', async () => {
  const view = (id: string, input: object, ok = true) => ({ id, name: 'ShowView', input, ok });
  const text = await written(replying('', {
    status: 'done',
    tools: [
      view('1', { id: 'a', title: 'Plan' }), view('2', { id: 'a', title: 'Final <plan> $&' }), view('3', { id: 'b', title: 'Gone' }),
      view('4', { id: 'b', remove: true }), view('5', { id: 'c', title: 'Refused' }, false), { ...view('6', { id: 'd', title: 'Of a helper' }), parent: 'x' },
    ],
  }));
  assert.match(text, /\nView: Final &lt;plan&gt; \\\$&amp;\n$/);
  assert.doesNotMatch(text, /Gone|Refused|helper|Plan\b/);
});

test('a turn is signed with the model as the screen names it', async () => {
  const named = async (model: string | undefined, vendor: Message['vendor'] = 'claude'): Promise<string> =>
    /\n## (.*) · 1970-01-01T00:00:00\+00:00\n/.exec(await written(replying('x', { ...(model === undefined ? {} : { model }), ...(vendor ? { vendor } : {}) })))![1]!;
  assert.equal(await named('claude-sonnet-5-5'), 'Sonnet 5\\.5');
  assert.equal(await named('claude-opus-6'), 'Claude\\-opus\\-6');
  assert.equal(await named('gpt-6.1-luna-max', 'codex'), 'GPT\\-6\\.1 Luna Max');
  assert.equal(await named('codex', 'codex'), 'Codex');
  assert.equal(await named(undefined), 'Claude');
  assert.equal(await named('x', null as never), 'Auto');
  const person = await written(exported({ userName: ' ', messages: [said('u', 'Hi')] }));
  assert.match(person, /\n## You · /, 'a name of spaces is no name');
  await assert.rejects(written(replying('x', { at: 9e15 })), { key: 'error.export.read' });
});

test('folders of this computer become names, and web addresses stay whole', () => {
  assert.equal(home.redact('c:\\users\\ANN\\a.txt d:/work/garden/b C:/Users/Anna'), '~\\a.txt Garden/b ~a');
  assert.equal(home.redact('https://x.y/C:/Users/Ann/z C:/Users/Ann'), 'https://x.y/C:/Users/Ann/z ~');
  assert.equal(new Paths('/home/ann/code', '/home/ann', false).redact('/home/ann/code/x /home/ann/y /HOME/ann'), 'code/x ~/y /HOME/ann');
  assert.equal(new Paths('', '', false).redact('/ C:\\'), '/ C:\\');
  // Escapes, entities and signs of percent cannot hide one.
  assert.equal(shown('C:\\\\Users\\\\Ann\\\\x'), '\\~\\x');
  assert.equal(shown('C&#58;/Users&sol;Ann/x and `C:/Users/Ann`'), '\\~/x and `~`');
  assert.equal(shown('[f](C%3A/Users/Ann/x.md "in C:/Users/Ann") <b title="C:/Users/Ann">'), '[f](~/x.md "in ~") \\<b title="\\~">');
  assert.equal(shown('```C:/Users/Ann\ncd C:/Users/Ann\n```'), '\n```~\ncd ~\n```');
});

test('pictures leave a name and never their bytes, and only web links stay links', () => {
  assert.equal(shown('![a](data:image/jpeg;base64,AAAA) ![b](DATA:image/webp;x) ![c](C:/Users/Ann/c.png)'), 'image-1.jpg image-2.webp \\~/c.png');
  assert.equal(shown('<img src="data:image/gif;base64,AAAA" alt=x> <a href="&#100ata:text/plain,AAAA">x</a>'), 'image-1.gif \\<a href="attachment-1.bin">x\\</a>');
  assert.equal(shown('[x](javascript:alert(1)) [y](java&#115;cript:z) [z](data:text/html,AAAA)'), 'x (javascript:alert(1)) y (javascript:z) z (attachment-1.bin)');
  assert.equal(shown('[r][1] <https://a.b/c_d> https://a.b/e_f\n\n[1]: https://c.d (T "q")'), '[r](https://c.d "T \\"q\\"") [https://a.b/c_d](https://a.b/c_d) https://a.b/e_f');
  assert.equal(shown('<div><img src="data:image/png;base64,AAAA'), '\\<div>', 'a tag cut in the middle shows nothing');
});

test('HTML is text in the file, and a comment or a document type too', () => {
  assert.equal(shown('a <B Class=x disabled>b</B> <!-- C:/Users/Ann --> <br/>'), 'a \\<b class="x" disabled="">b\\</b> \\<!-- \\~ --> \\<br>');
  assert.equal(shown('<!DOCTYPE html>'), '\\<!DOCTYPE html>&#10;');
});

test('what is read back means the same: signs of plain text stay text', () => {
  const again = (text: string): void => assert.equal(shown(shown(text, nowhere), nowhere), shown(text, nowhere), text);
  const signs = [
    '\\*a\\* \\_b\\_ snake_case 2 \\* 3 \\` \\[x\\] \\<b> \\# a | b \\~\\~c\\~\\~', '1986\\. A\n\n\\- b\n\n\\+ c\n\n\\# d\n\n\\=\n\n\\> e', '&amp;copy; &copy; &eacute; &#35; x',
    '- a\n- b\n  - c\n\n    d\n\n1. x\n1. y\n\n* z', '- [x] a\n- [ ] b\n  1. c', '> a\n> - b\n>\n> c\n\n- q\n  > r\n- s', '***a*** *b **c*** **d *e***\n**f**\\\ng',
    '| a\\|b | `c\\|d` |\n|:-:|--:|\n| 1 | **2** |\n\nx', '    a\n\n    b\n\n````md\n```\nx\n```\n````', '`` a`b `` ` `` ` `x`', 'T\nU\n===\n\n# V #1\n\n---\n\n- ***\n- x',
  ];
  for (const text of signs) again(text);
  assert.equal(shown('&copy; &amp;copy; &eacute;', nowhere), '&copy; &amp;copy; é', 'an entity this file does not know goes out as it came');
  assert.equal(shown('a\0b', nowhere), 'a\ufffdb');
  assert.equal(shown('```js\nnever ended', nowhere), '\n```js\nnever ended\n```');
});

test('text full of signs of emphasis, as a crontab or code somebody pasted, costs no more than other text', () => {
  const cases = {
    crontab: '*/5 * * * * root /usr/bin/some_command --with_flag >> /var/log/some_file.log\n'.repeat(1300),
    signs: '*a _b '.repeat(8000),
    tildes: '~~a ~b '.repeat(8000),
  };
  for (const [name, text] of Object.entries(cases)) {
    const from = performance.now();
    const out = shown(text);
    assert.ok(performance.now() - from < 2000, name);
    // As plain words: a reader of the file sees the same signs.
    const words = (new Marked().lexer(out.slice(0, 2000))[0] as Tokens.Paragraph).tokens.map((t) => ('text' in t ? t.text : '')).join('');
    assert.equal(words.replace(/\s+/g, ' ').slice(0, 50), text.replace(/\s+/g, ' ').slice(0, 50), name);
  }
  assert.equal(shown('some *words* and __more__'), 'some *words* and **more**');
});

test('a saved conversation is exported in a thread of its own, which ends when it takes too long', async () => {
  const directory = join(temporaryFolder('store-export'), 'conversations');
  mkdirSync(directory);
  const c = replying('Hello from D:\\work\\Garden\\a.txt', {});
  await openArchive(join(directory, '..')).saveChecked(c);
  const asked = { directory, id: c.id, words, workingFolder: 'D:\\work\\Garden', home: 'C:/Users/Ann' };
  assert.deepEqual(await exportConversation(asked), { title: c.title, markdown: await markdown(c, words, home) });
  const refused = { key: 'error.export.read' };
  await assert.rejects(exportConversation({ ...asked, id: 'gone' }), refused);
  // Ten thousand answers take longer than this, and nothing else waits for them meanwhile.
  await openArchive(join(directory, '..')).saveChecked({ ...c, id: 'big', messages: Array.from({ length: 10_000 }, (_, n) => said(`m${n}`, '- *a* [b](c)\n'.repeat(20), n)) });
  const from = performance.now();
  const late = exportConversation({ ...asked, id: 'big' }, 300);
  let longest = 0;
  let before = performance.now();
  const beat = setInterval(() => {
    longest = Math.max(longest, performance.now() - before);
    before = performance.now();
  }, 5);
  await assert.rejects(late, refused);
  clearInterval(beat);
  assert.ok(performance.now() - from < 3000);
  assert.ok(longest < 1000, `the loop stood still for ${longest} ms`);
});
