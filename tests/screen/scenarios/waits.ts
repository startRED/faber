// Ported from testkit/src/screen/wait_restart.rs: a saved wait expires with the app closed and resumes only after the account
// is confirmed.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { type Ctx, fixtures } from '../driver/app.ts';
import { css, type Page } from '../driver/page.ts';
import { ensure, equal, eventually, invoke, type Scenario, seedConversation, seedProject, setSize, startSettings } from '../driver/helpers.ts';

const ID = '5f1d0000-0000-4000-8000-000000000430';
const SESSION = '5f1c0000-0000-4000-8000-000000000430';
const NOTE = 'Synthetic project work to check';
const REPLY = 'The saved project work was checked once.';

type Saved = Record<string, unknown> & {
  waitingOn?: { ids?: string[]; problem?: string } | null;
  messages: Array<{ id: string; text: string; wake?: { why?: string } }>;
  queued?: Array<{ id: string }>;
};

const file = (ctx: Ctx, id: string) => path.join(ctx.sandbox.data, 'conversations', `${id}.json`);
const read = (ctx: Ctx, id: string): Saved => JSON.parse(readFileSync(file(ctx, id), 'utf8')) as Saved;
const change = (ctx: Ctx, id: string, fields: object) => writeFileSync(file(ctx, id), JSON.stringify({ ...read(ctx, id), ...fields }));
const waitState = async (page: Page, id: string): Promise<unknown> =>
  (await invoke<{ conversations: Array<{ id: string; waitingOn?: unknown }> }>(page, 'state')).conversations.find((c) => c.id === id)?.waitingOn ?? null;

async function openWaitProject(page: Page, name: string): Promise<void> {
  await setSize(page, 1280, 800);
  await page.click((await page.named('button', 'area.projects')).exact());
  const project = css('.prow .item').hasText(name);
  await page.waitVisible(project);
  if ((await page.attr(project, 'aria-expanded')) !== 'true') await page.click(project);
}

