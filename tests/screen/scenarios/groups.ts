// Ported from testkit/src/screen/chat_groups.rs: a folder of chats with its own words and files.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Ctx } from '../driver/app.ts';
import { css, type Page } from '../driver/page.ts';
import { ask, claudeChat, ensure, equal, eventually, invoke, noCli, pause, QUESTION, type Scenario, setSize, startSettings } from '../driver/helpers.ts';

const NAME = 'Sky notes';
const INSTRUCTIONS = 'Explain the sky in short, plain sentences.';
const BUDGET_MB = 500;

type Group = { id: string; instructions?: string; conversationIds?: string[]; files?: Array<{ id: string; size?: number }> };
const saved = (ctx: Ctx) => JSON.parse(readFileSync(path.join(ctx.sandbox.data, 'chat-groups.json'), 'utf8')) as Group[];
const written = "document.querySelector('[data-testid=group-instructions]').value";

async function create(page: Page): Promise<void> {
  await page.click(css('.chat-groups [data-action=new-group]'));
  const name = css('.chat-groups input.rename');
  await page.fill(name, NAME);
  await page.pressOn(name, 'Enter');
  await page.waitVisible(css('.chat-group-page'));
  await page.fill(css('[data-testid=group-instructions]'), INSTRUCTIONS);
  await page.waitEnabled(css('[data-action=new-group-chat]'));
}

