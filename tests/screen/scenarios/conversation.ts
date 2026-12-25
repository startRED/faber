// Ported from testkit/src/screen/app.rs: what a person does with a conversation once it has an answer.
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fixtures } from '../driver/app.ts';
import { css } from '../driver/page.ts';
import { ask, claudeChat, ensure, equal, pause, QUESTION, type Scenario, selectModel, startSettings } from '../driver/helpers.ts';

const listed = (count: number) => `document.querySelectorAll('.list .item').length === ${count}`;

export const scenarios: Scenario[] = [
  {
    name: 'deleting a conversation asks once, then removes it',
    async run(ctx) {
      startSettings(ctx, 'en');
      const { page } = await ctx.launch(claudeChat());
      await ask(page, QUESTION);
      await page.waitVisible((await page.named('article', 'answer.label')).css('.actions'));
      await page.hover(css('.list .crow .item'));
      const x = css('.list .crow .x');
      await page.click(x);
      equal(await page.innerText(x), await page.textOf('side.confirmDelete'), 'the first click asks');
      // Past the time a double click takes: the row never takes one as its answer.
      await pause(0.6);
      await page.click(x);
      await page.waitFor('the list to be empty', listed(0));
    },
  },
  {
    name: 'editing a message sends it as a branch and keeps the original conversation',
    async run(ctx) {
      startSettings(ctx, 'en');
      const app = await ctx.launch(claudeChat());
      const { page } = app;
      await ask(page, QUESTION);
      const actions = (await page.named('article', 'answer.label')).css('.actions');
      await page.waitVisible(actions);
      await page.hover(css('.you'));
      await page.click(await page.named('button', 'mine.editLabel'));
      await page.click(await page.named('button', 'mine.sendBranch'));
      await page.waitVisible(actions);
      await page.waitFor('two conversations in the list', listed(2));
      await ctx.shot(app, 'branch');
    },
  },
  {
    name: 'a retry is a version of the message and the arrows walk the versions (task 200)',
    async run(ctx) {
      startSettings(ctx, 'en');
      const app = await ctx.launch(claudeChat());
      const { page } = app;
      await ask(page, QUESTION);
      const actions = (await page.named('article', 'answer.label')).css('.actions');
      await page.waitVisible(actions);
      const retry = (await page.textOf('answer.retry')).split('{')[0]?.trim() ?? '';
      await page.rightClick(css('article.ai'));
      await page.click(css('.cmenu [role=menuitem]').hasText(retry));
      await page.waitFor('two conversations in the list', listed(2));
      await page.waitVisible(actions);
      const count = "document.querySelector('.versions span')?.textContent";
      await page.waitFor('the retry to be version 2 of 2', `${count} === '2/2'`);
      await page.click(await page.named('button', 'mine.versionBack'));
      await page.waitFor('the first version to open', `${count} === '1/2'`);
      await page.pressOn(await page.named('button', 'mine.versionNext'), 'ArrowRight');
      await page.waitFor('the arrow key to open the second version', `${count} === '2/2'`);
      // Focus stays on the arrows, so the keys keep walking.
      const onArrows = "!!document.activeElement?.closest('.versions')";
      await page.waitFor('focus to come back to the arrows', onArrows);
      await page.press('ArrowLeft');
      await page.waitFor('the arrow keys to walk back', `${count} === '1/2'`);
      await page.waitFor('focus to come back to the arrows', onArrows);
      await page.press('ArrowRight');
      await page.waitFor('and forth again', `${count} === '2/2'`);
      await ctx.shot(app, 'versions');
      const here = await page.textOf('answer.branchHere');
      await page.waitVisible(actions);
      await page.rightClick(css('article.ai .model'));
      await page.waitVisible(css('.cmenu [role=menuitem]').hasText(here));
      await page.click(css('.cmenu [role=menuitem]').hasText(here));
      await page.waitFor('three conversations in the list', listed(3));
      // The newest conversation is the branch and the open one; its question still has two versions.
      await page.waitFor('the branch to open', "document.querySelector('.list .item')?.getAttribute('aria-current') === 'true'");
      await page.waitFor('its question to show its versions', `${count} === '2/2'`);
      equal(await page.count(css('.you')), 1, 'the branch holds the question');
      equal(await page.count(css('article.ai')), 1, 'and its answer, with nothing sent');
    },
  },
  {
    name: 'edit-queued: edited words reach the CLI in the same queued message',
    async run(ctx) {
      startSettings(ctx, 'en');
      const app = await ctx.launch({ claude: 'fake', recording: path.join(fixtures, 'claude/edit-queued.jsonl') });
      const { page } = app;
      // This recording starts with the person's message, not Auto's separate routing question.
      await selectModel(page, 'Claude Haiku');
      await ask(page, 'Start queued edit');
      // The CLI has ended its answer but is still closing the turn, so the next message waits.
      await page.waitFor('the answer to settle', "document.querySelector('article.ai .actions') !== null");
      await ask(page, 'Original queued words');
      await page.click(await page.named('button', 'queue.editLabel'));
      const field = await page.labelled('queue.editLabel');
      await page.fill(field, 'Edited queued words\nSecond line');
      await ctx.shot(app, 'edit-queued-editor');
      await page.pressOn(field, 'Enter');
      await page.waitFor('the saved queued words', "document.querySelector('.queue-text')?.textContent === 'Edited queued words\\nSecond line'");
      await ctx.shot(app, 'edit-queued-saved');
      writeFileSync(path.join(ctx.sandbox.state, 'release'), '');
      // The fake CLI echoes its expected input, so reading only the bubble would not prove what it received.
      await page.waitFor('the edited message to reach the CLI',
        "[...document.querySelectorAll('article.ai .md')].some(e => e.textContent.includes('Received edited queue words.'))");
      await page.waitFor('the queue to empty', "document.querySelectorAll('.mine.queued').length === 0");
      ensure((await page.innerText(css('.mine .you').hasText('Edited queued words'))).includes('Second line'), 'the sent message lost the edit');
      await ctx.close(app);
      const output = app.output();
      ensure(!output.includes('sent user') && !output.includes('recorded user'), `the fake CLI received different words: ${output}`);
    },
  },
];
