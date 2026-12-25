// Ported from testkit/src/screen/sentinel.rs `reading`: the conversation's column at every width, in two looks.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { claudeChat, ensure, invoke, pause, type Scenario, startSettings } from '../driver/helpers.ts';
import { css } from '../driver/page.ts';

const ID = '5f1c0000-0000-4000-8000-0000000000c3';
const REPORT = '# Reading report\n\nA paragraph explaining the result clearly.\n\n- First item\n- Second item\n\n```js\nconst answer = 42;\n```\n\n| Item | Result |\n| --- | --- |\n| One | Ready |';

const measure = (width: number) => `(() => {
  const col = document.querySelector('.thread .col'), composer = document.querySelector('.dock .composer');
  const thread = document.querySelector('.thread'), mine = document.querySelector('.mine'), text = mine?.querySelector('.you');
  const a = col?.getBoundingClientRect(), b = composer?.getBoundingClientRect();
  const send = composer?.querySelector('button.send[type=submit]'), s = send?.getBoundingClientRect();
  const expected = ${width} === 1280 ? 760 : (${width} >= 1600 ? 960 : null);
  return { aligned: !!a && !!b && Math.abs(a.width-b.width)<2 && Math.abs((a.left+a.right)-(b.left+b.right))<2,
    width: !expected || Math.abs(a.width-expected)<2, overflow: thread.scrollWidth <= thread.clientWidth + 1 && col.scrollWidth <= col.clientWidth + 1,
    attachment: text?.firstElementChild?.matches('.thumbs') && text.firstElementChild.textContent.includes('notes.txt') && text.textContent.trimEnd().endsWith('Please review these files.'),
    send: !!s && s.width > 0 && s.height > 0 && s.top >= 0 && s.bottom <= innerHeight && s.left >= 0 && s.right <= innerWidth };
})()`;

export const scenarios: Scenario[] = [
  {
    name: 'conversation redesign: reading',
    async run(ctx) {
      startSettings(ctx, 'en');
      const folder = path.join(ctx.sandbox.data, 'conversations');
      mkdirSync(folder, { recursive: true });
      writeFileSync(path.join(folder, `${ID}.json`), JSON.stringify({
        id: ID, title: 'Reading scenario', area: 'chat', sessions: {}, createdAt: 1, updatedAt: 1,
        messages: [
          { id: 'r-1', role: 'user', text: 'Please review these files.', attachments: ['notes.txt', 'diagram.pdf'], at: 0, status: 'done' },
          { id: 'r-2', role: 'assistant', text: REPORT, thinking: 'Consider the request.', at: 0, status: 'done', tools: [
            { id: 'one', name: 'Read', input: { file_path: 'notes.txt' }, ok: true }, { id: 'two', name: 'Read', input: { file_path: 'diagram.pdf' }, ok: true }] },
        ],
      }));
      const app = await ctx.launch(claudeChat());
      const { page } = app;
      await page.eval(`localStorage.setItem('faber.place', JSON.stringify({area:'chat',id:'${ID}'})); true`);
      const problems: string[] = [];
      for (const look of ['sala', 'manha']) {
        for (const [width, height] of [[1920, 1080], [1600, 900], [1280, 800], [720, 800], [720, 520], [720, 480]] as const) {
          // The settings are saved through the app's own command, the window is resized and the screen loaded again.
          await invoke(page, 'save_settings', { patch: { language: 'en', appearance: { base: look, textSize: 15, motion: 'none' } } });
          await page.cdp.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
          await page.waitFor('the window size', `innerWidth === ${width} && innerHeight === ${height}`);
          // The screen suppresses motion for a quarter of a second after a resize.
          await pause(0.4);
          await page.reload();
          await page.waitFor('the settings to show', `document.documentElement.lang === 'en' && document.documentElement.dataset.base === '${look}'`);
          await page.waitVisible(css('.col > article.ai'));
          await page.fill(css('.composer textarea'), 'A draft ready to send');
          await page.eval("document.querySelector('.thread').scrollTop = 0; true");
          await ctx.shot(app, `conversation-redesign-reading-${look}-${width}x${height}`);
          const result = await page.eval<Record<string, boolean>>(measure(width));
          for (const key of ['aligned', 'width', 'overflow', 'attachment', 'send']) {
            if (result[key] !== true) problems.push(`${look} ${width}x${height}: ${key}`);
          }
          if (height > 520) continue;
          const before = await page.eval("document.querySelector('.thread').scrollTop");
          await page.press('Control+f');
          await page.waitVisible(css('.find'));
          await ctx.shot(app, `conversation-redesign-search-${look}-${width}x${height}`);
          const search = await page.eval<{ clear: boolean }>(`(() => {
            const thread = document.querySelector('.thread'), find = document.querySelector('.find');
            const messageTop = document.querySelector('.mine .you').getBoundingClientRect().top;
            const bar = find.getBoundingClientRect();
            return { messageTop, barBottom: bar.bottom, barTop: bar.top, threadTop: thread.getBoundingClientRect().top,
              padding: getComputedStyle(thread).paddingTop, scroll: thread.scrollTop, clear: messageTop >= bar.bottom };
          })()`);
          if (search.clear !== true) problems.push(`${look} ${width}x${height}: search covers the first message (scroll before ${String(before)}, after ${JSON.stringify(search)})`);
          await page.press('Escape');
          await page.eval("document.querySelector('.composer textarea').focus(); true");
          let reached = false;
          for (let i = 0; i < 12 && !reached; i++) {
            await page.press('Tab');
            reached = (await page.eval("document.activeElement === document.querySelector('.composer button.send[type=submit]')")) === true;
          }
          if (!reached) problems.push(`${look} ${width}x${height}: tab to send`);
        }
      }
      ensure(problems.length === 0, `reading checks failed: ${problems.join(', ')}`);
      await ctx.close(app);
    },
  },
];
