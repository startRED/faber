// Ported from testkit/src/screen/approve_plan.rs: a plan waits for approval, and only then does the work start.
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { type Ctx, fixtures } from '../driver/app.ts';
import { css } from '../driver/page.ts';
import { ask, ensure, equal, type Scenario, selectModel } from '../driver/helpers.ts';

async function approve(ctx: Ctx, codex: boolean, stop: boolean): Promise<void> {
  ctx.writeSettings({ language: 'en', setup: 'done', tutorialDone: true, permissions: 'plan', appearance: { base: codex ? 'manha' : 'sala', motion: 'none' } });
  const vendor = codex ? 'codex' : 'claude';
  const recorded = path.join(ctx.sandbox.dir, 'approve-plan.jsonl');
  let plan = readFileSync(path.join(fixtures, vendor, 'approve-plan.jsonl'), 'utf8');
  if (stop) {
    const at = plan.indexOf('{"dir":"out","msg":{"type":"result"');
    ensure(at >= 0, 'the plan recording has no result');
    plan = `${plan.slice(0, at)}{"dir":"out","msg":{"faber_hold":true}}\n${plan.slice(at)}`;
  }
  writeFileSync(recorded, plan);
  let recording = recorded;
  if (codex) {
    // Model enumeration uses a separate app-server. The setup dispatcher keeps it out of the turn recording.
    recording = path.join(ctx.sandbox.dir, 'approve-plan.setup.json');
    writeFileSync(recording, JSON.stringify({ vendor: 'codex', version: '0.162.1', chat: 'approve-plan.jsonl', models: path.join(fixtures, 'codex/models.jsonl') }));
    writeFileSync(path.join(ctx.sandbox.state, 'codex.signed-in'), 'true');
  }
  const app = await ctx.launch({ claude: codex ? 'off' : 'fake', codex: codex ? 'fake' : 'off', recording });
  const { page } = app;
  if (codex) {
    await page.cdp.call('Emulation.setDeviceMetricsOverride', { width: 720, height: 800, deviceScaleFactor: 1, mobile: false });
    await page.waitFor('a narrow conversation', 'innerWidth === 720 && innerHeight === 800');
  }
  await selectModel(page, codex ? 'GPT-6.1 Sol' : 'Claude Haiku');
  await ask(page, 'Plan this change.');
  const card = css('article [data-testid=plan-approval]');
  await page.waitVisible(card);
  await page.waitVisible(css('article .plan-approval .note').hasText(await page.textOf('ask.plan.shared')));
  if (codex) {
    equal(await page.eval("[...document.querySelectorAll('article .md li')].filter(el => el.textContent.includes('Inspect the parser.')).length"), 1, 'the streamed Codex plan is drawn only once');
  } else {
    await page.waitVisible(css('article .plan-approval .md li').hasText('Inspect the parser.'));
    await page.waitVisible(css('article .plan-approval .md li').hasText('Add the check.'));
  }
  const mode = await page.labelled('access.title');
  // The composer names this conversation's own level (board F08), and the plan card uses the same names.
  const planning = await page.textOf('access.level.plan');
  const asking = await page.textOf('access.level.ask');
  const composerIs = (name: string) => `document.querySelector('.composer .mode').textContent.trim() === ${JSON.stringify(name)}`;
  equal(await page.eval("document.querySelector('.composer .mode').textContent.trim()"), planning, 'still planning');
  equal(await page.eval("document.querySelector('article').textContent.includes('Started the approved work.')"), false, 'work started before approval');
  equal(await page.eval("document.querySelector('article .plan-approval .mode').textContent.trim()"), asking, 'a conversation with unknown prior mode defaults to Ask');
  if (!stop) await ctx.shot(app, codex ? 'conversation-needs-you-light-720x800' : 'critique-conversation-needs-you');
  // The replacement process reads this recording; the Plan process has already loaded its own turn.
  copyFileSync(path.join(fixtures, vendor, 'approve-plan-run.jsonl'), recorded);
  await page.click(card.role('button', await page.textOf('ask.plan.approve')).exact());
  await page.waitFor('the composer mode to change', composerIs(asking));
  const approved = css('.faber-act').hasText(await page.textOf('act.wake.approvedPlan'));
  if (stop) {
    await page.waitGone(card);
    const cancel = css('.composer button.stop');
    await page.waitVisible(cancel);
    // The run button says it, or, with the column docked beside the stage, the Running tab counts it (board 5-15).
    await page.waitFor('one run counted', "document.querySelector('.run-btn')?.textContent.includes('1 running') || document.querySelector('#dock-tab-running .pane-count')?.textContent.trim() === '1'");
    await page.click(cancel);
    writeFileSync(path.join(ctx.sandbox.state, 'release'), '');
    await page.waitVisible(css('article .cost').hasText('0.03'));
    await page.waitGone(cancel);
    const idle = await page.textOf('run.none');
    await page.waitFor('no run counted', `document.querySelector('.run-btn')?.textContent.includes(${JSON.stringify(idle)}) || (!!document.querySelector('#dock-tab-running') && !document.querySelector('#dock-tab-running .pane-count'))`);
    // A person's prompt is a .mine div; only an agent's reply is an article.
    equal(await page.count(css('.mine:not(.queued)')), 1, "only the person's original prompt remains");
    equal(await page.count(css('article.ai')), 1, 'Stop does not send work after the held plan result arrives');
    equal(await page.count(css('.mine.queued')), 0, 'the approved work was removed from the queue');
    equal(await page.count(css('article.ai').hasText('Started the approved work.')), 0, 'no approved work reached a replacement process');
    equal(await page.count(approved), 0, 'the approved work was cancelled before dispatch');
    return;
  }
  await page.waitVisible(css('article').hasText('Started the approved work.'));
  await page.waitGone(card);
  await page.waitVisible(approved);
  equal(await page.eval("[...document.querySelectorAll('article')].some(el => el.textContent.includes('Go ahead with the plan.'))"), false, "Faber's approved-plan instruction was drawn as a person's message");
  // The composer still offers the same value after a reload of the saved conversation.
  await page.reload();
  await page.waitVisible(mode);
  await page.waitFor('the saved mode', composerIs(asking));
}

export const scenarios: Scenario[] = [
  { name: 'approve-plan: Claude approval changes the composer mode and starts the work', run: (ctx) => approve(ctx, false, false) },
  { name: 'approve-plan: Codex approval changes the composer mode and starts the work', run: (ctx) => approve(ctx, true, false) },
  { name: 'approve-plan: Claude keeps Stop visible while the plan closes and cancels the queued work', run: (ctx) => approve(ctx, false, true) },
];
