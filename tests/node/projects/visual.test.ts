import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import { parseClaudeMessage } from '../../../src/drivers/claude.ts';
import { parseCodexNotification } from '../../../src/drivers/codex.ts';
import { turnState } from '../../../src/drivers/codex/turn-state.ts';
import { capture, CONVERSATION_BYTES, detect, FILE_BYTES, list, network, pin, TURN_BYTES, TURN_FILES } from '../../../src/projects/visual.ts';
import type { Message, ToolUse } from '../../../src/shared/model.ts';
import { rules } from '../drivers/codex-rules.ts';
import { temporaryFolder } from '../temp.ts';

const base = temporaryFolder('visual');
const held: { close(): void }[] = [];
afterEach(() => held.splice(0).forEach((root) => root.close()));
let made = 0;
/** A folder held the way a turn holds it. */
const project = async () => {
  const root = join(base, `p${made++}`);
  mkdirSync(root);
  const pinned = (await pin(root)) ?? assert.fail('the folder could not be held');
  held.push(pinned);
  const write = (path: string, text: string): void => writeFileSync(join(root, path), text);
  return { root, pinned, write };
};
const reply = (id: string, text = '', more: Partial<Message> = {}): Message => ({ id, role: 'assistant', text, at: 1, ...more }) as Message;
const edit = (path: string, more: Partial<ToolUse> = {}): ToolUse => ({ id: 'edit', name: 'Edit', input: { file_path: path }, ok: true, ...more }) as ToolUse;
const names = (message: Message): string[] => (message.visualFiles ?? []).map((f) => f.path);
const sources = (message: Message): string[] => (message.visualFiles ?? []).map((f) => f.source);
const fixture = (folder: string, name: string): unknown => JSON.parse(readFileSync(join(import.meta.dirname, '../../fixtures', folder, name), 'utf8'));

// ----- Blocks in the replies -----

test('only the live web choice gives a page the network', () => {
  assert.deepEqual([undefined, 'live', 'cached', 'off'].map((web) => network(web as undefined)), [true, true, false, false]);
});

test('closed pages and drawings are found and keep their versions, for both CLIs', () => {
  for (const vendor of ['claude', 'codex']) {
    const answers = detect(fixture('visual-answers', `${vendor}.json`) as Message[]);
    assert.equal(answers.length, 4, `${vendor}: user blocks and the unclosed streaming fence are left out`);
    const [page, flow, ...untitled] = answers;
    assert.deepEqual([page?.id, page?.name, page?.kind], ['first:1', 'Budget & time', 'html'], 'other fences count toward the place');
    assert.deepEqual(page?.versions.map((v) => v.messageId), ['first', 'second']);
    assert.ok(page?.versions[0]?.source.includes('<body>First</body>') && page.versions[1]?.source.includes('<body>Second</body>'));
    assert.deepEqual([flow?.name, flow?.kind, flow?.versions.length, flow?.versions[1]?.messageId], ['Flow', 'svg', 2, 'third']);
    assert.deepEqual(untitled.map((a) => [a.name, a.versions.length]), [[undefined, 1], [undefined, 1]]);
    assert.notEqual(untitled[0]?.id, untitled[1]?.id);
  }
});

test('mentioning an opening fence in prose leaves the prose intact', () => {
  const fence = '```html\r\n<p>Page</p>\r\n```';
  const text = 'Use ```html\r\nKeep this line.\r\n\r\n' + fence + '\r\nAfter';
  const version = detect([reply('m', text)])[0]?.versions[0];
  assert.ok(version);
  assert.equal(text.slice(version.start, version.end), fence);
});

test('a visual waits for its matching fence, and its source and place are exact', () => {
  const found = (text: string) => detect([reply('m', text)]);
  for (const open of ['```html\n<p>open</p>', '````html\n<p>short closer</p>\n```', '~~~svg\n<svg/>\n```', '```html']) assert.deepEqual(found(open), [], open);
  for (const text of ['```html\r\n<p>complete</p>\r\n```', '> ```html\n> <p>complete</p>\n> ```', '- ```html\n  <p>complete</p>\n  ```'])
    assert.deepEqual(found(text).map((a) => a.versions[0]?.source), ['<p>complete</p>\n'], text);
  const one = found('```html\n<title>One</title>\n```\n\n```svg\n<svg><title>One</title></svg>\n```');
  assert.deepEqual(one.map((a) => a.versions.map((v) => v.kind)), [['html', 'svg']], 'the same name may change format between versions');
  const place = (text: string) => found(text).flatMap((a) => a.versions.map((v) => text.slice(v.start, v.end)));
  const fence = '```html\n<p>Olá 🦀</p>\n```';
  assert.deepEqual(place(`Olá 🦀\n\n${fence}\n\nAfter`), [fence]);
  assert.deepEqual(place('a\r\n\r\n```svg\r\n<svg/>\r\n```\r\nb\r\n\r\n```svg\r\n<svg />\r\n```'), ['```svg\r\n<svg/>\r\n```', '```svg\r\n<svg />\r\n```']);
  const quoted = '> ```html\n> <p>a</p>\n> ```';
  assert.deepEqual(place(`Said:\n\n${quoted}\n\nAfter`), [quoted.slice(2)], 'a quote keeps its marks between the rows');
  assert.equal(found('    ```html\n    <p>indented code</p>\n    ```').length, 0);
});

