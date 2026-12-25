// Ported from testkit/src/screen/shell.rs: a subagent is one step in its reply, and opens in a column that cuts nothing.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { type Ctx, fixtures } from '../driver/app.ts';
import { ask, claudeChat, ensure, equal, pause, type Scenario, selectModel, setSize, startSettings } from '../driver/helpers.ts';
import { css, type Page } from '../driver/page.ts';

/** A finished reply whose subagent ran long commands and touched long paths: what the side column must wrap, not cut. */
function seedLongSubagent(ctx: Ctx): void {
  const folder = path.join(ctx.sandbox.data, 'conversations');
  mkdirSync(folder, { recursive: true });
  const deep = 'crates/engine/src/very/deeply/nested/folder/with_a_long_name/another_long_folder_name/module.rs';
  const command = `cargo test --workspace --all-targets -- --nocapture ${deep} --test-threads=1`;
  const prompt = `Find where \`load_config\` is defined and report every caller. Start in ${deep} and do not edit anything.\n\n\`\`\`\n${command}\n\`\`\`\n\nReport the file and the line of each one, with the words around it.`;
  const tools = [
    { id: 'a1', name: 'Agent', ok: true, output: 'It is defined in config.rs, line 1, and called from main.rs.', input: { description: 'Find file defining load_config', subagent_type: 'Explore', prompt }, facts: { edited: [deep, 'build.rs'], checks: 2, failed: 1, unnamed: [deep] } },
    { id: 'b1', name: 'Bash', parent: 'a1', ok: true, input: { command } },
    { id: 'r1', name: 'Read', parent: 'a1', ok: true, input: { file_path: deep } },
    { id: 'g1', name: 'Grep', parent: 'a1', ok: true, input: { pattern: 'load_config' } },
  ];
  const id = '5f1c0000-0000-4000-8000-0000000000e1';
  writeFileSync(path.join(folder, `${id}.json`), JSON.stringify({
    id, title: 'Subagent sizes', area: 'chat', sessions: {}, createdAt: 1_790_000_000_000, updatedAt: 1_790_000_000_001,
    messages: [
      { id: 'u', role: 'user', text: 'Find load_config', at: 1_790_000_000_000 },
      { id: 'a', role: 'assistant', text: 'Done.', at: 1_790_000_000_001, vendor: 'claude', model: 'claude-haiku-5-5', status: 'done', tools },
    ],
  }));
}

/** What the opened subagent's view cuts or spills: lines wider than the column, a sideways scroll, a tool line not at two. */
const SIDE_VIEW = `(() => {
  const body = document.querySelector('.runcol .side-body');
  const edge = body.getBoundingClientRect().right;
  const spill = [...body.querySelectorAll('*')].filter((e) => !e.closest('svg') && e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().right > edge + 0.5).map((e) => String(e.className || e.tagName));
  const lines = [...body.querySelectorAll('.tools span.full i')].map((i) => getComputedStyle(i).getPropertyValue('-webkit-line-clamp'));
  const col = document.querySelector('.shell > .runcol, .work > .runcol').getBoundingClientRect();
  return { spill, scrolls: body.scrollWidth > body.clientWidth, lines, col: col.width };
})()`;
type View = { spill: string[]; scrolls: boolean; lines: string[]; col: number };
const view = (page: Page) => page.eval<View>(SIDE_VIEW);