export const scenarios: Scenario[] = [
  {
    name: 'projects waits: a closed deadline is restored and account confirmation resumes exactly once',
    async run(ctx) {
      startSettings(ctx, 'en');
      seedProject(ctx, 'Wait recovery project');
      const recording = 'wait-restart.jsonl';
      const fixture = readFileSync(path.join(fixtures, 'claude', recording), 'utf8');
      writeFileSync(path.join(ctx.sandbox.dir, recording), fixture);
      const setup = path.join(ctx.sandbox.dir, 'wait-restart.setup.json');
      writeFileSync(setup, JSON.stringify({ vendor: 'claude', version: '2.1.0', chat: recording }));
      const since = Date.now();
      // A loaded CI runner can take over 20 s to open the first window; the deadline must still be ahead when it reads the wait.
      const until = since + 45_000;
      seedConversation(ctx, ID, 'Wait recovery thread', 'demo', since - 10);
      const wait = { note: NOTE, since, until };
      const original = read(ctx, ID).messages;
      change(ctx, ID, { waitingOn: wait, sessions: { claude: SESSION }, choice: { vendor: 'claude', model: 'claude-haiku-5-5', effort: 'low' } });

      const first = await ctx.launch();
      assert.deepEqual(await waitState(first.page, ID), wait, 'the original deadline loaded from disk');
      await ctx.close(first);
      ensure(Date.now() < until, 'the first native process must exit before the saved deadline');
      await eventually('the deadline to pass while no app process exists', 45_000, () => Date.now() > until);
      assert.deepEqual(read(ctx, ID).waitingOn, wait, 'the closed app made no change to the wait');

      const launch = { claude: 'fake' as const, recording: setup };
      const second = await ctx.launch(launch);
      ensure(second.pid !== first.pid, 'the restored wait must run in a new native process');
      const { page } = second;
      const refusal = await page.textOf('error.noSubscription');
      await openWaitProject(page, 'Wait recovery project');
      await page.click(css('.proj-chats .item').hasText('Wait recovery thread'));
      await page.waitVisible(css('[role=status].conversation-wait').hasText(refusal));
      const manage = css('button.wait-message').hasText(await page.textOf('set.openSetup'));
      const heading = await page.named('heading', 'setup.title');
      await page.click(manage);
      await page.waitVisible(heading);
      await page.click(css('.fr-stage').role('button', await page.textOf('setup.close')).exact());
      await page.waitVisible(css('button.wait-message:focus'));
      const blocked = { note: NOTE, since, until, problem: 'error.noSubscription' };
      assert.deepEqual(await waitState(page, ID), blocked, 'the overdue deadline was retained in the visible refusal');
      assert.deepEqual(read(ctx, ID).waitingOn, blocked, 'the refusal was durably saved before sign-in');
      assert.deepEqual(read(ctx, ID).messages, original, 'the app kept the original messages and made no turn while refused');
      const turns = () => ctx.records().filter((r) => r.args.includes('-p') && !r.args.includes('--no-session-persistence')).length;
      equal(turns(), 0, 'no persistent model invocation while disconnected');
      const mb = await ctx.screenMemoryMb(second);
      ensure(mb < 400, `the native wait screen used ${mb.toFixed(1)} MB`);

      writeFileSync(path.join(ctx.sandbox.state, 'claude.signed-in'), 'true');
      const account = async (on: Page) => (await invoke<{ account: string }>(on, 'setup_check', { vendor: 'claude' })).account;
      equal(await account(page), 'signedIn', 'the fake CLI confirmed the separate test account');
      await eventually('the fake model process to receive the resumed turn', 8000, () => turns() === 1);
      const expected = JSON.parse(fixture.split('\n')[0] as string) as { msg: { message: { content: string } } };
      const content = expected.msg.message.content;
      const marker = '\nNow the user says:\n';
      ensure(content.includes(marker), 'the replay must include the original history');
      equal(read(ctx, ID).messages[2]?.text, content.slice(content.lastIndexOf(marker) + marker.length), 'the saved wake matches the replay');
      await page.waitVisible(css('article.ai').hasText(REPLY).css('.actions'));
      await eventually('the completed wake to be saved', 10_000, () => read(ctx, ID).waitingOn == null);
      const complete = read(ctx, ID);
      const after = complete.messages;
      equal(after.length, 4, 'one wake and one answer were appended');
      assert.deepEqual(after.slice(0, 2), original, 'the original messages survived both launches');
      equal(after[2]?.id, `wait-${since}-${until}`, 'the wake has the original wait receipt');
      equal(after[2]?.wake?.why, 'wake.wait', 'the follow-up retains the source of the wake');
      equal(turns(), 1, 'the connected account dispatched one model turn');
      await ctx.close(second);
      await ctx.gone();

      const third = await ctx.launch(launch);
      ensure(third.pid !== second.pid, 'the receipt must be read in a new native process');
      await third.page.waitVisible(css('article.ai').hasText(REPLY).css('.actions'));
      equal(await account(third.page), 'signedIn', 'the same account confirmation still succeeds after reopening');
      equal(await waitState(third.page, ID), null, 'an accounted wait never reappears');
      await ctx.close(third);
      await ctx.gone();
      assert.deepEqual(read(ctx, ID).messages, complete.messages, 'reopening did not append a turn');
      equal(turns(), 1, 'repeated confirmation did not dispatch a second model turn');
      ctx.notes.push(`saved deadline expired between processes, one synthetic turn across three launches, disconnected tree ${mb.toFixed(1)} MB`);
    },
  },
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
  {
    name: 'projects waits: a vanished member and a recovered report have visible next steps',
    async run(ctx) {
      startSettings(ctx, 'pt-BR');
      const project = 'Projeto com equipe';
      seedProject(ctx, project);
      const leader = '5f1d0000-0000-4000-8000-000000000422';
      const member = '5f1d0000-0000-4000-8000-000000000423';
      const missing = '5f1d0000-0000-4000-8000-000000000424';
      const finished = '5f1d0000-0000-4000-8000-000000000425';
      const since = Date.now() - 60_000;
      for (const [id, title, child, until] of [
        [leader, 'Equipe que terminou', finished, Date.now() + 300_000],
        [ID, 'Equipe que sumiu', missing, since + 1000],
        [member, 'Equipe que ainda espera', '', Date.now() + 300_000],
      ] as const) {
        seedConversation(ctx, id, title, 'demo', since);
        change(ctx, id, { waitingOn: { since, until, ...(child ? { ids: [child] } : {}) } });
      }
      seedConversation(ctx, finished, 'Conferência terminada', 'demo', since);
      change(ctx, finished, { startedBy: leader });

      const app = await ctx.launch();
      const { page } = app;
      await openWaitProject(page, project);
      const open = (title: string) => page.click(css('.proj-chats .item').hasText(title));
      const healthy = css('[role=status].conversation-wait:not(.wait-attention)');
      const warning = css('[role=status].conversation-wait.wait-attention');
      const style = async (loc: typeof healthy) => (await page.on<{ color: string }>(loc, 'attached', 'return { color: getComputedStyle(el).color };')).color;
      await open('Equipe que ainda espera');
      await page.waitVisible(healthy);
      const calm = await style(healthy);
      await open('Equipe que sumiu');
      const refusal = await page.textOf('wait.blocked', undefined, { why: await page.textOf('error.noSubscription') });
      await page.waitVisible(warning.hasText(refusal));
      equal((await page.on<{ text: string }>(warning, 'attached', 'return { text: el.textContent.trim() };')).text, refusal, 'the blocked return must not claim to be waiting for a vanished conversation');
      ensure((await style(warning)) !== calm, 'a blocked wait must be styled distinctly from a healthy wait');
      const accounts = css('button.wait-message');
      const setup = await page.named('heading', 'setup.title');
      const sizes = [[1280, 800], [720, 800], [390, 844]] as const;
      for (const [width, height] of sizes) {
        await setSize(page, width, height);
        await page.waitVisible(accounts);
        await ctx.shot(app, `wait-vanished-${width}`);
      }
      await page.pressOn(accounts, 'Enter');
      await page.waitVisible(setup);
      const close = css('.fr-stage').role('button', await page.textOf('setup.close')).exact();
      await page.click(close);
      await page.waitVisible(css('button.wait-message:focus'));

      await setSize(page, 1280, 800);
      await open('Equipe que terminou');
      const queued = css('p.woke.wait-attention').hasText(await page.textOf('wake.childQueued'));
      const reconnect = queued.role('button', await page.textOf('empty.noAiButton')).exact();
      const remove = await page.named('button', 'queue.removeLabel');
      const send = await page.named('button', 'queue.sendNowLabel');
      await page.waitGone(css('[role=status].conversation-wait'));
      for (const [width, height] of sizes) {
        await setSize(page, width, height);
        await page.waitVisible(reconnect);
        await page.waitVisible(remove);
        await page.waitGone(send);
        await ctx.shot(app, `wait-finished-member-${width}`);
        if (width === 1280) await page.pressOn(reconnect, 'Enter');
        else await page.click(reconnect);
        await page.waitVisible(setup);
        await ctx.shot(app, `wait-finished-accounts-${width}`);
        await page.click(close);
        await page.waitVisible(css('p.woke.wait-attention [data-restore]:focus'));
      }
      const blocked = read(ctx, ID);
      assert.deepEqual(blocked.waitingOn?.ids, [missing], 'the lost child reference survives the admission refusal');
      equal(blocked.waitingOn?.problem, 'error.noSubscription', 'the lost child leaves a durable account blocker');
      const done = read(ctx, leader);
      equal(done.waitingOn ?? null, null, 'the finished child cleared the stale wait');
      equal(done.queued?.length, 1, 'the recovered child report is held once');
      equal(done.queued?.[0]?.id, `report-${finished}-${finished}-a`, 'the same saved reply will resume the leader');
      for (const c of [blocked, done]) equal(c.messages.length, 2, 'the disconnected app starts no extra turn');
      await ctx.close(app);
      await ctx.gone();
    },
  },
];
