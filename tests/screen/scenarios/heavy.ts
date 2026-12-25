// Ported from testkit/src/screen/app.rs: long threads, long replies, large changes and many commands stay within the budget.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { type Ctx, fixtures } from '../driver/app.ts';
import { git, gitProject } from '../driver/git.ts';
import { ask, claudeChat, ensure, equal, pause, QUESTION, type Scenario, selectModel, setSize, startSettings } from '../driver/helpers.ts';
import { css } from '../driver/page.ts';
import { sameInput } from '../driver/replay.ts';
import { longRecording } from './opening.ts';

const BUDGET_MB = 400;

function seedThousandMessages(ctx: Ctx): void {
  startSettings(ctx, 'en');
  const at = 1_790_000_000_000;
  const paragraph = 'Rayleigh scattering sends **short blue wavelengths** in every direction, so the sky looks blue. ';
  const fence = '`'.repeat(3);
  const id = '5f1c0000-0000-4000-8000-000000000001';
  const messages = Array.from({ length: 1000 }, (_, i) => {
    const messageId = `5f1c${i.toString(16).padStart(4, '0')}-0000-4000-8000-0000000000${(i % 256).toString(16).padStart(2, '0')}`;
    if (i % 2 === 0) return { id: messageId, role: 'user', text: `Question ${i / 2}: why is the sky blue?`, at: at + i };
    const text = [paragraph.repeat(6), '- one\n- two', `${fence}js\nconsole.log(${i});\n${fence}`].join('\n\n');
    return { id: messageId, role: 'assistant', text, at: at + i, vendor: 'claude', model: 'claude-haiku-5-5', status: 'done' };
  });
  const folder = path.join(ctx.sandbox.data, 'conversations');
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, `${id}.json`), JSON.stringify({ id, title: 'Long one', area: 'chat', sessions: {}, createdAt: at, updatedAt: at, messages }));
}

