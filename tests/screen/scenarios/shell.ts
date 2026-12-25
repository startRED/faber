// Ported from testkit/src/screen/shell.rs: conversations, projects and the first screen.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { type Ctx, fixtures } from '../driver/app.ts';
import { css } from '../driver/page.ts';
import { ask, claudeChat, ensure, equal, noCli, pause, QUESTION, type Scenario, seedConversation, seedProject, setSize, startSettings, TWO_WRITES, selectModel } from '../driver/helpers.ts';
import type { Page } from '../driver/page.ts';

/** Chat asks before it writes: the recording with the two writes, and the setting that shows their cards. */
function twoWrites(ctx: Ctx) {
  ctx.writeSettings({ language: 'en', setup: 'done', appearance: { base: 'sala' }, tutorialDone: true, permissions: 'ask' });
  return { claude: 'fake' as const, recording: path.join(fixtures, 'claude/tools.jsonl') };
}

/** Sends the request and returns once the first question has been asked. */
async function askTwoWrites(page: Page): Promise<void> {
  // Auto would send the request to a router process first, which would replay this recording instead of the chat.
  await selectModel(page, 'Claude Haiku');
  await ask(page, TWO_WRITES);
  await page.waitVisible(css('article .ask').hasText('a.txt'));
}

/** The recorded chat with its quota windows moved into the future. */
function chatWithFutureResets(ctx: Ctx) {
  const now = Math.floor(Date.now() / 1000);
  const text = readFileSync(path.join(fixtures, 'claude/chat.jsonl'), 'utf8').replaceAll('1791627000', String(now + 3 * 3600)).replaceAll('1791878400', String(now + 3 * 86400));
  const copy = path.join(ctx.sandbox.data, 'chat-future.jsonl');
  writeFileSync(copy, text);
  return { claude: 'fake' as const, recording: copy };
}

