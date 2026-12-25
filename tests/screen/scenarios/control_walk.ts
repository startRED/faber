// Ported from testkit/src/screen/control_walk.rs: controls exercised through the real app, never through components.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fixtures } from '../driver/app.ts';
import { isVisible } from '../driver/elements.ts';
import { ask, ensure, equal, eventually, noCli, type Scenario, seedConversation, seedProject, selectModel, startSettings, TWO_WRITES } from '../driver/helpers.ts';
import { css } from '../driver/page.ts';
import { gone, openSpawned, stop } from '../driver/spawn.ts';

const ACTIVE = '5f1c0000-0000-4000-8000-0000000000c1';
const DISMISS = '5f1c0000-0000-4000-8000-0000000000c2';
const OPEN = '5f1c0000-0000-4000-8000-0000000000c3';
const MAXIMIZED = 'window.faberShell.window.isMaximized()';

export const scenarios: Scenario[] = [
  {
    name: 'control walk: a running project row opens its conversation and its details',
    async run(ctx) {
      ctx.writeSettings({ language: 'en', setup: 'done', appearance: { base: 'sala' }, tutorialDone: true, permissions: 'ask' });
      seedProject(ctx, 'Control proof');
      // The recording expects its first request alone; seeded replies would prepend a history transcript to that input.
      const conversations = path.join(ctx.sandbox.data, 'conversations');
      mkdirSync(conversations, { recursive: true });
      writeFileSync(path.join(conversations, `${ACTIVE}.json`), JSON.stringify({
        id: ACTIVE, title: 'Active control proof', area: 'project', projectId: 'demo', sessions: {},
        createdAt: 1_790_000_000_000, updatedAt: 1_790_000_000_000, messages: [],
      }));
      // This project asks about its own files, not the recorder's absolute Windows folder.
      const lines = readFileSync(path.join(fixtures, 'claude/tools.jsonl'), 'utf8').split('\n').filter(Boolean).map((line) => {
        const entry = JSON.parse(line) as { msg?: { request?: { input?: { file_path?: string } } } };
        const input = entry.msg?.request?.input;
        if (input?.file_path) input.file_path = input.file_path.split(/[/\\]/).at(-1)!;
        return JSON.stringify(entry);
      });
      const recording = path.join(ctx.sandbox.dir, 'control-writes.jsonl');
      writeFileSync(recording, lines.join('\n'));
      const app = await ctx.launch({ claude: 'fake', codex: 'off', recording });
      const { page } = app;
      await page.click((await page.named('button', 'area.projects')).exact());
      await page.click(css('.prow .item').hasText('Control proof'));
      await page.click(css('.proj-chats .item').hasText('Active control proof'));
      try {
        // Auto would send the request to a router process first, which would replay this recording instead of the chat.
        await selectModel(page, 'Claude Haiku');
        await ask(page, TWO_WRITES);
        await page.waitVisible(css('article .ask').hasText('a.txt'));
      } catch (error) {
        throw new Error(`before running-row controls: initial fake permission did not arrive: ${(error as Error).message}`);
      }
      const row = css('#running .ri:not(.done)').hasText('Active control proof');
      await page.waitVisible(row);
      const chat = await page.named('button', 'area.chat');
      await page.click(chat);
      await page.waitGone(css('article .ask'));
      await page.click(row.css('button.name'));
      await page.waitVisible(css('article .ask').hasText('a.txt'));
      await page.waitVisible(css('.crumb').hasText('Active control proof'));
      // Open Details from another area too: a stale details view would otherwise look like success.
      await page.click(chat);
      await page.waitGone(css('article .ask'));
      await page.pressOn(row.role('button', await page.textOf('details.title')).exact(), 'Enter');
      await page.waitVisible(css('article .ask').hasText('a.txt'));
      await page.waitVisible(css('#running .details-view'));
      await page.waitVisible(css('.crumb').hasText('Active control proof'));
      await page.click(await page.named('button', 'agent.back'));
      await page.waitGone(css('#running .details-view'));
      await page.waitVisible(row);
      await ctx.shot(app, 'control-running-row-returned');
      await ctx.close(app);
    },
  },
  {
    name: 'control walk: finished cards dismiss persistently and open their own conversation',
    async run(ctx) {
      startSettings(ctx, 'en');
      const now = Date.now();
      for (const [id, title] of [[DISMISS, 'Dismiss control proof'], [OPEN, 'Open control proof']] as const) {
        seedConversation(ctx, id, title, undefined, now);
        const file = path.join(ctx.sandbox.data, 'conversations', `${id}.json`);
        const stored = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
        stored.ended = { at: now, kind: 'done', workMs: 1250, line: 'Synthetic completed work' };
        writeFileSync(file, JSON.stringify(stored));
      }
      const app = await ctx.launch(noCli());
      const { page } = app;
      const openColumn = async () => {
        if (!(await isVisible(page, css('#running')))) await page.click(css('.run-btn'));
      };
      await openColumn();
      const dismissed = css('#running .ri.done').hasText('Dismiss control proof');
      const opened = css('#running .ri.done').hasText('Open control proof');
      await page.waitVisible(dismissed);
      await page.waitVisible(opened);
      await page.click(dismissed.css('button.dismiss'));
      await page.waitGone(dismissed);
      await page.waitVisible(opened);
      equal(await page.count(css('article')), 0, 'dismiss does not open any conversation');
      const file = path.join(ctx.sandbox.data, 'conversations', `${DISMISS}.json`);
      await eventually("the dismissed fixture's completed card to clear on disk", 5000, () => {
        try {
          return (JSON.parse(readFileSync(file, 'utf8')) as { ended?: unknown }).ended == null;
        } catch {
          return false;
        }
      });
      await page.reload();
      await page.waitVisible(css('.run-btn'));
      await openColumn();
      await page.waitVisible(opened);
      equal(await page.count(dismissed), 0, 'dismissed card stays gone after reloading real engine state');
      await page.pressOn(opened.css('button.name'), 'Enter');
      await page.waitVisible(css('article').hasText('Open control proof: the answer'));
      await page.click(await page.named('button', 'side.new'));
      await openColumn();
      await page.waitVisible(css('#running .rc-empty'));
      ensure(ctx.records().length === 0, 'finished-card navigation started a CLI');
      await ctx.shot(app, 'control-finished-cards-cleared');
      await ctx.close(app);
    },
  },
  {
    name: 'control walk: the native window maximizes, restores and closes through its caption buttons',
    async run(ctx) {
      startSettings(ctx, 'en');
      const app = await openSpawned(ctx, noCli());
      try {
        const { page } = app;
        equal(await page.eval(MAXIMIZED), false, 'native initial maximize state');
        const maximize = (await page.named('button', 'window.maximize')).exact();
        await page.click(maximize);
        await page.waitFor('the operating system to maximize the window', MAXIMIZED);
        const restore = (await page.named('button', 'window.restore')).exact();
        await page.waitVisible(restore);
        await page.pressOn(restore, 'Enter');
        await page.waitFor('the operating system to restore the window', `${MAXIMIZED}.then(value=>value===false)`);
        await page.waitVisible(maximize);
        ensure(!gone(app.child), 'the app exited before Close was pressed');
        // The click closes the window under its own feet, so the page may be gone before it answers.
        const close = (await page.named('button', 'window.close')).exact();
        await page.click(close).catch((error: Error) => {
          if (!/closed the DevTools connection|Target closed|context was destroyed/i.test(error.message)) throw error;
        });
        // Production frees the screen and keeps the tray; hidden test runs intentionally exit instead.
        await eventually('Close to end the hidden test application', 10_000, () => gone(app.child));
        equal(app.child.exitCode, 0, 'Close exits successfully instead of crashing');
        ctx.notes.push('Caption Close ended the real hidden test process; production tray retention was not exercised.');
      } finally {
        await stop(app);
      }
    },
  },
];