test('equivalent HTML titles share a version history', () => {
  const pages = detect([reply('a', '```html\n<title>&alpha;</title>\n```'), reply('b', '```html\n<title>α</title>\n```')]);
  assert.deepEqual(pages.map((page) => [page.name, page.versions.length]), [['α', 2]]);
});

test("a page's title is the one a browser reads", () => {
  const name = (page: string) => detect([reply('m', `\`\`\`html\n${page}\n\`\`\``)])[0]?.name;
  assert.equal(name('<!-- <title>No</title> --><style>/* <title>No</title> */</style><p title="<title>No</title>">x</p><TITLE lang="pt">Or&ccedil;amento &#x2014; caf&#233;\n2026</TITLE><title>Later</title>'), 'Orçamento — café 2026');
  assert.equal(name('<script>const t = "<title>No</title>"</script><textarea><title>No</title></textarea>'), undefined);
  assert.equal(name('<title>  </title>'), undefined);
  assert.equal(name('<title>a <b>&unknown; &amp;lt;</title>'), 'a <b>&unknown; &lt;');
  assert.equal(name('<titles>No</titles><title>Yes</title >'), 'Yes');
});

test('reply titles never collide with a file of that name, in either order', () => {
  const page = reply('page', '```html\n<title>chart.svg</title>\n```');
  const file = reply('file', '', { visualFiles: [{ path: 'chart.svg', kind: 'svg', source: '<svg/>' }] });
  for (const messages of [[page, file], [file, page]]) assert.deepEqual(detect(messages).map((a) => a.versions.length), [1, 1]);
});

// ----- Files a turn wrote -----

/** The recorded calls of one CLI, each captured as its result comes. */
const recorded = async (vendor: 'claude' | 'codex', root: Awaited<ReturnType<typeof project>>): Promise<Message> => {
  const message = reply(vendor, '', { tools: [] });
  const state = turnState(false);
  for (const entry of fixture('visual-files', `${vendor}.json`) as unknown[]) {
    const events = vendor === 'claude' ? parseClaudeMessage(entry) : parseCodexNotification(entry, state, rules);
    for (const event of events) {
      if (event.type === 'text') message.text += event.text;
      if (event.type === 'tool') message.tools?.push({ id: event.id, name: event.name, input: event.input, ...(event.parent && { parent: event.parent }) } as ToolUse);
      if (event.type !== 'toolResult') continue;
      const tool = message.tools?.find((t) => t.id === event.id) ?? assert.fail(`no call ${event.id}`);
      Object.assign(tool, { ok: event.ok, declined: event.declined });
      await capture([message], root.pinned, event.id);
    }
  }
  return message;
};

test('both CLIs keep only the bounded visual files they wrote, and a closed diagram', async () => {
  const p = await project();
  mkdirSync(join(p.root, 'nested'));
  for (const path of ['page.html', 'read.html', 'failed.html', 'nested/page.htm']) p.write(path, '<title>Page</title><p>First</p>');
  p.write('drawing.svg', '<svg><title>Drawing</title></svg>');
  p.write('flow.mmd', 'flowchart LR\nA-->B');
  p.write('flow.mermaid', 'sequenceDiagram\nA->>B:Hello');
  p.write('large.htm', 'x'.repeat(FILE_BYTES + 1));
  p.write('private.txt', 'unrelated');
  writeFileSync(join(base, 'outside.html'), 'outside');
  for (const vendor of ['claude', 'codex'] as const) {
    const message = await recorded(vendor, p);
    assert.deepEqual(names(message), ['page.html', 'drawing.svg', 'flow.mmd', 'flow.mermaid', 'nested/page.htm'], vendor);
    assert.deepEqual(detect([message]).map((a) => a.kind), ['mermaid', 'html', 'svg', 'mermaid', 'mermaid', 'html'], 'one closed diagram and five files');
  }
});