export const scenarios: Scenario[] = [
  {
    name: 'a click on a running conversation opens it',
    async run(ctx) {
      const { page } = await ctx.launch(twoWrites(ctx));
      await askTwoWrites(page);
      await page.waitVisible(css('.runcol .ask').hasText('a.txt'));
      // Leave the conversation for a new one; it keeps running, and the column still lists it.
      await page.click(await page.named('button', 'side.new'));
      await page.waitVisible(await page.named('heading', 'empty.chatTitle'));
      await page.click(css('.runcol .ri .name'));
      // The conversation is back, with its question, and the crumb names it.
      await page.waitVisible(css('article .ask').hasText('a.txt'));
      await page.waitFor('the crumb to name the conversation', "document.querySelector('.crumb b')?.textContent.length > 0 && !document.querySelector('.crumb b').textContent.includes('New')");
      await page.click(css('article .ask').hasText('a.txt').role('button', await page.textOf('ask.allow')).exact());
      await page.waitVisible(css('article .ask').hasText('b.txt'));
    },
  },
  {
    name: 'a project conversation opens as a chat with its composer, and opening it starts no CLI (R160)',
    async run(ctx) {
      ctx.writeSettings({ language: 'en', setup: 'done', appearance: { base: 'sala' }, tutorialDone: true, permissions: 'ask' });
      seedProject(ctx, 'Demo');
      mkdirSync(path.join(ctx.sandbox.data, 'conversations'), { recursive: true });
      writeFileSync(path.join(ctx.sandbox.data, 'conversations', 'legacy.json'), JSON.stringify({
        id: 'legacy', title: 'Legacy history', area: 'project', projectId: 'demo', sessions: {}, createdAt: 1, updatedAt: 1,
        messages: [{ id: 'answer', role: 'assistant', text: 'An old project answer', at: 1, status: 'done' }],
      }));
      const { page } = await ctx.launch(claudeChat());
      await page.click((await page.named('button', 'area.projects')).exact());
      await page.click(css('.prow .item').hasText('Demo'));
      await page.waitVisible(css('.welcome-grid .hello').hasText('Demo'));
      await page.click(css('.proj-chats .item').hasText('Legacy history'));
      await page.waitVisible(css('article').hasText('An old project answer'));
      await page.waitVisible(css('.work .composer'));
      equal(ctx.records().length, 0, 'opening a project conversation started a CLI');
    },
  },
  {
    name: 'the new conversation greets, suggests without sending, and offers the last conversations',
    async run(ctx) {
      startSettings(ctx, 'en');
      const app = await ctx.launch(claudeChat());
      const { page } = app;
      const title = await page.named('heading', 'empty.chatTitle');
      await page.waitVisible(title);
      equal(await page.innerText(title), await page.textOf('empty.chatTitle'), 'the greeting says no name');
      // The heading is at most 9vw in its font size, at the widths the spec names.
      for (const [width, height] of [[1100, 700], [1440, 900], [720, 480]] as const) {
        await setSize(page, width, height);
        const found = await page.eval<{ size: number; past: boolean; page: boolean }>("(() => { const h = document.querySelector('.hello'); return { size: parseFloat(getComputedStyle(h).fontSize), past: h.getBoundingClientRect().right > innerWidth + 0.5, page: document.documentElement.scrollWidth <= innerWidth }; })()");
        ensure(found.size <= width * 0.09 + 0.5, `${width}: the heading is ${found.size} px`);
        ensure(!found.past && found.page, `${width}: the greeting sticks out: ${JSON.stringify(found)}`);
      }
      await page.cdp.call('Emulation.clearDeviceMetricsOverride');
      // The first home has no suggestions and no list until there is a project conversation to pick up (board 1-03).
      equal(await page.count(css('.try')), 0, 'suggestions on the first home');
      equal(await page.count(css('.resume .rrow')), 0, 'a list on the first home');
      // A draft typed in the composer stays there and sends nothing.
      await page.fill(css('.composer textarea'), 'A draft');
      await pause(0.4);
      equal(await page.count(await page.named('article', 'answer.label')), 0, 'the draft was sent');
      await ctx.shot(app, 'greeting');
      // Recent project work has its own entry, and a Chat conversation remains in Chat history.
      await ask(page, QUESTION);
      const actions = (await page.named('article', 'answer.label')).css('.actions');
      await page.waitVisible(actions);
      await page.click(await page.named('button', 'side.new'));
      await page.waitVisible(await page.named('heading', 'empty.chatTitle'));
      const row = css('.side .crow .item').hasText(QUESTION);
      await page.waitVisible(row);
      await ctx.shot(app, 'greeting-pick-up');
      await page.click(row);
      await page.waitVisible(actions);
    },
  },
  {
    name: 'with no AI connected the new conversation gives way to the empty state with a button',
    async run(ctx) {
      startSettings(ctx, 'en');
      const { page } = await ctx.launch(noCli());
      await page.waitVisible(await page.named('heading', 'empty.noAiTitle'));
      equal(await page.count(css('.hello')), 0, 'a greeting with no AI');
      equal(await page.count(css('.try')), 0, 'suggestions with no AI');
      equal(await page.count(css('.empty .peek > svg:not(.scene)')), 1, 'Curioso');
      equal(await page.count(css('.empty .peek > svg.scene')), 1, 'the no-AI drawing');
      equal(await page.count(css(".empty .peek > svg.scene[data-scene='noAi']")), 1, 'the disconnected plug');
      const size = await page.eval("(() => { const r = document.querySelector('.empty .peek > svg:not(.scene)').getBoundingClientRect(); return r.width + 'x' + r.height; })()");
      equal(size, '64x64', "Curioso's size");
      await page.click(await page.named('button', 'empty.noAiButton'));
      await page.waitVisible(await page.named('heading', 'setup.title'));
    },
  },
  {
    name: 'the quota of each vendor shows in the footer, and comes back after the screen reloads',
    async run(ctx) {
      startSettings(ctx, 'en');
      const app = await ctx.launch(chatWithFutureResets(ctx));
      const { page } = app;
      const vendor = css('.usage .vendor').hasText('Claude');
      // Before the CLI has reported there is no bar and no number: the line says when the usage will show.
      const waiting = vendor.css('.unavailable');
      await page.waitVisible(waiting);
      equal(await page.innerText(waiting), await page.textOf('side.usage'), 'before the CLI has reported');
      equal(await page.count(vendor.css('.share')), 0, 'no number before the CLI has reported');
      await ask(page, QUESTION);
      await page.waitVisible((await page.named('article', 'answer.label')).css('.actions'));
      // The tightest window of the vendor: 47 % of the 7-day one, not 7 % of the 5-hour one.
      const shown = "/^(up to )?53%$/.test(document.querySelector('.usage .share')?.textContent ?? '')";
      await page.waitFor('the quota to show', shown);
      await ctx.shot(app, 'quota');
      // A screen that loads again asks the engine and shows the same reading.
      await page.reload();
      await page.waitFor('the quota after a reload', shown);
    },
  },
  {
    name: 'long titles stay inside the sidebar, cut before the delete button',
    async run(ctx) {
      startSettings(ctx, 'en');
      const long = 'A_title_that_never_breaks_because_it_has_no_spaces_in_it_at_all_and_goes_on_and_on';
      seedProject(ctx, 'A_project_name_that_never_breaks_because_it_has_no_spaces_in_it_either');
      seedConversation(ctx, '5f1c0000-0000-4000-8000-0000000000c1', long, undefined, 1_790_000_000_000);
      seedConversation(ctx, '5f1c0000-0000-4000-8000-0000000000d1', long, 'demo', 1_790_000_100_000);
      const { page } = await ctx.launch(claudeChat());
      await pause(0.3);
      // Every row ends inside the sidebar with its title cut; each row takes the focus, so its button shows, before it is measured.
      const measure = `(() => { const sc = document.querySelector('.side-scroll'); const edge = sc.getBoundingClientRect().right; const bad = [];
        for (const row of document.querySelectorAll('.side .crow, .side .prow')) {
          const item = row.querySelector('.item'); item.focus(); const title = item.querySelector(':scope > span'); const button = row.querySelector('.x, .plus');
          const r = row.getBoundingClientRect(), t = title.getBoundingClientRect(), b = button.getBoundingClientRect();
          if (r.right > edge + 0.5) bad.push('row ends at ' + r.right);
          if (getComputedStyle(title).textOverflow !== 'ellipsis' || title.scrollWidth <= title.clientWidth) bad.push('no ellipsis: ' + title.textContent.slice(0, 12));
          if (t.right > b.left + 0.5) bad.push('title runs under the button: ' + t.right + ' > ' + b.left); }
        return { bad, rows: document.querySelectorAll('.side .crow, .side .prow').length, still: sc.scrollWidth <= sc.clientWidth + 1 }; })()`;
      type Rows = { bad: string[]; rows: number; still: boolean };
      // Each area lists only its own: the chat in Chat, then the project with its conversation in Projects.
      const inChat = await page.eval<Rows>(measure);
      ensure(inChat.rows >= 1 && (await page.count(css('.side .prow'))) === 0, `Chat lists only chats: ${JSON.stringify(inChat)}`);
      await page.click((await page.named('button', 'area.projects')).exact());
      await page.click(css('.prow .item'));
      await page.waitVisible(css('.proj-chats .item'));
      await pause(0.3);
      const inProjects = await page.eval<Rows>(measure);
      ensure(inProjects.rows >= 2 && (await page.count(css('.side .list .crow'))) === 0, `Projects lists the project and its conversation: ${JSON.stringify(inProjects)}`);
      for (const found of [inChat, inProjects]) ensure(found.bad.length === 0 && found.still, `the sidebar: ${JSON.stringify(found)}`);
    },
  },
  {
    name: 'the window takes the size a check asks for, and refuses one no person could give it',
    async run(ctx) {
      startSettings(ctx, 'en');
      const { page } = await ctx.launch(noCli());
      const size = (width: number, height: number): Promise<string> => page.eval<string>(`window.__faberInvoke('test_host_size', { width: ${width}, height: ${height} }).then(() => 'taken', () => 'refused')`);
      const inner = (): Promise<string> => page.eval<string>('`${innerWidth} ${innerHeight}`');
      // Windows adds the hidden frame's own few pixels to what is asked, so two sizes are compared with each other.
      equal(await size(1000, 700), 'taken', '1000 by 700');
      await page.waitFor('the page to follow its window', 'Math.abs(innerWidth - 1000) <= 20 && Math.abs(innerHeight - 700) <= 20');
      const [width, height] = (await inner()).split(' ').map(Number) as [number, number];
      equal(await size(900, 640), 'taken', '900 by 640');
      await page.waitFor('the page to follow its smaller window', `innerWidth === ${width - 100} && innerHeight === ${height - 60}`);
      equal(await size(400, 700), 'refused', '400 by 700');
      equal(await inner(), `${width - 100} ${height - 60}`, 'the size after a refusal');
    },
  },
];