export const scenarios: Scenario[] = [
  {
    name: 'chat groups: make a folder, write its instructions and start a chat inside it',
    async run(ctx) {
      startSettings(ctx, 'en');
      const app = await ctx.launch(claudeChat());
      const { page } = app;
      await create(page);
      await eventually("the group's instructions to be saved", 5000, () => existsSync(path.join(ctx.sandbox.data, 'chat-groups.json')) && saved(ctx)[0]?.instructions === INSTRUCTIONS);
      await page.click(css('[data-action=new-group-chat]'));
      await page.waitGone(css('.chat-group-page'));
      await eventually('the synthetic chat subscription', 15_000, async () => {
        const state = await invoke<{ usage?: Array<{ vendor: string; billingUnknown?: boolean; billedPerUse?: boolean }> }>(page, 'state');
        return state.usage?.some((u) => u.vendor === 'claude' && !u.billingUnknown && !u.billedPerUse) === true;
      });
      await ask(page, QUESTION);
      await page.waitVisible(css('.chat-groups .crow .item').hasText(QUESTION));
      await page.waitVisible((await page.named('article', 'answer.label')).css('.actions'));
      await page.waitFor("the group's answer", "document.querySelector('article.ai .md')?.innerText.includes('Rayleigh')");
      equal(saved(ctx)[0]?.conversationIds?.length, 1, 'the chat belongs to its folder');
      await page.click(css('.chat-groups .prow .item').hasText(NAME));
      await page.waitVisible(css('.chat-group-page'));
      equal(await page.eval(written), INSTRUCTIONS, "the group's own words after starting a chat");
      await ctx.shot(app, 'chat-group-instructions');
    },
  },
  {
    name: "chat groups: narrow page shares the modal running panel's grid area and becomes inert",
    async run(ctx) {
      startSettings(ctx, 'en');
      const app = await ctx.launch(noCli());
      const { page } = app;
      await create(page);
      await page.eval(`(() => {
        const data = new DataTransfer();
        data.items.add(new File(['Group notes'], 'notes.txt', {type: 'text/plain'}));
        document.querySelector('.chat-group-page').dispatchEvent(new DragEvent('drop', {dataTransfer: data, bubbles: true, cancelable: true}));
        return true;
      })()`);
      await page.waitCount(css('.group-files li'), 1);
      await page.waitEnabled(css('[data-action=new-group-chat]'));
      await setSize(page, 720, 600);
      await page.click(css('.run-btn'));
      await page.waitVisible(css('.work > .runcol[aria-modal=true]'));
      const layout = await page.eval<{ width: number; row: string; column: string; sameTop: boolean; fillsWork: boolean }>(`(() => {
        const page = document.querySelector('.chat-group-page');
        const panel = document.querySelector('.work > .runcol');
        const work = document.querySelector('.work').getBoundingClientRect();
        const box = page.getBoundingClientRect(), overlay = panel.getBoundingClientRect();
        const grid = getComputedStyle(page);
        return {width: innerWidth, row: grid.gridRowStart, column: grid.gridColumnStart,
          sameTop: Math.abs(box.top - overlay.top) < 1, fillsWork: overlay.height >= work.height - 1};
      })()`);
      equal(layout.width, 720, 'the real viewport is 720 px wide');
      equal(layout.row, '1', "the group page stays in the stage's first grid row");
      equal(layout.column, '1', "the group page stays in the stage's first grid column");
      ensure(layout.sameTop && layout.fillsWork, `the overlay and page must share the full work area: ${JSON.stringify(layout)}`);
      const blocked = await page.eval(`(() => {
        const page = document.querySelector('.chat-group-page');
        const panel = document.querySelector('.work > .runcol');
        const controls = [page.querySelector('textarea'), page.querySelector('.group-files button'), page.querySelector('[data-action=new-group-chat]')];
        return page.inert && controls.every(el => {
          el.focus();
          return el.closest('[inert]') === page && document.activeElement !== el;
        }) && panel.contains(document.activeElement);
      })()`);
      equal(blocked, true, 'instructions, file removal and New chat here must be inert behind the modal panel');
      await ctx.shot(app, 'chat-group-narrow-modal');
      await page.press('Escape');
      await page.waitGone(css('.work > .runcol'));
      const restored = await page.eval(`(() => {
        const page = document.querySelector('.chat-group-page');
        const field = page.querySelector('textarea');
        field.focus();
        return !page.inert && document.activeElement === field;
      })()`);
      equal(restored, true, "closing the panel must restore the group page's controls");
    },
  },
  {
    name: 'chat groups: ten knowledge files survive reopening within the memory budget',
    async run(ctx) {
      startSettings(ctx, 'en');
      const app = await ctx.launch(noCli());
      const { page } = app;
      await create(page);
      const baseline = await ctx.memoryMb(app);
      // Native file selection uses ten real sandbox files, exactly the group's 5 MB total limit.
      const contents = 'k'.repeat(500_000);
      const sources = Array.from({ length: 10 }, (_, n) => path.join(ctx.sandbox.dir, `knowledge-${String(n).padStart(2, '0')}.txt`));
      for (const file of sources) writeFileSync(file, contents);
      const dom = (await page.cdp.call('DOM.getDocument')) as { root: { nodeId: number } };
      const input = (await page.cdp.call('DOM.querySelector', { nodeId: dom.root.nodeId, selector: '.chat-group-page input[type=file]' })) as { nodeId: number };
      await page.cdp.call('DOM.setFileInputFiles', { nodeId: input.nodeId, files: sources });
      await page.waitCount(css('.group-files li'), 10);
      await page.waitEnabled(css('[data-action=new-group-chat]'));
      const added = await ctx.memoryMb(app);
      const group = saved(ctx)[0];
      ensure(group?.files, 'the group has no file list');
      equal(group.files.length, 10, 'all ten files are saved');
      equal(group.files.reduce((sum, f) => sum + (f.size ?? 0), 0), 5_000_000, "the saved files' total bytes");
      for (const file of sources) rmSync(file);
      for (const file of group.files) {
        ensure(readFileSync(path.join(ctx.sandbox.data, 'chat-groups', group.id, file.id), 'utf8') === contents, 'a knowledge copy changed after its source was removed');
      }
      await page.reload();
      await page.click(css('.chat-groups .prow .item').hasText(NAME));
      await page.waitCount(css('.group-files li'), 10);
      equal(await page.eval(written), INSTRUCTIONS, 'instructions survive reloading with the files');
      await pause(2);
      const reopened = await ctx.memoryMb(app);
      const notes = `group 10 files / 5 MB: before ${baseline.toFixed(1)} MB, after add ${added.toFixed(1)} MB, reopened ${reopened.toFixed(1)} MB`;
      ctx.notes.push(notes);
      ensure(Math.max(added, reopened) <= BUDGET_MB, `${notes}; over the ${BUDGET_MB} MB budget`);
    },
  },
];
