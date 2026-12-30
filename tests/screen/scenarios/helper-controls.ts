// Ported from testkit/src/screen/agent_history.rs: Send reaches the helper's own session, and Continue keeps the draft.
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { type Ctx, fixtures } from '../driver/app.ts';
import { ask, equal, ensure, type Scenario, seedProject, selectModel, setSize } from '../driver/helpers.ts';
import { css } from '../driver/page.ts';

async function helperControls(ctx: Ctx, width: number): Promise<void> {
  ctx.writeSettings({ language: 'en', setup: 'done', tutorialDone: true, permissions: 'dontAsk', appearance: { base: 'sala', motion: 'none' } });
  seedProject(ctx, 'Helper control proof');
  const setup = path.join(ctx.sandbox.dir, 'helper.setup.json');
  writeFileSync(setup, JSON.stringify({ vendor: 'codex', version: '0.162.1', chat: path.join(fixtures, 'codex/helper-told.jsonl'), models: path.join(fixtures, 'codex/models.jsonl') }));
  // This marker belongs to the fake setup protocol, contains no account information and is confined to the sandbox.
  writeFileSync(path.join(ctx.sandbox.state, 'codex.signed-in'), 'true');
  const app = await ctx.launch({ claude: 'fake', codex: 'fake', claudeRecording: path.join(fixtures, 'claude/helper-call.jsonl'), codexRecording: setup });
  const { page } = app;
  await page.click((await page.named('button', 'area.projects')).exact());
  await page.click(css('.prow .item').hasText('Helper control proof'));
  await page.waitFor('the synthetic helper subscription and models', "window.__faberInvoke('state').then(s=>s.models.some(m=>m.id==='gpt-6.1-sol') && s.usage?.some(u=>u.vendor==='codex' && !u.billingUnknown && !u.billedPerUse))");
  await selectModel(page, 'Claude Haiku');
  await ask(page, 'Call the helper tool once with title "Check" and brief "What is the answer?". Then tell me in one line what it said.');
  const helper = css('article .agents .agent').hasText('Check config');
  // Both lines come in above the helper's row and push it down: a click before that lands where the row was.
  await page.waitVisible(css('article .faber-act'));
  await page.waitVisible(css('article .steps'));
  await page.waitVisible(helper);
  const crumb = await page.innerText(css('.crumb b'));
  const draft = "Keep this conversation's draft.";
  const composer = await page.labelled('composer.message');
  await page.fill(composer, draft);
  await page.click(helper);
  const box = css('#running .side-write textarea');
  await page.waitVisible(box);
  await setSize(page, width, 800);
  const told = 'Also say whether retries above 5 would be risky.';
  await page.fill(box, told);
  await page.pressOn(box, 'Tab');
  await page.waitFor('Send to have visible keyboard focus', "document.activeElement?.matches('#running .side-write button[type=submit]:focus-visible')");
  await ctx.shot(app, `helper-send-focused-${width}`);
  await page.press('Enter');
  const taken = await page.textOf('agent.helper.taken');
  await page.waitVisible(css('#running .side-told .you').hasText(told));
  await page.waitVisible(css('#running .side-told p').hasText(taken));
  equal(await page.count(css('#running .side-told')), 1, "the helper took the person's message once");
  // This distinct recorded result is emitted only after the helper's turn/steer input matches the person's message.
  await page.waitVisible(css('#running .side-body').hasText('Retries acima de 5'));
  await page.waitGone(css('#running .side-write'));
  equal(await page.count(css('#running .agent-pages')), 0, 'a short streamed report fits one reader window instead of one page per word');
  const next = (await page.named('button', 'agent.continue')).exact();
  await page.waitVisible(next);
  await page.pressOn(next, 'Tab');
  await page.press('Shift+Tab');
  const label = await page.textOf('agent.continue');
  await page.waitFor('Continue to have visible keyboard focus', `document.activeElement?.matches('#running .side-tell button:focus-visible') && document.activeElement.textContent===${JSON.stringify(label)}`);
  await ctx.shot(app, `helper-continue-focused-${width}`);
  await page.press('Enter');
  const expected = `${await page.textOf('agent.continueAbout', undefined, { title: 'Check config' })}${draft}`;
  await page.waitFor("Continue to preserve and focus the same conversation's draft", `document.activeElement?.matches('.composer textarea') && document.activeElement.value===${JSON.stringify(expected)}`);
  equal(await page.innerText(css('.crumb b')), crumb, "Continue stays in the helper's own conversation");
  const records = ctx.records() as Array<{ args: string[]; vendor?: string }>;
  ensure(records.some((r) => r.vendor === 'codex' && r.args.includes('app-server')), 'the helper replay never started its own Codex process');
  ctx.notes.push(`${width}px emulated viewport: keyboard Send reached the recorded helper session; Continue preserved the unsent draft.`);
  await ctx.close(app);
}

export const scenarios: Scenario[] = [720, 1280].map((width) => ({
  name: `helper controls: Send reaches its recorded session and Continue preserves the conversation draft at ${width} px`,
  run: (ctx: Ctx) => helperControls(ctx, width),
}));
