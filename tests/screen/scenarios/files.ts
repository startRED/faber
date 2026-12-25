// Ported from testkit/src/screen/app.rs: folders and files the person opens.
import { mkdirSync, readFileSync, rmdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { css, role } from '../driver/page.ts';
import { claudeChat, ensure, equal, pause, type Scenario, setSize, startSettings } from '../driver/helpers.ts';

export const scenarios: Scenario[] = [
  {
    name: 'recent folders open a project in one click and a folder that is gone cannot be picked',
    async run(ctx) {
      startSettings(ctx, 'en');
      const work = path.join(ctx.sandbox.data, 'work');
      const at = (name: string) => path.join(work, name);
      const names = ['alpha', 'beta', 'gamma', 'delta', 'epsilon'];
      for (const name of names) mkdirSync(at(name), { recursive: true });
      // "gamma" is stored but gone from the disk by the time the screen is read.
      rmdirSync(at('gamma'));
      writeFileSync(path.join(ctx.sandbox.data, 'recents.json'),
        JSON.stringify({ folders: names.map(at), environments: [{ id: 'env-1', name: 'Pair', folders: [at('alpha'), at('beta')] }] }));
      const app = await ctx.launch(claudeChat());
      const { page } = app;
      await page.click((await page.named('button', 'area.projects')).exact());
      await page.waitVisible(await page.named('heading', 'empty.openProjectTitle'));
      const rows = css('.recents section:first-child .rec');
      await page.waitCount(rows, 5);
      const gone = css('.recents .rec.gone .rec-main');
      equal(await page.count(gone), 1, 'folders shown as gone');
      // It keeps its focus (the menu key reaches its removal), so it is marked, not disabled.
      equal(await page.attr(gone, 'aria-disabled'), 'true', 'a folder that is gone is marked so');
      await ctx.shot(app, 'recents-open-project');
      await page.click(rows.css('.rec-main').hasText('alpha'));
      await page.waitVisible(role('heading', 'alpha'));
      await ctx.shot(app, 'recents-opened');
      const saved = readFileSync(path.join(ctx.sandbox.data, 'projects.json'), 'utf8');
      ensure(saved.includes('alpha'), `the project was not saved: ${saved}`);
    },
  },
  {
    name: 'a file a reply names opens at its line in the running column, and one outside the folder does not',
    async run(ctx) {
      startSettings(ctx, 'en');
      const folder = path.join(ctx.sandbox.dir, 'named-files');
      mkdirSync(path.join(folder, 'src'), { recursive: true });
      writeFileSync(path.join(folder, 'src/app.ts'), Array.from({ length: 300 }, (_, i) => `line ${i + 1}\n`).join(''));
      writeFileSync(path.join(ctx.sandbox.dir, 'outside.txt'), 'not for the reply');
      const at = 1_790_000_000_000;
      const id = '5f1c0000-0000-4000-8000-0000000000f1';
      const reply = '[The old note](../outside.txt) is gone; the greeting is in `src/app.ts:240`.';
      mkdirSync(path.join(ctx.sandbox.data, 'conversations'), { recursive: true });
      writeFileSync(path.join(ctx.sandbox.data, 'conversations', `${id}.json`), JSON.stringify({
        id, title: 'Named file', area: 'chat', sessions: {}, createdAt: at, updatedAt: at, workingFolder: folder,
        messages: [
          { id: '5f1c0000-0000-4000-8000-0000000000f2', role: 'user', text: 'Where is the greeting?', at },
          { id: '5f1c0000-0000-4000-8000-0000000000f3', role: 'assistant', text: reply, at: at + 1, vendor: 'claude', model: 'claude-haiku-5-5', status: 'done' },
        ],
      }));
      const app = await ctx.launch(claudeChat());
      const { page } = app;
      // The CI window's size: the running column covers the conversation there instead of sitting beside it.
      await setSize(page, 1028, 779);
      await page.click(css('.list .item').hasText('Named file'));
      await page.click(css('article.ai a.file-ref').hasText('src/app.ts:240'));
      await page.waitVisible(css('.file-view .file-line.mark'));
      equal(await page.count(css('.file-line.mark')), 1, 'one line is marked');
      equal(await page.innerText(css('.file-line.mark')), 'line 240', 'the marked line is the one the reply named');
      equal(await page.count(css('.file-line')), 300, 'the whole short file is shown');
      await page.waitFor('the marked line to be in view',
        "(() => { const m = document.querySelector('.file-line.mark').getBoundingClientRect(); const b = document.querySelector('.file-view').getBoundingClientRect(); return m.top >= b.top && m.bottom <= b.bottom; })()");
      // The column's entrance has ended before the picture the visual critique reads.
      await pause(0.5);
      await ctx.shot(app, 'file-at-a-line');
      await page.click(await page.named('button', 'agent.back'));
      await page.waitGone(css('.file-view'));
      // A column that covers the conversation leaves it inert: it closes before the next link is clicked.
      await page.click(await page.named('button', 'run.close'));
      await page.waitGone(css('.runcol'));
      await page.click(css('article.ai a.file-ref').hasText('The old note'));
      await page.waitVisible(css('.file-view [role=status]').hasText(await page.textOf('error.file.outside')));
      equal(await page.count(css('.file-line')), 0, 'nothing outside the folder is shown');
    },
  },
];
