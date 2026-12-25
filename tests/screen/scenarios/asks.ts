// Ported from testkit/src/screen/app.rs: what a button asks the AI on the person's behalf (a review, a recap).
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fixtures } from '../driver/app.ts';
import { git, gitProject } from '../driver/git.ts';
import { equal, pause, type Scenario, selectModel, setSize, startSettings } from '../driver/helpers.ts';
import { css } from '../driver/page.ts';
import { sameInput } from '../driver/replay.ts';

export const scenarios: Scenario[] = [
  {
    name: 'review change: both buttons send the request and stream findings into the project conversation',
    async run(ctx) {
      const { repo, launch } = gitProject(ctx);
      const copy = path.join(ctx.sandbox.data, 'copies', 'changed-project');
      mkdirSync(path.dirname(copy), { recursive: true });
      git(repo, 'worktree', 'add', '-b', 'faber/review-change', copy);
      writeFileSync(path.join(copy, 'fixture'), 'changed');
      const { conversation } = JSON.parse(readFileSync(path.join(fixtures, 'conversation-changes.json'), 'utf8')) as { conversation: Record<string, unknown> };
      conversation.projectId = 'demo';
      conversation.copy = { root: repo, path: copy, branch: 'faber/review-change', base: 'refs/heads/owner' };
      const folder = path.join(ctx.sandbox.data, 'conversations');
      mkdirSync(folder, { recursive: true });
      writeFileSync(path.join(folder, 'changed-project.json'), JSON.stringify(conversation));
      const app = await ctx.launch({ ...launch, claude: 'fake', recording: path.join(fixtures, 'claude/review-change.jsonl') });
      const { page } = app;
      await page.click((await page.named('button', 'area.projects')).exact());
      await page.click(css('.prow .item').hasText('Demo'));
      await page.click(css('.proj-chats .item').hasText('Update the greeting'));
      await selectModel(page, 'Claude Haiku');
      for (const [key, finding, scope] of [
        ['changes.review', 'The changed greeting has no fallback.', 'review tool'],
        ['changes.reviewSecurity', 'The changed path accepts untrusted input.', 'for bugs and security issues.'],
      ] as const) {
        await page.click(css('.topbar .pane-changes'));
        // Board 5-19: the review actions live in the diff header's "more" menu.
        await page.click(css('.change-more .iconbtn'));
        await page.waitCount(css('.change-menu [role=menuitem]'), 2);
        await page.click((await page.named('menuitem', key)).exact());
        await page.waitGone(css('.changes-view'));
        await page.waitFor("the review request in the person's conversation message", `[...document.querySelectorAll('.mine .you')].some(e => e.textContent.includes(${JSON.stringify(scope)}))`);
        await page.waitFor('the review findings streamed from the fake CLI', `[...document.querySelectorAll('article.ai .md')].some(e => e.textContent.includes(${JSON.stringify(finding)}))`);
        await page.waitFor('the review answer to settle', "document.querySelector('article.ai:last-of-type .actions') !== null");
      }
      await ctx.shot(app, 'review-change-findings');
      await ctx.close(app);
      sameInput(ctx, app, 'the fake CLI received different review words');
    },
  },
  {
    name: 'recap: button and slash ask the fake CLI on the side of an idle conversation without changing its thread',
    async run(ctx) {
      startSettings(ctx, 'en');
      const conversation = {
        id: 'recap-idle', title: 'Parser recap', area: 'chat', createdAt: 1, updatedAt: 2, sessions: { claude: 'parser-session' }, queued: [],
        messages: [
          { id: 'q1', role: 'user', text: 'Refactor the parser, then test it.', at: 1 },
          { id: 'a1', role: 'assistant', text: 'The parser is done. Tests remain open.', at: 2, vendor: 'claude', model: 'claude-sonnet-5-5', status: 'done' },
        ],
      };
      const folder = path.join(ctx.sandbox.data, 'conversations');
      mkdirSync(folder, { recursive: true });
      const file = path.join(folder, 'recap-idle.json');
      writeFileSync(file, JSON.stringify(conversation));
      let app = await ctx.launch({ claude: 'fake', recording: path.join(fixtures, 'claude/recap-on-demand.jsonl') });
      let { page } = app;
      await page.click(css('.list .item').hasText('Parser recap'));
      await page.waitVisible(css('article.ai .actions'));
      const thread = "JSON.stringify([...document.querySelectorAll('article')].map(e => e.textContent))";
      const before = await page.eval<string>(thread);
      await page.press('Control+;');
      await page.waitVisible(css('#aside-box'));
      for (const entry of ['button', 'menu', 'send'] as const) {
        if (entry === 'button') await page.click(css('.aside-recap'));
        else {
          // In a narrow window the open column holds the focus: close it, as a person would, before typing.
          await page.click((await page.named('button', 'run.close')).exact());
          await page.fill(css('.composer textarea'), '/recap');
          if (entry === 'menu') {
            // The list opens after its own short delay, longer on a slow machine.
            await page.waitVisible(css('.mentions [role=option]').hasText('/recap'));
            await page.click(css('.mentions [role=option]').hasText('/recap'));
          } else {
            // Answers on the side carry their own "Send to the agent" buttons: only the composer's own.
            await page.click(css('.composer').role('button', await page.textOf('composer.send')).exact());
          }
        }
        await page.waitCount(css('.aside[data-state=done]'), 1);
        equal(await page.innerText(css('.aside-answer').last()), 'You asked for a parser refactor. The parser is done. Tests remain open.', "the fake CLI's side answer");
        equal(await page.eval(thread), before, 'the main thread after a recap');
        // Clear in the head empties the side chat, so the next entry asks the recorded recap again with no earlier turns.
        if (entry !== 'send') {
          await page.click(css('.side-head').role('button', await page.textOf('aside.clear')).exact());
          await page.waitCount(css('.aside'), 0);
        }
        equal(await page.eval("document.querySelector('.composer textarea').value"), '', 'recap inserts nothing');
        const saved = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
        for (const key of ['messages', 'queued', 'sessions'] as const) assert.deepEqual(saved[key], conversation[key], `saved ${key} after ${entry}`);
      }
      const settled = "document.getAnimations().every((a) => a.effect.getTiming().iterations === Infinity || a.playState !== 'running')";
      // The side chat is kept with the conversation: closed and opened again, the answer is still there.
      await page.click((await page.named('button', 'run.close')).exact());
      await page.press('Control+;');
      await page.waitCount(css('.aside[data-state=done]'), 1);
      // The column slides in; each picture is taken once it has settled.
      await page.waitFor('the side chat to settle', settled);
      await ctx.shot(app, 'recap-idle');
      await ctx.close(app);
      sameInput(ctx, app, 'the fake CLI received a different question');
      // And after a restart, from its own file beside the conversation, which it never touched.
      const turns = JSON.parse(readFileSync(path.join(ctx.sandbox.data, 'side-chats', 'recap-idle.json'), 'utf8')) as unknown[];
      equal(turns.length, 1, 'turns kept in the side chat file');
      app = await ctx.launch({ claude: 'fake' });
      page = app.page;
      await page.click(css('.list .item').hasText('Parser recap'));
      await page.waitVisible(css('article.ai .actions'));
      await page.press('Control+;');
      await page.waitCount(css('.aside[data-state=done]'), 1);
      equal(await page.eval(thread), before, 'the main thread after a restart');
      await page.waitFor('the side chat to settle', settled);
      await ctx.shot(app, 'side-chat-kept');
      await setSize(page, 720, 800);
      await pause(0.5);
      await ctx.shot(app, 'side-chat-720');
      await ctx.close(app);
    },
  },
];