test('file versions reopen from what was saved, after the file was replaced and deleted', async () => {
  const p = await project();
  const keep = async (message: Message, text: string): Promise<void> => {
    p.write('page.html', text);
    message.tools = [edit('page.html')];
    await capture([message], p.pinned, 'edit');
  };
  const [first, second] = [reply('first'), reply('second')];
  for (const text of ['<p>First</p>', '<p>First</p>', '<p>Second</p>']) await keep(first, text);
  await keep(second, '<p>Third</p>');
  unlinkSync(join(p.root, 'page.html'));
  const [page] = detect(JSON.parse(JSON.stringify([first, second])) as Message[]);
  assert.deepEqual(page?.versions.map((v) => [v.source, v.file]), [['<p>First</p>', 'page.html'], ['<p>Second</p>', 'page.html'], ['<p>Third</p>', 'page.html']]);
});

test('a turn keeps so much and no more, and never a link, a failed call or a child agent\'s', async () => {
  const p = await project();
  const snapshot = async (message: Message, tool: ToolUse): Promise<void> => {
    message.tools = [tool];
    await capture([message], p.pinned, tool.id);
  };
  const full = reply('full');
  const many = reply('many');
  for (let n = 0; n <= TURN_FILES; n++) {
    p.write('page.html', String(n).padStart(FILE_BYTES, 'x'));
    await snapshot(full, edit('page.html'));
    p.write('page.html', String(n));
    await snapshot(many, edit('page.html'));
  }
  assert.equal(sources(full).join('').length, TURN_BYTES);
  assert.equal(names(many).length, TURN_FILES);
  const none = reply('none');
  for (const more of [{ ok: false }, { declined: true }, { parent: 'agent' }]) await snapshot(none, edit('page.html', more));
  p.write('zero.html', 'a\0b');
  writeFileSync(join(p.root, 'bytes.html'), Uint8Array.of(0xff, 0x41));
  p.write('empty.html', '');
  for (const path of ['zero.html', 'bytes.html', 'empty.html', 'missing.html', '../outside.html']) await snapshot(none, edit(path));
  const target = join(base, 'target');
  mkdirSync(target);
  writeFileSync(join(target, 'outside.html'), 'secret');
  symlinkSync(target, join(p.root, 'link'), 'junction');
  await snapshot(none, edit('link/outside.html'));
  assert.equal(await pin(join(p.root, 'link')), undefined, 'a folder reached by a link is not the one it names');
  rmSync(join(p.root, 'link'));
  assert.equal(none.visualFiles, undefined);
});

test("an editing tool's path is literal, never decoded, trimmed or read as a line reference", async () => {
  const p = await project();
  for (const [path, text] of [['report%20draft.html', 'edited'], ['report draft.html', 'unrelated'], [' page.html', 'leading'], ['page.html', 'other']] as const) p.write(path, text);
  const message = reply('one');
  for (const path of ['report%20draft.html', ' page.html', 'page.html#L1', join(p.root, 'page.html')]) {
    message.tools = [edit(path)];
    await capture([message], p.pinned, 'edit');
  }
  assert.deepEqual((message.visualFiles ?? []).map((f) => [f.path, f.source]), [['report%20draft.html', 'edited'], [' page.html', 'leading'], ['page.html', 'other']]);
});

test('the conversation limit stops new captures without removing earlier versions', async () => {
  const p = await project();
  p.write('page.html', 'x'.repeat(FILE_BYTES));
  const most = CONVERSATION_BYTES / FILE_BYTES;
  const messages = Array.from({ length: most + 2 }, (_, n) => reply(String(n), '', { tools: [edit('page.html', { id: String(n) })] }));
  // Calls that end together are weighed one after the other.
  await Promise.all(messages.map((m) => capture(messages, p.pinned, m.id)));
  assert.equal(messages.flatMap(sources).join('').length, CONVERSATION_BYTES);
  assert.equal(detect(messages)[0]?.versions.length, most);
  assert.ok(list(messages).every((a) => a.versions.every((v) => v.source === '')));
  const kept = messages.find((m) => m.visualFiles)?.id ?? '';
  const chosen = list(messages, { messageId: kept, block: 0 }).flatMap((a) => a.versions).filter((v) => v.source !== '');
  assert.deepEqual(chosen.map((v) => [v.messageId, v.source.length]), [[kept, FILE_BYTES]]);
});
