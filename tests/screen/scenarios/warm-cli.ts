// Ported from testkit/src/screen/project_drivers.rs. Its other three drove Rust test hosts: tests/node/native/project_drivers.test.ts.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fixtures } from '../driver/app.ts';
import { gitProject } from '../driver/git.ts';
import { ask, claudeChat, ensure, equal, pause, QUESTION, type Scenario, selectModel, startSettings } from '../driver/helpers.ts';
import { css } from '../driver/page.ts';

export const scenarios: Scenario[] = [
  {
    name: 'projects: a warm CLI runs straight under the app, with no guard process, and its memory is measured',
    async run(ctx) {
      startSettings(ctx, 'en');
      writeFileSync(path.join(ctx.sandbox.state, 'claude.signed-in'), 'true');
      const app = await ctx.launch({ claude: 'fake', recording: path.join(fixtures, 'setup/claude.setup.json') });
      const { page } = app;
      await ask(page, QUESTION);
      await page.waitVisible((await page.named('article', 'answer.label')).css('.actions'));
      const rows = await ctx.processTree(app);
      const records = ctx.records() as Array<{ args: string[]; pid?: number }>;
      const cli = records.filter((r) => r.args.includes('-p')).map((r) => rows.find((p) => p.pid === r.pid)).find(Boolean);
      ensure(cli, 'no warm fake CLI');
      // Electron runs the engine in a process of its own under the app; nothing else may stand between it and the CLI.
      const parent = rows.find((p) => p.pid === cli.parent);
      ensure(parent, 'no CLI parent');
      ensure(parent.pid === app.pid || parent.parent === app.pid, `the CLI runs under a helper: ${rows.map((p) => `${p.name}#${p.pid}<${p.parent}`).join(', ')}`);
      const total = await ctx.memoryMb(app);
      ensure(cli.privateMb > 0 && total <= 320, `warm memory: CLI ${cli.privateMb.toFixed(1)} MB, app tree ${total.toFixed(1)} MB`);
      ctx.notes.push(`warm CLI ${cli.privateMb.toFixed(1)} MB; whole app tree ${total.toFixed(1)} MB`);
    },
  },
  {
    name: 'projects: typing in a conversation whose agent closed opens it again, and the message goes to that one',
    async run(ctx) {
      const { launch } = gitProject(ctx);
      const app = await ctx.launch({ ...claudeChat(), ...launch });
      const { page } = app;
      const talk = () => readFileSync(path.join(ctx.sandbox.state, 'cli.log'), 'utf8');
      /** The process of each session of the conversation: only those are asked to register Faber's hook. */
      const agents = () => [...talk().matchAll(/^(\d+) in .*"request_id":"faber-hooks"/gm)].map(([, pid]) => Number(pid));
      const answers = css('article.ai .actions');
      await page.click((await page.named('button', 'area.projects')).exact());
      await page.click(css('.prow .item').hasText('Demo'));
      await page.waitVisible(css('.welcome-grid .home-heading h1').hasText('Demo'));
      await selectModel(page, 'Claude Haiku');
      await ask(page, QUESTION);
      await page.waitVisible(answers);
      // As after two idle minutes: nobody asked anything, and the process is gone.
      const [first, ...others] = agents();
      ensure(first && !others.length, `one agent answered: ${agents()}`);
      process.kill(first);
      await pause(1);
      equal(agents().length, 1, 'nothing starts by itself');
      await page.fill(css('.composer textarea'), QUESTION.slice(0, 4));
      for (let i = 0; i < 40 && agents().length < 2; i++) await pause(0.25);
      equal(agents().length, 2, 'the first letters open it');
      await ask(page, QUESTION);
      await page.waitFor('the second answer', "document.querySelectorAll('article.ai .actions').length > 1");
      equal(agents().length, 2, 'the message goes to that one');
      ensure(talk().includes(`${agents()[1]} in {"type":"user"`), 'it was asked');
    },
  },
];
