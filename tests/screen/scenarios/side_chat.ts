// A conversation beside another one (R654) in the real app: the button opens it, its own model answers, and pictures show in it.
import { copyFileSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { root } from '../driver/app.ts';
import { claudeChat, ensure, equal, invoke, pause, QUESTION, type Scenario, setSize, startSettings } from '../driver/helpers.ts';
import { css } from '../driver/page.ts';

const LOOK = `The new front page is half done. This is how it looks now:

![The front page](page.png)

| Part | State |
| --- | --- |
| Header | done |
| Price list | being written |

The **price list** still shows example numbers.`;

export const scenarios: Scenario[] = [
  {
    name: 'side conversation: a button opens a second chat with its own model, and pictures show in it',
    async run(ctx) {
      startSettings(ctx, 'en');
      const work = path.join(ctx.sandbox.dir, 'site');
      const folder = path.join(ctx.sandbox.data, 'conversations');
      mkdirSync(work, { recursive: true });
      mkdirSync(folder, { recursive: true });
      copyFileSync(path.join(root, 'docs/media/hero.png'), path.join(work, 'page.png'));
      const at = Date.now() - 60_000;
      const write = (c: { id: string; title: string; sideOf?: string; workingFolder?: string; messages: object[] }) => writeFileSync(path.join(folder, `${c.id}.json`), JSON.stringify({ area: 'chat', sessions: {}, createdAt: at, updatedAt: at, ...c }));
      write({
        id: 'main', title: 'New front page', workingFolder: realpathSync(work),
        messages: [
          { id: 'q', role: 'user', text: 'Redo the front page with a clear price list.', at },
          { id: 'a', role: 'assistant', vendor: 'claude', model: 'claude-sonnet-5-5', status: 'done', at, text: 'I am starting with the header, then the price list.\n\nThe header is done. The price list comes next.' },
        ],
      });
      write({
        id: 'side', title: 'How the page looks', sideOf: 'main',
        messages: [
          { id: 'sq', role: 'user', text: 'Show me how the page looks', at },
          { id: 'sa', role: 'assistant', vendor: 'claude', model: 'claude-sonnet-5-5', status: 'done', at, text: LOOK },
        ],
      });
      // What the side conversation sends carries the main one's record: the fake answers any words.
      const recording = path.join(ctx.sandbox.dir, 'chat.any.jsonl');
      copyFileSync(claudeChat().recording!, recording);
      const app = await ctx.launch({ ...claudeChat(), recording });
      const { page } = app;
      await setSize(page, 1920, 1080);
      equal(await page.count(css('.list .item').hasText('How the page looks')), 0, 'a side conversation in the sidebar');
      await page.click(css('.list .item').hasText('New front page'));
      const beside = css('.beside-talk');
      await page.click(css('.pane-side'));
      await page.waitVisible(beside.css('article').hasText('half done'));
      await page.waitFor('the picture', "!!document.querySelector('.beside-talk .reply-media-picture-button img')?.naturalWidth");
      await pause(0.5);
      await ctx.shot(app, 'side-chat-picture');

      // Another one, with the model chosen before the first word.
      await page.click(css('.beside-new'));
      await page.waitVisible(css('.beside-start'));
      await ctx.shot(app, 'side-chat-new');
      await page.click(beside.css('.model-chip'));
      await page.waitVisible(css('.model-menu, [role=listbox]'));
      await pause(0.3);
      await ctx.shot(app, 'side-chat-models');
      await page.press('Escape');
      await page.fill(beside.css('.composer textarea'), QUESTION);
      await page.pressOn(beside.css('.composer textarea'), 'Enter');
      await page.waitVisible(beside.css('article .md'));
      await page.waitVisible(beside.css('.beside-tell'));
      await ctx.shot(app, 'side-chat-answered');
      equal(await page.count(css('.main .thread article')), 1, 'answers in the main conversation');
      const list = await invoke<{ conversations: Array<{ id: string; sideOf?: string }> }>(page, 'state');
      equal(list.conversations.filter((c) => c.sideOf === 'main').length, 2, 'side conversations of the main one');

      // What it answered goes to the other one's box, unsent.
      await page.click(beside.css('.beside-tell'));
      await page.waitFor('the words in the main box', "document.querySelector('.main .dock .composer textarea').value.length > 20");
      // Both stay a click away, here and in a smaller window.
      await setSize(page, 1280, 800);
      await page.click(css('.beside-pick'));
      await page.waitVisible(css('.cmenu'));
      await ctx.shot(app, 'side-chat-switch');
      await page.click(css('.cmenu [role^=menuitem]').hasText('How the page looks'));
      await page.waitVisible(beside.css('article').hasText('half done'));
      await ctx.shot(app, 'side-chat-1280');
      await page.click(css('.side-wide'));
      await page.waitVisible(css('.runcol.wide .beside-talk'));
      await ctx.shot(app, 'side-chat-wide');
      await page.click(css('.side-wide'));
      await setSize(page, 1000, 720);
      await pause(0.5);
      await ctx.shot(app, 'side-chat-1000');
      ensure(await page.eval("document.querySelector('.beside-work').scrollWidth <= document.querySelector('.beside-work').clientWidth"), 'the side conversation is wider than its column');
    },
  },
];
