// Ported from testkit/src/screen/app.rs: a project conversation works in a copy of its own, and commits only what is ticked.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fixtures } from '../driver/app.ts';
import { git, gitProject } from '../driver/git.ts';
import { claudeChat, ensure, equal, type Scenario } from '../driver/helpers.ts';
import { css } from '../driver/page.ts';

export const scenarios: Scenario[] = [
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
