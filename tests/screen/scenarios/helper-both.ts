// Ported from testkit/src/screen/helper_both.rs: a helper of the other vendor works, hears the person and reports, and the
// reply's cost includes it. Only recorded CLI traffic.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { type Ctx, fixtures } from '../driver/app.ts';
import { ask, ensure, equal, type Scenario, seedProject, selectModel } from '../driver/helpers.ts';
import { css } from '../driver/page.ts';

const TOLD = 'Also say whether retries above 5 would be risky.';

type Entry = { dir: string; msg: Record<string, unknown> & { result?: { contentItems?: unknown }; response?: { response?: { mcp_response?: { result?: { content?: unknown } } } }; _faberReportContains?: string } };

async function round(ctx: Ctx, leader: 'claude' | 'codex'): Promise<void> {
  ctx.writeSettings({ language: 'en', setup: 'done', tutorialDone: true, permissions: 'dontAsk', appearance: { base: 'sala', motion: 'none' } });
  seedProject(ctx, 'Helper round');
  for (const vendor of ['claude', 'codex']) writeFileSync(path.join(ctx.sandbox.state, `${vendor}.signed-in`), 'true');
  let marked = false;
  const lines = readFileSync(path.join(fixtures, leader, 'helper-call.jsonl'), 'utf8').split('\n').filter(Boolean).map((line) => {
    const entry = JSON.parse(line) as Entry;
    const { msg } = entry;
    if (entry.dir === 'in' && (Array.isArray(msg.result?.contentItems) || Array.isArray(msg.response?.response?.mcp_response?.result?.content))) {
      msg._faberReportContains = 'retries = 3';
      marked = true;
    }
    return JSON.stringify(entry);
  });
  ensure(marked, 'the leader recording has no helper result to check');
  const recording = path.join(ctx.sandbox.dir, 'leader.jsonl');
  writeFileSync(recording, lines.join('\n'));
  const helper = leader === 'claude' ? 'codex' : 'claude';
  const setup = (name: string, vendor: string, chat: string): string => {
    const file = path.join(ctx.sandbox.dir, name);
    writeFileSync(file, JSON.stringify({ vendor, version: vendor === 'claude' ? '2.1.296' : '0.162.1', chat, models: path.join(fixtures, 'codex/models.jsonl') }));
    return file;
  };
  const leaderSetup = setup('leader.setup.json', leader, recording);
  const helperSetup = setup('helper.setup.json', helper, path.join(fixtures, helper, 'helper-told.jsonl'));
  const app = await ctx.launch({
    claude: 'fake', codex: 'fake',
    claudeRecording: leader === 'claude' ? leaderSetup : helperSetup,
    codexRecording: leader === 'claude' ? helperSetup : leaderSetup,
  });
  const { page } = app;
  await page.click((await page.named('button', 'area.projects')).exact());
  await page.click(css('.prow .item').hasText('Helper round'));
  await page.waitFor('both synthetic subscriptions and models', "window.__faberInvoke('state').then(s=>s.models.some(m=>m.id==='gpt-6.1-sol') && ['claude','codex'].every(v=>s.usage?.some(u=>u.vendor===v && !u.billingUnknown && !u.billedPerUse)))");
  const [model, prompt, reply, minimum] = leader === 'claude'
    ? ['Claude Haiku', 'Call the helper tool once with title "Check" and brief "What is the answer?". Then tell me in one line what it said.', 'nothing risky', 0.009] as const
    : ['GPT-6.1 Sol', 'Ask the helper tool to check config.toml for risky values (title "Check config"). Then tell me in one sentence what it found.', 'não encontrou valores arriscados', 0.006] as const;
  await selectModel(page, model);
  await ask(page, prompt);
  const row = css('article .agents .agent').hasText('Check config');
  await page.waitVisible(row);
  const box = css('#running .side-write textarea');
  // Streamed steps move both the row and Send between coordinate lookup and mouse dispatch; keyboard actions keep their target.
  await page.pressOn(row, 'Enter');
  await page.waitVisible(box);
  const running = await ctx.screenMemoryMb(app);
  ensure(running <= 500, `helper round uses ${running.toFixed(1)} MB while running`);
  await page.fill(box, TOLD);
  await page.pressOn(box, 'Enter');
  await page.waitVisible(css('#running .side-told .you').hasText(TOLD));
  equal(await page.count(css('#running .side-told')), 1, "the helper must receive the person's message exactly once");
  await page.waitVisible(css('#running .side-body .tools'));
  await page.waitFor("the helper's row to say it finished", "[...document.querySelectorAll('article .agents .agent[data-state=done]')].some(e=>e.textContent.includes('Check config'))");
  await page.waitVisible(css('#running .agent-report').hasText('retries'));
  await page.waitVisible(css('article.ai .md').hasText(reply));
  await page.waitVisible(css('article.ai .actions .cost'));
  const cost = await page.eval<number>("Number(document.querySelector('article.ai .actions .cost').textContent.replace(/[^0-9.]/g,''))");
  ensure(cost > minimum, `reply cost ${cost} omits the helper (expected above ${minimum})`);
  const records = ctx.records() as Array<{ args: string[]; vendor?: string }>;
  for (const vendor of [leader, helper]) {
    const argument = vendor === 'claude' ? '-p' : 'app-server';
    ensure(records.some((r) => r.vendor === vendor && r.args.includes(argument)), `${vendor} session never started`);
  }
  const done = await ctx.screenMemoryMb(app);
  ensure(done <= 500, `helper round uses ${done.toFixed(1)} MB after the reply`);
  ctx.notes.push(`${leader} helper round: ${running.toFixed(1)} MB running, ${done.toFixed(1)} MB after the reply`);
  await ctx.close(app);
}

export const scenarios: Scenario[] = [
  { name: 'helper_both: Claude asks Codex and receives its report', run: (ctx) => round(ctx, 'claude') },
  { name: 'helper_both: Codex asks Claude and receives its report', run: (ctx) => round(ctx, 'codex') },
];
