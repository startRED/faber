// Ported from testkit/src/screen/wait_restart.rs: a saved wait expires with the app closed and resumes only after the account
// is confirmed.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { type Ctx, fixtures } from '../driver/app.ts';
import { css, type Page } from '../driver/page.ts';
import { equal, type Scenario, seedConversation, seedProject, setSize, startSettings } from '../driver/helpers.ts';

const ID = '5f1d0000-0000-4000-8000-000000000430';

type Saved = Record<string, unknown> & {
  waitingOn?: { ids?: string[]; problem?: string } | null;
  messages: Array<{ id: string; text: string; wake?: { why?: string } }>;
  queued?: Array<{ id: string }>;
};

const file = (ctx: Ctx, id: string) => path.join(ctx.sandbox.data, 'conversations', `${id}.json`);
const read = (ctx: Ctx, id: string): Saved => JSON.parse(readFileSync(file(ctx, id), 'utf8')) as Saved;
const change = (ctx: Ctx, id: string, fields: object) => writeFileSync(file(ctx, id), JSON.stringify({ ...read(ctx, id), ...fields }));

async function openWaitProject(page: Page, name: string): Promise<void> {
  await setSize(page, 1280, 800);
  await page.click((await page.named('button', 'area.projects')).exact());
  const project = css('.prow .item').hasText(name);
  await page.waitVisible(project);
  if ((await page.attr(project, 'aria-expanded')) !== 'true') await page.click(project);
}

export const scenarios: Scenario[] = [
  {
    name: 'projects waits: an unconfirmed return leads to accounts or the existing draft',
    async run(ctx) {
      startSettings(ctx, 'pt-BR');
      seedProject(ctx, 'Projeto de recuperação');
      const since = Date.now() - 60_000;
      const active = '5f1d0000-0000-4000-8000-000000000421';
      seedConversation(ctx, active, 'Esperando conferência', 'demo', since);
      change(ctx, active, { waitingOn: { since, until: Date.now() + 300_000, note: 'Conferência em andamento' } });
      seedConversation(ctx, ID, 'Retorno interrompido', 'demo', since);
      change(ctx, ID, { waitingOn: { since, until: since + 1000, note: 'Conferência da cópia', problem: 'reason.wait.delivery' } });

      const disconnected = await ctx.launch();
      let { page } = disconnected;
      await openWaitProject(page, 'Projeto de recuperação');
      await page.click(css('.proj-chats .item').hasText('Retorno interrompido'));
      const connect = css('button.wait-message').hasText(await page.textOf('empty.noAiButton'));
      const setup = await page.named('heading', 'setup.title');
      const close = css('.fr-stage').role('button', await page.textOf('setup.close')).exact();
      for (const [width, height] of [[1280, 800], [390, 844]] as const) {
        await setSize(page, width, height);
        await page.waitVisible(connect);
        await ctx.shot(disconnected, `wait-disconnected-${width}`);
        if (width === 1280) await page.pressOn(connect, 'Enter');
        else await page.click(connect);
        await page.waitVisible(setup);
        await page.click(close);
        await page.waitVisible(css('button.wait-message:focus'));
      }
      await ctx.close(disconnected);

      const app = await ctx.launch({ claude: 'fake', recording: path.join(fixtures, 'claude/tools.jsonl') });
      page = app.page;
      await openWaitProject(page, 'Projeto de recuperação');
      await page.click(css('.proj-chats .item').hasText('Esperando conferência'));
      await page.waitVisible(css('[role=status].conversation-wait:not(.wait-attention)'));
      await ctx.shot(app, 'wait-healthy-desktop');
      await page.click(css('.proj-chats .item').hasText('Retorno interrompido'));
      await page.waitVisible(css('[role=status].conversation-wait.wait-attention'));
      const action = await page.named('button', 'wait.write');
      const draft = css('.composer textarea');
      await page.fill(draft, 'Rascunho já escrito');
      for (const [width, height] of [[1280, 800], [390, 844]] as const) {
        await setSize(page, width, height);
        await page.waitVisible(action);
        await ctx.shot(app, `wait-blocked-${width}`);
        await page.pressOn(action, 'Enter');
        equal(await page.eval("document.activeElement?.matches('.composer textarea') && document.activeElement.value"), 'Rascunho já escrito', 'the recovery action focuses the existing draft intact');
      }
      await setSize(page, 1280, 800);
      await page.rightClick(css(`.proj-chats .crow[data-conversation-id='${ID}']`));
      await page.click(await page.named('menuitem', 'menu.archive'));
      await page.waitVisible(css('.archived-bar'));
      await page.waitGone(action);
      equal(await page.count(css('[role=status].conversation-wait.wait-attention')), 0, 'archived wait has no active warning');
      equal(read(ctx, ID).messages.length, 2, 'focusing the draft did not start another turn');
    },
  },
];
