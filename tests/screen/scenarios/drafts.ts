// Ported from testkit/src/screen/draft_attachments.rs: unsent words and attachments survive real restarts.
import assert from 'node:assert/strict';
import { chmodSync, existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { type Ctx, fixtures, type Opened } from '../driver/app.ts';
import { css, type Page } from '../driver/page.ts';
import { claudeChat, ensure, equal, eventually, type Scenario, selectModel, setSize, startSettings } from '../driver/helpers.ts';

const WORDS = 'Synthetic restart check: keep these unsent words and attachments.';
const IMAGE = 'synthetic-draft-picture.png';
const PDF = 'synthetic-attachment-with-a-long-readable-name.pdf';
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const PDF_BYTES = '%PDF-1.4\nSynthetic draft fixture; no private content.\n%%EOF\n';
const PDF_BASE64 = Buffer.from(PDF_BYTES).toString('base64');
const KEY = 'new-chat-';

// Read only after the product creates its database: opening a missing version-one database here would alter the test.
// Resolve after the read transaction completes, then inspect actual Blobs; a localStorage marker alone is not a receipt.
const read = (key = KEY): string => `(async () => {
  if (!(await indexedDB.databases()).some(db => db.name === 'faber.unsent')) return {missing: true};
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('faber.unsent');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  if (!db.objectStoreNames.contains('attachments')) { db.close(); return {missing: true}; }
  let record;
  try {
    record = await new Promise((resolve, reject) => {
      const tx = db.transaction('attachments', 'readonly');
      const request = tx.objectStore('attachments').get(${JSON.stringify(key)});
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error || new Error('draft read aborted'));
      tx.onerror = () => reject(tx.error || new Error('draft read failed'));
    });
  } finally { db.close(); }
  if (!record) return {empty: true};
  const bytes = async blob => btoa(String.fromCharCode(...new Uint8Array(await blob.arrayBuffer())));
  return {
    images: await Promise.all(record.images.map(async image => ({name: image.name, mediaType: image.mediaType, base64: await bytes(image.bytes)}))),
    files: await Promise.all(record.files.map(async file => ({name: file.name, base64: await bytes(file.bytes)}))),
    inlined: record.inlined
  };
})()`;

/** Every item `expected` lists, field by field, is what the database holds. */
const holds = (expected: object, key = KEY): string => `(async () => { const actual = await (${read(key)}); const expected = ${JSON.stringify(expected)};
  return Object.entries(expected).every(([name, items]) => Array.isArray(actual[name]) && actual[name].length === items.length && items.every((item, index) => Object.entries(item).every(([field, value]) => actual[name][index][field] === value))); })()`;

const committed = (page: Page, pdf: boolean): Promise<void> => page.waitFor('the actual draft Blob transaction to commit its names and bytes', holds({
  images: [{ name: IMAGE, mediaType: 'image/png', base64: PNG }],
  files: pdf ? [{ name: PDF, base64: PDF_BASE64 }] : [],
  inlined: [],
}));

const stored = (page: Page, key: string): Promise<unknown> => page.eval(`localStorage.getItem(${JSON.stringify(key)})`);

async function restored(page: Page, pdf: boolean): Promise<void> {
  await page.waitFor('the draft text after the app restarted', `document.querySelector('.composer textarea')?.value === ${JSON.stringify(WORDS)}`);
  equal(await stored(page, `faber.unsent-attachments.${KEY}`), '1', 'the restored marker discovers the committed attachment bytes');
  await page.waitCount(css('.composer .attach-row .thumb'), pdf ? 2 : 1);
  equal(await page.eval("document.querySelector('.composer .attach-row img')?.alt"), IMAGE, "the recovered image's name");
  equal(await page.eval("document.querySelector('.composer .attach-row img')?.getAttribute('src')"), `data:image/png;base64,${PNG}`, "the recovered image's exact bytes");
  assert.deepEqual(await page.eval("[...document.querySelectorAll('.composer .attach-row .thumb b')].map(node => node.textContent)"), pdf ? [PDF] : [], 'the recovered file names');
  await committed(page, pdf);
}

/** Drops the picture and the PDF on the composer. */
const drop = (page: Page): Promise<unknown> => page.eval(`(() => {
  const transfer = new DataTransfer();
  transfer.items.add(new File([Uint8Array.from(atob(${JSON.stringify(PNG)}), c => c.charCodeAt(0))], ${JSON.stringify(IMAGE)}, {type: 'image/png'}));
  transfer.items.add(new File([${JSON.stringify(PDF_BYTES)}], ${JSON.stringify(PDF)}, {type: 'application/pdf'}));
  document.querySelector('.composer').dispatchEvent(new DragEvent('drop', {dataTransfer: transfer, bubbles: true, cancelable: true}));
  return true;
})()`);

/** The chat recording, its first input being what this draft sends. */
function chatRecording(ctx: Ctx, name: string, content: object[]): string {
  const lines = readFileSync(path.join(fixtures, 'claude/chat.jsonl'), 'utf8').split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line));
  lines[0].msg.message.content = content;
  const file = path.join(ctx.sandbox.data, name);
  writeFileSync(file, lines.map((line) => JSON.stringify(line)).join('\n'));
  return file;
}
const IMAGE_PART = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } };

