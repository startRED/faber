// Which links of a conversation stay links in the exported file, and what the words Faber writes itself may mean.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Marked, type Token } from 'marked';
import { markdown, Paths } from '../../../src/store/export.ts';
import { messageMarkdown } from '../../../src/store/export/message.ts';
import { exported } from './support.ts';

const home = new Paths('D:\\work\\Garden', 'C:/Users/Ann', true);
// Without the bare addresses a reader may link by itself.
const reader = new Marked({ gfm: false });
/** Every token of the text as a Markdown reader sees it. */
const read = (text: string): Token[] => {
  const all: Token[] = [];
  reader.walkTokens(reader.lexer(text), (token) => void all.push(token));
  return all;
};
const links = (text: string): string[] => read(text).flatMap((t) => (t.type === 'link' ? [(t.href as string).replaceAll('&amp;', '&')] : []));

test('only web, mail and scheme-less links stay links, however the scheme is spelled', () => {
  for (const kept of ['https://example.org/a%2Fb?token=a%26b&next=%23section', 'HTTP://example.org/a', 'MaIlTo:person@example.org', 'sub/report.md', '#section'])
    assert.deepEqual(links(messageMarkdown(`[Reference](<${kept}>)`, home)), [kept], kept);
  for (const gone of ['file:///C:/Users/Ann/report.md', 'ftp://example.org/a', 'custom:open', 'VbScRiPt:msgbox(1)', 'java&#x09;script:alert(1)', ' &#x09;&#x01;JaVaScRiPt:alert(1)']) {
    const out = messageMarkdown(`[Reference](<${gone}>)`, home);
    assert.deepEqual(links(out), [], `${gone} became ${out}`);
    assert.ok(out.startsWith('Reference'), out);
  }
});

test('a hostile title, user name or attachment name is literal text in the export', async () => {
  const attack = '<img src=x onerror=alert(1)> **bold** [link](javascript:alert) & text';
  const base = exported();
  const conversation = { ...base, title: attack, userName: attack, messages: [{ ...base.messages[0]!, role: 'user' as const, text: 'Ordinary words.', images: [], attachments: [attack] }] };
  const out = await markdown(conversation, { you: 'You', auto: 'Auto', attachments: attack, files: 'Files', view: '{name}' }, new Paths('', '', true), () => 0);
  const kinds = new Set(read(out).map((t) => t.type));
  for (const markup of ['html', 'image', 'link', 'strong']) assert.ok(!kinds.has(markup), `${markup} in ${out}`);
});

test("the last page kept for a conversation never appears in its export: its address may carry secrets", async () => {
  const tabs = { front: 't', tabs: [{ id: 't', url: 'https://docs.example.org/start?q=secret-word', title: 'Getting started' }] };
  const out = await markdown(exported({ browser: tabs as never }), { you: 'You', auto: 'Auto', attachments: 'A', files: 'F', view: '{name}' }, new Paths('', '', true), () => 0);
  assert.ok(!out.includes('secret-word') && !out.includes('docs.example.org') && !out.includes('Getting started'), out);
});
