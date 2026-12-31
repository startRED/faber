// Ported from testkit/src/screen/app.rs: a project conversation works in a copy of its own, and commits only what is ticked.
import { existsSync, statSync, statfsSync } from 'node:fs';
import path from 'node:path';
import { git, gitProject } from '../driver/git.ts';
import { ask, claudeChat, ensure, equal, pause, type Scenario, selectModel } from '../driver/helpers.ts';
import { css, type Page } from '../driver/page.ts';

/** Technical details of a project conversation, from the newest answer's More menu. */
async function openDetails(page: Page): Promise<void> {
  await page.click(css('article.ai.newest .answer-more'));
  await page.click(css('.cmenu [role=menuitem]').hasText(await page.textOf('details.title')));
}

const isDirectory = (file: string) => existsSync(file) && statSync(file).isDirectory();

export const scenarios: Scenario[] = [
  {
    name: 'each project conversation works in a copy of its own, its branch in Technical details, and the copy goes with it',
    async run(ctx) {
      const { repo, launch } = gitProject(ctx);
      const { bavail, bsize } = statfsSync(ctx.sandbox.data);
      const ahead = (): string => git(repo, 'branch', '--list', 'faber/ready-*').replace(/^[+* ]+/, '');
      const app = await ctx.launch({ ...claudeChat(), ...launch });
      const { page } = app;
      await page.click((await page.named('button', 'area.projects')).exact());
      await page.click(css('.prow .item').hasText('Demo'));
      const heading = css('.welcome-grid .home-heading h1').hasText('Demo');
      await page.waitVisible(heading);
      const copies: Array<[branch: string, folder: string]> = [];
      for (const question of ['Fix the first thing', 'Fix the second thing']) {
        if (copies.length) {
          await page.click(css('button.newchat'));
          await page.waitVisible(heading);
        }
        // A chosen model starts at once; Auto would wait for its routing question, which this recording does not hold.
        await selectModel(page, 'Claude Haiku');
        // Faber makes the copy while the words are typed, unless the drive is short of room.
        await page.fill(css('.composer textarea'), question);
        const room = bavail * bsize > 11 * 1024 ** 3;
        for (let i = 0; room && i < 60 && !ahead(); i++) await pause(0.25);
        const ready = ahead().replace('faber/ready-', '');
        ensure(!room || ready !== '', 'the copy is there before the message is sent');
        if (!room) ctx.notes.push('the drive is short of room: no copy was made ahead');
        await ask(page, question);
        // The topbar keeps the title only; the copy's branch and folder are in Technical details.
        equal(await page.count(css('.crumb').hasText('faber/')), 0, 'the crumb names no branch');
        await openDetails(page);
        const row = css('[data-testid=details-copy]');
        await page.waitVisible(row);
        const text = await page.innerText(row);
        const branch = (text.split('\n')[0] ?? '').replace(/^Separate copy: /, '');
        const tip = await page.innerText(css('[data-testid=details-copy] span'));
        // The app sees its data folder through the sandbox; the same copy is found here by its name.
        const shown = tip.trim();
        const named = path.basename(path.dirname(shown)) === 'copies';
        const folder = path.join(ctx.sandbox.data, 'copies', path.basename(shown));
        // The crumb names the copy as soon as it is planned; the checkout lands a moment later.
        for (let i = 0; i < 40 && !isDirectory(folder); i++) await pause(0.25);
        ensure(branch.startsWith('faber/fix-the-'), `the details name the copy's branch: ${text}`);
        ensure(named && isDirectory(folder), `the details show the copy's folder, which exists: ${tip}`);
        if (ready) equal(path.basename(folder), ready, 'the message took the copy made for it');
        for (let i = 0; i < 40 && ahead(); i++) await pause(0.25);
        equal(ahead(), '', 'which now has its real name');
        copies.push([branch, folder]);
        // The copy is what this checks, not the answer: the reply is stopped so the conversation can go.
        const stop = (await page.named('button', 'composer.stop')).exact();
        await page.click(stop);
        await page.waitGone(stop);
      }
      const [first, second] = copies as [[string, string], [string, string]];
      ensure(first[0] !== second[0] && first[1] !== second[1], `each conversation has its own: ${JSON.stringify(copies)}`);
      const row = css('.proj-chats .crow').hasText('Fix the first thing');
      await page.hover(row.css('.item'));
      const x = row.css('.x');
      await page.click(x);
      await pause(0.6);
      await page.click(x);
      // The row leaves at once and comes back if Faber asks first. On a slow runner a reply that has just been stopped can
      // still count as at work: then the row asks to discard, and a person says yes.
      let asked = false;
      for (let i = 0; i < 40 && existsSync(first[1]); i++) {
        if (!asked && (await page.count(row.css('.x.confirm'))) > 0) {
          asked = true;
          await page.hover(row.css('.item'));
          await pause(0.6);
          await page.click(row.css('.x'));
        }
        await pause(0.25);
      }
      const why = () => app.output().split('\n').filter((line) => line.includes('asks first') || line.includes('copy stays')).join(' | ');
      if (asked) ctx.notes.push(`the delete asked to discard first: ${why()}`);
      await page.waitGone(css('.proj-chats .crow').hasText('Fix the first thing'));
      ensure(!existsSync(first[1]), `the deleted conversation's copy is gone: ${first[1]}; ${why()}`);
      ensure(isDirectory(second[1]), `the other copy stays: ${second[1]}`);
      await ctx.shot(app, 'copy-per-conversation');
    },
  },
];
