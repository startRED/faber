// Ported from testkit/src/screen/app.rs: a project conversation works in a copy of its own, and commits only what is ticked.
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fixtures } from '../driver/app.ts';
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
      const { launch } = gitProject(ctx);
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
  {
    name: "commit from changes: the ticked files are committed on the copy's branch after the repository's own hook",
    async run(ctx) {
      const { repo, launch } = gitProject(ctx);
      const copy = path.join(ctx.sandbox.data, 'copies', 'changed-project');
      mkdirSync(path.dirname(copy), { recursive: true });
      git(repo, 'worktree', 'add', '-b', 'faber/commit-local', copy);
      const ownerBefore = git(repo, 'rev-parse', 'refs/heads/owner');
      const tools = ['a.txt', 'b.txt', 'c.txt'].map((name) => {
        writeFileSync(path.join(copy, name), 'one\n');
        return { id: `edit-${name}`, name: 'Write', input: { file_path: name }, ok: true };
      });
      const recorded = JSON.parse(readFileSync(path.join(fixtures, 'conversation-changes.json'), 'utf8')) as {
        conversation: Record<string, unknown> & { messages: Array<Record<string, unknown>> };
      };
      const conversation = recorded.conversation;
      conversation.projectId = 'demo';
      (conversation.messages[1] as Record<string, unknown>).tools = tools;
      conversation.copy = { root: repo, path: copy, branch: 'faber/commit-local', base: 'refs/heads/owner' };
      const folder = path.join(ctx.sandbox.data, 'conversations');
      mkdirSync(folder, { recursive: true });
      writeFileSync(path.join(folder, 'changed-project.json'), JSON.stringify(conversation));

      const app = await ctx.launch({ ...claudeChat(), ...launch });
      const { page } = app;
      await page.click((await page.named('button', 'area.projects')).exact());
      await page.click(css('.prow .item').hasText('Demo'));
      await page.click(css('.proj-chats .item').hasText('Update the greeting'));
      await page.click(css('.topbar .pane-changes'));
      const ticks = css('.change-list input.change-tick');
      await page.waitCount(ticks, 3);
      // c.txt (the last row) stays out of the commit.
      await page.click(css('.change-list li:nth-child(3) input.change-tick'));
      const two = await page.textOf('changes.included', undefined, { n: 2 });
      ensure((await page.innerText(css('.change-included'))).includes(two), 'the list counts the two ticked files');
      // Board 5-19: the box is always open; Ctrl+Enter is the GitHub send, so the local commit is its own button.
      const save = await page.named('button', 'commit.save');
      const subject = css('.commit-box input.commit-subject');
      await page.fill(subject, 'fix: save two files');
      await page.click(save);
      await page.waitVisible(css('.commit-saved'));
      equal(git(copy, 'log', '-1', '--format=%s'), 'fix: save two files', 'the message the person wrote');
      equal(git(copy, 'show', '--name-only', '--format=', 'HEAD').replaceAll('\r\n', '\n'), 'a.txt\nb.txt', 'only the ticked files are in the commit');
      equal(git(copy, 'rev-parse', '--abbrev-ref', 'HEAD'), 'faber/commit-local', "on the copy's own branch");
      equal(git(copy, 'status', '--porcelain'), '?? c.txt', 'the unticked file is untouched');
      equal(git(repo, 'rev-parse', 'refs/heads/owner'), ownerBefore, "the person's own branch did not move");
      // The committed files leave the choice; the one left can be saved too, but the repository's own hook refuses first.
      await page.waitCount(ticks, 1);
      const hook = path.join(repo, '.git', 'hooks', 'pre-commit');
      writeFileSync(hook, "#!/bin/sh\necho 'lint says no' >&2\nexit 1\n");
      await page.fill(subject, 'fix: the last file');
      await page.click(save);
      await page.waitVisible(css('.commit-error'));
      ensure((await page.innerText(css('.commit-error'))).includes('lint says no'), "the hook's own words reach the person");
      equal(git(copy, 'log', '-1', '--format=%s'), 'fix: save two files', 'a refused hook makes no commit');
      rmSync(hook);
      await page.click(save);
      await page.waitVisible(css('.commit-saved'));
      await page.waitCount(ticks, 0);
      equal(git(copy, 'status', '--porcelain'), '', 'everything is saved');
      await ctx.shot(app, 'commit-from-changes');
    },
  },
];