export const scenarios: Scenario[] = [
  {
    name: 'a conversation with a thousand messages opens quickly and stays within the budget',
    async run(ctx) {
      seedThousandMessages(ctx);
      const app = await ctx.launch(claudeChat());
      const { page } = app;
      const started = Date.now();
      await page.click(css('.list .item').hasText('Long one'));
      await page.waitVisible(css('article.ai').last());
      const openMs = Date.now() - started;
      const drawn = await page.count(css('article.ai'));
      ensure(drawn <= 25, `${drawn} answers drawn at once`);
      // Scrolling up draws the earlier messages, keeping the reader's place.
      await page.on(css('.thread'), 'attached', 'el.scrollTop = 0; return {};');
      await page.waitFor('earlier answers to be drawn', `document.querySelectorAll('article.ai').length > ${drawn}`);
      await pause(2);
      const mb = await ctx.memoryMb(app);
      ctx.notes.push(`1000 messages: opened in ${openMs} ms, ${mb.toFixed(0)} MB`);
      ensure(openMs < 3000, `opening took ${openMs} ms`);
      ensure(mb <= BUDGET_MB, `${mb.toFixed(0)} MB is over the ${BUDGET_MB} MB budget`);
    },
  },
  {
    name: "a long answer streaming hundreds of steps keeps the screen's memory flat",
    async run(ctx) {
      const STEPS = 600;
      /** What the app may grow by while the reply streams: the steps themselves take a few MB on screen. */
      const GROWTH_MB = 100;
      startSettings(ctx, 'en');
      const app = await ctx.launch({ ...claudeChat(), recording: longRecording(ctx, STEPS, 2500) });
      const { page } = app;
      await ask(page, QUESTION);
      // Read once the message is sent, before the reply streams: the screen is drawn and the CLI has started.
      const before = await ctx.memoryMb(app);
      const started = Date.now();
      const samples: string[] = [];
      let peak = before;
      for (;;) {
        await pause(3);
        const mb = await ctx.memoryMb(app);
        peak = Math.max(peak, mb);
        samples.push(mb.toFixed(0));
        if (await page.eval<boolean>("!!document.querySelector('article.ai .actions')")) break;
        ensure(Date.now() - started < 150_000, `the reply did not end in 150 s; MB: ${samples.join(' ')}`);
      }
      ctx.notes.push(`${STEPS} steps in ${Math.round((Date.now() - started) / 1000)} s: ${before.toFixed(0)} MB before, peak ${peak.toFixed(0)} MB (every 3 s: ${samples.join(' ')})`);
      await page.eval(`document.querySelectorAll('article.ai .steps-head[aria-expanded="false"]').forEach(button => button.click())`);
      const shown = await page.eval<{ n: number; first?: string; last?: string }>(
        "(() => { const rows = [...document.querySelectorAll('article.ai .steps .step:not(.thought)')]; return { n: rows.length, first: rows[0]?.textContent, last: rows.at(-1)?.textContent }; })()");
      equal(shown.n, STEPS, 'steps on screen');
      ensure(shown.first?.includes('src/part_0.rs'), `the first step: ${JSON.stringify(shown)}`);
      ensure(shown.last?.includes(`src/part_${STEPS - 1}.rs`), `the last step: ${JSON.stringify(shown)}`);
      ensure(peak - before <= GROWTH_MB, `the app grew ${(peak - before).toFixed(0)} MB while the reply streamed (from ${before.toFixed(0)} to ${peak.toFixed(0)} MB)`);
      ensure(peak <= BUDGET_MB, `${peak.toFixed(0)} MB is over the ${BUDGET_MB} MB budget`);
    },
  },
  {
    name: 'conversation changes: thirty 3990-line files stay within the memory budget while switching and after closing',
    async run(ctx) {
      const { repo, launch } = gitProject(ctx);
      const copy = path.join(ctx.sandbox.data, 'copies', 'changed-project');
      mkdirSync(path.dirname(copy), { recursive: true });
      git(repo, 'worktree', 'add', '-b', 'faber/changes-budget', copy);
      // Match the DOM check: one hunk header and 3,989 added lines, just below the patch cap.
      const text = Array.from({ length: 3989 }, (_, i) => `line ${i}\n`).join('');
      const tools = Array.from({ length: 30 }, (_, i) => {
        const name = `file-${String(i).padStart(2, '0')}.txt`;
        writeFileSync(path.join(copy, name), text);
        return { id: `edit-${i}`, name: 'Write', input: { file_path: name }, ok: true };
      });
      const { conversation } = JSON.parse(readFileSync(path.join(fixtures, 'conversation-changes.json'), 'utf8')) as {
        conversation: Record<string, unknown> & { messages: Array<Record<string, unknown>> };
      };
      conversation.projectId = 'demo';
      (conversation.messages[1] as Record<string, unknown>).tools = tools;
      conversation.copy = { root: repo, path: copy, branch: 'faber/changes-budget', base: 'refs/heads/owner' };
      const folder = path.join(ctx.sandbox.data, 'conversations');
      mkdirSync(folder, { recursive: true });
      writeFileSync(path.join(folder, 'changed-project.json'), JSON.stringify(conversation));

      const app = await ctx.launch({ ...claudeChat(), ...launch });
      const { page } = app;
      await page.click((await page.named('button', 'area.projects')).exact());
      await page.click(css('.prow .item').hasText('Demo'));
      await page.click(css('.proj-chats .item').hasText('Update the greeting'));
      await page.click(css('.topbar .pane-changes'));
      await page.waitCount(css('.change-row'), 30);
      const baseline = await ctx.screenMemoryMb(app);
      let peak = baseline;
      const cpuBefore = await ctx.cpuMs(app);
      const started = Date.now();
      for (let i = 1; i <= 30; i++) {
        const row = `.change-list li:nth-child(${i}) .change-row`;
        await page.click(css(row));
        await page.waitCount(css(`${row}[aria-current="true"]`), 1);
        await page.waitVisible(css('.change-view .patch-line'));
        equal(await page.count(css('.change-patch')), 1, "only the current file's patch stays mounted");
        peak = Math.max(peak, await ctx.memoryMb(app));
      }
      const cpu = (await ctx.cpuMs(app)) - cpuBefore;
      const ms = Date.now() - started;
      await page.click(await page.named('button', 'run.close'));
      await page.waitCount(css('.changes-view'), 0);
      equal(await page.count(css('.patch-line')), 0, 'closing Changes releases every patch line');
      const closed = await ctx.memoryMb(app);
      const numbers = `Changes 30 x 3990 lines: before ${baseline.toFixed(1)} MB, sampled peak ${peak.toFixed(1)} MB, after closing ${closed.toFixed(1)} MB; switching ${cpu.toFixed(0)} ms CPU over ${ms} ms`;
      ctx.notes.push(numbers);
      ensure(peak <= BUDGET_MB && closed <= BUDGET_MB, `${numbers}; over the ${BUDGET_MB} MB budget`);
    },
  },
  {
    name: 'background commands: thirty-two capped outputs open in the column and one stops without a message',
    async run(ctx) {
      startSettings(ctx, 'en');
      const output = `${'x'.repeat(407)}\n`.repeat(19) + 'x'.repeat(440);
      equal(output.length, 8192, 'the recorded output reaches the byte cap');
      equal(output.split('\n').length, 20, 'the recorded output reaches the line cap');
      const out = (msg: object) => ({ dir: 'out', msg });
      const asks = (id: number, request: object) => ({ dir: 'in', msg: { type: 'control_request', request_id: `faber-${id}`, request } });
      const answers = (id: number, response: object) => out({ type: 'control_response', response: { subtype: 'success', request_id: `faber-${id}`, response } });
      const recording: object[] = [
        { dir: 'in', msg: { type: 'user', message: { role: 'user', content: 'Start background commands' }, parent_tool_use_id: null, session_id: '' } },
        out({ type: 'system', subtype: 'init', session_id: 'commands-budget', model: 'claude-haiku-5-5' }),
      ];
      for (let i = 0; i < 32; i++) {
        recording.push(
          out({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: `bash-${i}`, name: 'Bash', input: { command: `node task-${i}.js`, run_in_background: true } }] } }),
          out({ type: 'system', subtype: 'task_started', task_type: 'local_bash', task_id: `task-${i}`, tool_use_id: `bash-${i}` }),
          asks(i + 1, { subtype: 'get_task_output', task_id: `task-${i}` }),
          answers(i + 1, { output }),
        );
      }
      recording.push(
        asks(33, { subtype: 'stop_task', task_id: 'task-0' }),
        answers(33, {}),
        out({ type: 'system', subtype: 'task_notification', task_id: 'task-0', tool_use_id: 'bash-0', status: 'stopped' }),
        asks(34, { subtype: 'get_task_output', task_id: 'task-0' }),
        answers(34, { output }),
      );
      // Each output read gates the next start, so the control ids and the loaded snapshot are deterministic.
      const file = path.join(ctx.sandbox.dir, 'background-commands.jsonl');
      writeFileSync(file, recording.map((line) => JSON.stringify(line)).join('\n'));
      const app = await ctx.launch({ claude: 'fake', recording: file });
      const { page } = app;
      await selectModel(page, 'Claude Haiku');
      const baseline = await ctx.screenMemoryMb(app);
      await ask(page, 'Start background commands');
      await page.click(css('.run-btn'));
      await page.waitFor('all background commands to start', "document.querySelector('.rc-commands .num')?.textContent === '32'");
      const loaded = await ctx.memoryMb(app);
      const cpuBefore = await ctx.cpuMs(app);
      const started = Date.now();
      await page.click(css('.rc-commands'));
      await page.waitCount(css('.command-output'), 32);
      await page.waitFor('all capped command output to arrive',
        "[...document.querySelectorAll('.command-output')].every(p => p.textContent.length === 8192 && p.textContent.split('\\n').length === 20 && p.childElementCount === 0)");
      const opened = await ctx.memoryMb(app);
      const mine = "[...document.querySelectorAll('.mine .you')].map(e => e.textContent).join('|')";
      equal(await page.eval(mine), 'Start background commands', "only the person's original message exists before Stop");
      const row = css('.command-row').hasText('node task-0.js');
      await page.click(row.css('.command-stop'));
      await page.waitCount(css('.command-stop'), 31);
      equal(await page.innerText(row.css('.verb')), await page.textOf('commands.stopped'), 'the selected command is confirmed stopped by the CLI');
      equal(await page.eval(mine), 'Start background commands', 'Stop adds no message');
      equal(await page.count(css('.command-row')), 32, 'the finished command stays until its turn ends');
      const cpu = (await ctx.cpuMs(app)) - cpuBefore;
      const openMs = Date.now() - started;
      const resting = await ctx.cpuMs(app);
      const restingAt = Date.now();
      await pause(1);
      const idle = (await ctx.cpuMs(app)) - resting;
      const restingMs = Date.now() - restingAt;
      let peak = Math.max(baseline, loaded, opened, await ctx.memoryMb(app));
      for (const [width, height] of [[720, 800], [1280, 800], [1920, 1080]] as const) {
        await setSize(page, width, height);
        equal(await page.eval("(() => { const c = document.querySelector('#running'); return c.scrollWidth <= c.clientWidth && [...c.querySelectorAll('.command-output, .command-line')].every(e => e.scrollWidth <= e.clientWidth); })()"), true, 'command lines and output wrap inside the running column');
        await ctx.shot(app, `background-commands-${width}x${height}`);
        peak = Math.max(peak, await ctx.memoryMb(app));
      }
      await page.click(css('#running .side-head .back'));
      await page.waitGone(css('.commands-view'));
      equal(await page.count(css('.command-output')), 0, 'Back releases every output element');
      await page.waitFor('only running commands counted', "document.querySelector('.rc-commands .num')?.textContent === '31'");
      const closed = await ctx.memoryMb(app);
      const numbers = `Background commands 32 x 8192 bytes: baseline ${baseline.toFixed(1)} MB, loaded ${loaded.toFixed(1)}, opened ${opened.toFixed(1)}, peak ${peak.toFixed(1)}, after Back ${closed.toFixed(1)} MB; open and Stop ${cpu.toFixed(0)} ms CPU over ${openMs} ms; no events ${idle.toFixed(0)} ms CPU over ${restingMs} ms`;
      ctx.notes.push(numbers);
      ensure(peak <= BUDGET_MB && closed <= BUDGET_MB, `${numbers}; over the ${BUDGET_MB} MB budget`);
      await ctx.close(app);
      sameInput(ctx, app, 'the fake CLI received an unexpected agent message');
    },
  },
];