type Message = { role: string; text: string; images?: unknown; attachments?: string[]; status?: string };

/** The saved conversation that holds the person's words, once there is one. */
function sent(ctx: Ctx): { messages: Message[] } | undefined {
  const folder = path.join(ctx.sandbox.data, 'conversations');
  if (!existsSync(folder)) return undefined;
  for (const name of readdirSync(folder).filter((entry) => entry.endsWith('.json'))) {
    try {
      const value = JSON.parse(readFileSync(path.join(folder, name), 'utf8')) as { messages?: Message[] };
      if (value.messages?.some((m) => m.role === 'user' && m.text === WORDS)) return { messages: value.messages };
    } catch { /* caught between writes */ }
  }
  return undefined;
}

export const scenarios: Scenario[] = [
  {
    name: 'draft attachments: committed bytes survive a real restart, removals stay gone, within the memory budget',
    async run(ctx) {
      startSettings(ctx, 'de');
      // Replay checks the entire request, including image bytes; adapt the existing chat recording's first input.
      const launch = { claude: 'fake' as const, recording: chatRecording(ctx, 'draft-chat.jsonl', [IMAGE_PART, { type: 'text', text: WORDS }]) };
      let app: Opened = await ctx.launch(launch);
      let { page } = app;
      await page.waitVisible(css('.composer textarea'));
      await setSize(page, 720, 800);
      const before = await ctx.screenMemoryMb(app);
      const cpuBefore = await ctx.cpuMs(app);
      const started = Date.now();
      await page.eval("window.__draftStorageOpen = IDBFactory.prototype.open; IDBFactory.prototype.open = () => { throw new Error('synthetic draft storage failure'); }; true");
      await page.fill(css('.composer textarea'), WORDS);
      await drop(page);
      await page.waitCount(css('.composer .attach-row .thumb'), 2);
      await page.waitVisible(css('.composer [role=status] button'));
      equal(await page.eval("document.querySelector('.composer textarea').value"), WORDS, 'a failed attachment save preserves the words');
      equal(await page.eval("document.querySelector('.composer textarea').getAttribute('aria-describedby') === document.querySelector('.composer [role=status]').id"), true, 'the failure is associated with its field');
      equal(await page.eval("[...document.querySelectorAll('.composer [role=status], .composer [role=status] button')].every(el => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.width > 0 && el.scrollWidth <= el.clientWidth + 1; })"), true, 'the long-language warning and retry must fit at 720 px');
      await ctx.shot(app, 'draft-attachments-save-failed-720-de');
      await page.eval('IDBFactory.prototype.open = window.__draftStorageOpen; delete window.__draftStorageOpen; true');
      await page.click(css('.composer [role=status] button'));
      await committed(page, true);
      await page.waitCount(css('.composer [role=status]'), 0);
      const saved = await ctx.screenMemoryMb(app);
      ctx.notes.push(`draft PNG/PDF: before ${before.toFixed(1)} MB, committed ${saved.toFixed(1)} MB; failed save and retry ${((await ctx.cpuMs(app)) - cpuBefore).toFixed(0)} ms CPU over ${Date.now() - started} ms`);
      ensure(saved <= 500, `committed draft uses ${saved.toFixed(1)} MB, above 500 MB`);
      equal(await stored(page, `faber.unsent.${KEY}`), WORDS, 'the draft words are durable alongside the attachment bytes');
      await ctx.shot(app, 'draft-attachments-before-restart-720-de');

      // close ends the actual app process; finish would delete the sandbox and its profile.
      await ctx.close(app);
      app = await ctx.launch(launch);
      page = app.page;
      await page.waitVisible(css('.composer textarea'));
      await setSize(page, 720, 800);
      await restored(page, true);
      const restoredMb = await ctx.screenMemoryMb(app);
      ctx.notes.push(`after real app restart: ${restoredMb.toFixed(1)} MB`);
      ensure(restoredMb <= 500, `restored draft uses ${restoredMb.toFixed(1)} MB, above 500 MB`);
      await ctx.shot(app, 'draft-attachments-after-restart-720-de');

      await page.click(css('.composer .thumb').hasText(PDF).css('.thumb-x'));
      await page.waitCount(css('.composer .attach-row .thumb'), 1);
      await committed(page, false);
      // The recording contains a chat answer, not Auto's separate routing question.
      await selectModel(page, 'Claude Haiku');
      const send = await page.named('button', 'composer.send');
      await page.waitEnabled(send);
      await page.click(send);
      await eventually('the engine to save the restored message', 10_000, () => sent(ctx) !== undefined);
      const mine = (sent(ctx)?.messages ?? []).filter((m) => m.role === 'user');
      equal(mine.length, 1, 'exactly one user message was saved');
      assert.deepEqual(mine[0]?.images, [{ mediaType: 'image/png', base64: PNG }], 'the restored image reaches the engine unchanged');
      ensure(!mine[0]?.attachments?.length, 'the removed PDF must not be sent');
      await page.waitFor('the sent draft Blob transaction to clear', `(async () => (await (${read()})).empty === true)()`);
      await page.waitFor('the sent draft text to clear', `!localStorage.getItem(${JSON.stringify(`faber.unsent.${KEY}`)})`);
      // The answer must end before the abrupt app close so the harness audits no interrupted fake CLI.
      await page.waitFor('the recorded answer to finish', "!!document.querySelector('article.ai .actions')");
      await ctx.close(app);
      app = await ctx.launch(launch);
      page = app.page;
      await page.waitFor('the clean composer after sending and restarting', "document.querySelector('.composer textarea')?.value === ''");
      await page.waitCount(css('.composer .attach-row .thumb'), 0);
      await page.waitEnabled(css('.composer textarea'));
      equal(await page.eval(`(async () => (await (${read()})).empty === true)()`), true, 'neither the removed PDF nor sent image remains in the durable draft');
      equal(sent(ctx)?.messages.filter((m) => m.role === 'user').length, 1, 'restarting never resends the message');
    },
  },
  {
    name: 'draft attachments: edited inline file metadata is removed when the draft reopens',
    async run(ctx) {
      startSettings(ctx, 'en');
      let app = await ctx.launch(claudeChat());
      let { page } = app;
      await page.waitVisible(css('.composer textarea'));
      await page.eval(`(() => {
        const transfer = new DataTransfer();
        transfer.items.add(new File(['Synthetic private words that the person will remove.'], 'edited.txt', {type: 'text/plain'}));
        document.querySelector('.composer').dispatchEvent(new DragEvent('drop', {dataTransfer: transfer, bubbles: true, cancelable: true}));
        return true;
      })()`);
      await page.waitCount(css('.composer .attach-row .thumb'), 1);
      await page.waitFor('the inline-file removal metadata to be saved', `(async () => (await (${read()})).inlined?.length === 1)()`);
      await page.fill(css('.composer textarea'), "The person's replacement words");
      await page.waitFor('the replacement words to be saved', `localStorage.getItem('faber.unsent.new-chat-') === "The person's replacement words"`);
      // The app starts its CLIs in its first seconds; as in the Rust scenario, close only once none has started for 2 s.
      let last = { starts: -1, at: Date.now() };
      await eventually("the app's CLI starts to settle", 20_000, () => {
        const log = path.join(ctx.sandbox.state, 'cli.log');
        const starts = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter((line) => / started /.test(line)).length : 0;
        if (starts !== last.starts) last = { starts, at: Date.now() };
        return Date.now() - last.at >= 2000;
      });
      await ctx.close(app);
      app = await ctx.launch(claudeChat());
      page = app.page;
      // Printed when this fails: what the page kept is its own, not the engine's.
      ctx.notes.push(`after the restart: ${JSON.stringify(await page.eval("({ words: localStorage.getItem('faber.unsent.new-chat-'), box: document.querySelector('.composer textarea')?.value ?? null })"))}`);
      await page.waitFor('the edited text to return without an obsolete file chip', `document.querySelector('.composer textarea')?.value === "The person's replacement words" && document.querySelectorAll('.composer .attach-row .thumb').length === 0`);
      await page.waitFor('obsolete private inline-file metadata to leave durable storage', `(async () => (await (${read()})).empty === true)()`);
    },
  },
  {
    name: 'draft attachments: refused disk save preserves words and bytes, retry sends once within the memory budget',
    async run(ctx) {
      startSettings(ctx, 'en');
      const id = '5f1c0000-0000-4000-8000-0000000000ad';
      const at = Date.now();
      const folder = path.join(ctx.sandbox.data, 'conversations');
      mkdirSync(folder, { recursive: true });
      const file = path.join(folder, `${id}.json`);
      writeFileSync(file, JSON.stringify({
        id, title: 'Blocked send fixture', area: 'chat', sessions: { claude: 'synthetic-admission-session' }, createdAt: at, updatedAt: at, queued: [],
        messages: [
          { id: 'previous-question', role: 'user', text: 'Previous synthetic question', at },
          { id: 'previous-answer', role: 'assistant', text: 'Previous synthetic answer', at, vendor: 'claude', model: 'claude-haiku-5-5', status: 'done' },
        ],
      }));
      // The refused attempt copies the PDF before admission; its retry keeps that orphan and chooses the next safe name.
      const retryPdf = PDF.replace('.pdf', '-1.pdf');
      chatRecording(ctx, 'admission-chat.jsonl', [IMAGE_PART, { type: 'text', text: `${WORDS}\n\nAttached files (in your working folder):\n- attachments/${retryPdf}` }]);
      const setup = path.join(ctx.sandbox.data, 'admission.setup.json');
      writeFileSync(setup, JSON.stringify({ vendor: 'claude', version: '2.1.296', chat: 'admission-chat.jsonl' }));
      writeFileSync(path.join(ctx.sandbox.state, 'claude.signed-in'), 'synthetic fixture');
      const app = await ctx.launch({ claude: 'fake', recording: setup });
      const { page } = app;
      await page.click(css('.list .item').hasText('Blocked send fixture'));
      await page.waitCount(css('article.ai'), 1);
      await selectModel(page, 'Claude Haiku');
      const cpuBefore = await ctx.cpuMs(app);
      const started = Date.now();
      await page.fill(css('.composer textarea'), WORDS);
      await drop(page);
      await page.waitCount(css('.composer .attach-row .thumb'), 2);
      await page.waitFor('the fixture PNG and PDF bytes to commit', `(async () => { const d = await (${read(id)}); return d.images?.[0]?.base64 === ${JSON.stringify(PNG)} && d.files?.[0]?.base64 === ${JSON.stringify(PDF_BASE64)}; })()`);
      const draft = await page.eval<object>(read(id));
      await eventually('the existing draft warmup', 10_000, () => ctx.records().some((r) => r.args.includes('--resume')));
      const warm = ctx.records().length;
      const before = readFileSync(file);
      const beforeMb = await ctx.screenMemoryMb(app);
      // A read-only conversation cannot be replaced, so the turn is refused while its history stays readable.
      chmodSync(file, 0o444);
      const send = (await page.named('button', 'composer.send')).exact();
      await page.waitEnabled(send);
      await page.click(send);
      await page.waitVisible(css('.toast[role=alert]'));
      await page.waitFor('the refused send to restore its words and both attachments', `document.querySelector('.composer textarea')?.value === ${JSON.stringify(WORDS)} && document.querySelectorAll('.composer .attach-row .thumb').length === 2`);
      await page.waitFor('the restored attachment bytes to commit', holds(draft, id));
      assert.deepEqual(await page.eval(read(id)), draft, 'the refused send retains the exact committed draft names and bytes');
      ensure(before.equals(readFileSync(file)), 'the refused turn changes no saved history');
      equal(await page.count(css('article.ai')), 1, 'the refusal adds no answer');
      equal(await page.count(css('.mine')), 1, 'the refusal adds no user turn');
      equal(await page.count(css('.toast[role=alert]')), 1, 'the failed event and rejected command share one warning');
      ctx.notes.push(`recorded CLI launches before refusal ${warm}, after restoration ${ctx.records().length}`);
      const refusedMb = await ctx.screenMemoryMb(app);
      await ctx.shot(app, 'send-admission-refused-draft');
      chmodSync(file, 0o666);
      await page.click(css('.toast button'));
      await page.waitEnabled(send);
      await page.click(send);
      await page.waitFor('the recorded answer after retry', "document.querySelectorAll('article.ai .actions').length === 2");
      // Settled shows the actions before the CLI's final result has been saved.
      const messagesNow = (): Message[] => {
        try {
          return (JSON.parse(readFileSync(file, 'utf8')) as { messages: Message[] }).messages;
        } catch {
          return [];
        }
      };
      await eventually("the retry's saved completion", 20_000, () => messagesNow()[3]?.status === 'done');
      const messages = messagesNow();
      equal(messages.length, 4, 'retry saves exactly one new user turn and reply');
      equal(messages[2]?.text, WORDS, 'retry sends the original words');
      assert.deepEqual(messages[2]?.images, [{ mediaType: 'image/png', base64: PNG }], 'retry sends the exact PNG bytes');
      assert.deepEqual(messages[2]?.attachments, [retryPdf], 'retry names the retained PDF copy once');
      equal(readFileSync(path.join(`${ctx.sandbox.data}-chat-work`, id, 'attachments', retryPdf), 'utf8'), PDF_BYTES, 'retry sends the exact PDF bytes');
      equal(messages[3]?.status, 'done', 'the exact recording completed once');
      await page.waitFor('the accepted draft bytes and text to clear', `(async () => (await (${read(id)})).empty === true && document.querySelector('.composer textarea')?.value === '')()`);
      const acceptedMb = await ctx.screenMemoryMb(app);
      ctx.notes.push(`refusal and retry: ${((await ctx.cpuMs(app)) - cpuBefore).toFixed(0)} ms CPU over ${Date.now() - started} ms; ${beforeMb.toFixed(1)} / ${refusedMb.toFixed(1)} / ${acceptedMb.toFixed(1)} MB`);
      ensure(Math.max(beforeMb, refusedMb, acceptedMb) <= 500, 'the measured admission flow exceeded 500 MB');
      await ctx.shot(app, 'send-admission-retry-once');
      await ctx.close(app);
      // What the fake CLI did not expect is in its own trace, and in the app's words where the app forwards them.
      const said = `${app.output()}\n${readFileSync(path.join(ctx.sandbox.state, 'cli.log'), 'utf8').split('\n').filter((line) => line.includes(' MISMATCH ')).join('\n')}`;
      ensure(!said.includes('sent user') && !said.includes('recorded user'), `the exact one-input replay differed: ${said}`);
    },
  },
];
