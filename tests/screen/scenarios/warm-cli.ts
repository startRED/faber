// Ported from testkit/src/screen/project_drivers.rs. Its other three drove Rust test hosts: tests/node/native/project_drivers.test.ts.
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fixtures } from '../driver/app.ts';
import { ask, ensure, QUESTION, type Scenario, startSettings } from '../driver/helpers.ts';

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
];