/** At 1920, 1280 and 720 px: the column is as wide as the window allows, nothing in it is cut, and it can fill the stage. */
async function column(ctx: Ctx, language: string): Promise<void> {
  startSettings(ctx, language);
  seedLongSubagent(ctx);
  const app = await ctx.launch(claudeChat());
  const { page } = app;
  await page.click(css('.side .crow .item'));
  await page.waitVisible(css('.agents .agent'));
  for (const [width, height, wide] of [[1920, 1080, 560], [1280, 800, 360], [720, 480, 0]] as const) {
    await setSize(page, width, height);
    if ((await page.count(css('.runcol'))) === 0) await page.click(css('.agents .agent'));
    await page.waitVisible(css('.runcol .side-body .tools span.full'));
    await pause(0.5);
    const seen = await view(page);
    const at = `${language} ${width}x${height}`;
    ensure(seen.spill.length === 0 && !seen.scrolls, `${at}: the subagent's view is cut: ${JSON.stringify(seen)}`);
    ensure(seen.lines.length > 0 && seen.lines.every((c) => c === '2'), `${at}: a tool line is not held to two lines: ${JSON.stringify(seen)}`);
    // The track includes the 8 px of frame on each side of the column, its own card beside the stage.
    if (wide > 0) equal(seen.col + 16, wide, `${at}: the column's width`);
    await ctx.shot(app, `subagent-column-${language}-${width}`);
    if (width === 1920) {
      // The full thread: as wide as the stage, its text inside, the box below, and back.
      await page.click(css('.runcol .agent-wide'));
      await page.waitVisible(css('.work > .runcol.wide'));
      await pause(0.5);
      const full = await view(page);
      ensure(full.spill.length === 0 && !full.scrolls, `${at}, full thread: cut: ${JSON.stringify(full)}`);
      ensure(full.col > 1000, `${at}: the full thread is ${full.col} px`);
      ensure(await page.isVisible(css('.dock .composer')), 'the box is hidden under the full thread');
      await ctx.shot(app, `subagent-full-${language}-${width}`);
      await page.click(css('.runcol .agent-wide'));
      await page.waitVisible(css('.shell > .runcol'));
      await pause(0.5);
    }
  }
  await page.cdp.call('Emulation.clearDeviceMetricsOverride');
}

export const scenarios: Scenario[] = [
  {
    name: 'R161: a subagent the agent starts is one step in its reply, with what it ran and its report',
    async run(ctx) {
      startSettings(ctx, 'en');
      const app = await ctx.launch({ claude: 'fake', recording: path.join(fixtures, 'claude/subagent.jsonl') });
      const { page } = app;
      await selectModel(page, 'Claude Haiku');
      await ask(page, 'Use the Agent tool exactly once (subagent_type Explore) to find which file in this folder defines load_config. Then answer in one short sentence.');
      const step = css('article .agents .agent[data-state=done]');
      await page.waitVisible(step);
      await page.waitVisible((await page.named('article', 'answer.label')).css('.actions'));
      // The step names the piece of work (waited for: the reply may still be settling in).
      await page.waitVisible(step.css('b').hasText('Find file defining load_config'));
      ensure(!(await page.innerText(css('article.ai > .md'))).includes('search recursively'), "the subagent's brief joined the answer");
      // A click opens it in the running column (R161 step 3), with its report and without the CLI's frame.
      await page.click(step);
      const side = css('#running .side-body');
      await page.waitVisible(side.css('.agent-report'));
      ensure(!(await page.innerText(side)).includes('Subagent hand-back'), 'the report kept its frame');
      // The column finishes arriving before the picture.
      await pause(0.6);
      // The step keeps inside the answer's column even with a long tool line in it.
      const spill = await page.eval<number>("(() => { const a = document.querySelector('article.ai').getBoundingClientRect(); const s = document.querySelector('.agents .agent'); return Math.max(s.getBoundingClientRect().right - a.right, s.scrollWidth - s.clientWidth); })()");
      ensure(spill <= 1, `the opened step spills out of the column by ${spill} px`);
      await ctx.shot(app, 'subagent-step');
    },
  },
  { name: "an opened subagent's side column takes the room beside the thread, cuts no line, and can fill the stage (English)", run: (ctx) => column(ctx, 'en') },
  { name: "an opened subagent's side column takes the room beside the thread, cuts no line, and can fill the stage (German)", run: (ctx) => column(ctx, 'de') },
];
