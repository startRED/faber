// Ported from testkit/src/screen/killed.rs: a hard kill preserves the saved reply, and Continue resumes its native session.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Ctx } from '../driver/app.ts';
import { css } from '../driver/page.ts';
import { ask, ensure, equal, eventually, type Scenario, seedProject, selectModel, startSettings } from '../driver/helpers.ts';

const ID = '5f1d0000-0000-4000-8000-000000000320';
const SESSION = '5f1c0000-0000-4000-8000-000000000320';
const ASK = 'Write the recovery report.';
const NEXT = 'Write the next part.';
const SAVED = 'The first part of the recovery report is saved.';
const PARTIAL = 'The next part is still being written.';
const RESUMED = 'The recovery report continued in the same native session.';
const CONTINUE = 'Faber was closed while your last answer was running, which cut it short. Before you go on, look at the files and the work as they are now: some steps may have finished and others not. Then continue from where you stopped; do not start over.';

type Message = { id: string; role: string; text: string; status?: string; closed?: boolean; wake?: { why?: string } };
type Saved = { sessions?: { claude?: string }; messages?: Message[] };

const user = (content: string) => ({ dir: 'in', msg: { type: 'user', message: { role: 'user', content } } });
const event = (event: object) => ({ dir: 'out', msg: { type: 'stream_event', event, session_id: SESSION, parent_tool_use_id: null } });
const words = (text: string) => [
  event({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
  event({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }),
];

function recording(ctx: Ctx, request: string, reply: string, finish: boolean): void {
  const lines: object[] = [
    user(request),
    { dir: 'out', msg: { type: 'system', subtype: 'init', session_id: SESSION, model: 'claude-haiku-5-5' } },
    ...words(reply),
    { dir: 'out', msg: { type: 'result', subtype: 'success', is_error: false, session_id: SESSION, total_cost_usd: 0, usage: { input_tokens: 10, output_tokens: 10 } } },
  ];
  // The fake stays mid-answer until the app dies; no result can race the kill.
  if (!finish) lines.push(user(NEXT), ...words(PARTIAL), { dir: 'out', msg: { faber_hold: true } });
  writeFileSync(path.join(ctx.sandbox.dir, 'recovery.jsonl'), lines.map((line) => JSON.stringify(line)).join('\n'));
}

export const scenarios: Scenario[] = [
  {
    name: 'projects recovery: a hard kill preserves the answer and Continue resumes the native session',
    async run(ctx) {
      // Exercise the person's Continue action, independently of automatic restart recovery.
      ctx.writeSettings({ language: 'en', setup: 'done', appearance: { base: 'sala' }, tutorialDone: true, resumeInterrupted: false });
      seedProject(ctx, 'Recovery project');
      const file = path.join(ctx.sandbox.data, 'conversations', `${ID}.json`);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify({ id: ID, title: 'Recovery report', area: 'project', projectId: 'demo', sessions: {}, createdAt: 1, updatedAt: 1, messages: [] }));
      writeFileSync(path.join(ctx.sandbox.state, 'claude.signed-in'), 'true');
      const setup = path.join(ctx.sandbox.dir, 'recovery.setup.json');
      writeFileSync(setup, JSON.stringify({ vendor: 'claude', version: '2.1.0', chat: 'recovery.jsonl' }));
      recording(ctx, ASK, SAVED, false);
      const launch = { claude: 'fake' as const, recording: setup };
      const app = await ctx.launch(launch);
      const { page } = app;
      await page.click((await page.named('button', 'area.projects')).exact());
      await page.click(css('.prow .item').hasText('Recovery project'));
      await page.click(css('.proj-chats .item').hasText('Recovery report'));
      await selectModel(page, 'Claude Haiku');
      await ask(page, ASK);
      await page.waitVisible(css('article.ai').hasText(SAVED).css('.actions'));
      await ask(page, NEXT);
      await page.waitVisible(css('article.ai').hasText(PARTIAL));
      let saved: Saved = {};
      await eventually('the completed answer, running turn and native session to be saved before the kill', 10_000, () => {
        saved = JSON.parse(readFileSync(file, 'utf8')) as Saved;
        return saved.sessions?.claude === SESSION
          && saved.messages?.some((m) => m.text === SAVED && m.status === 'done') === true && saved.messages.at(-1)?.status === 'streaming';
      });
      const turn = saved.messages?.at(-1)?.id;
      const answer = saved.messages?.[1]?.id;
      await ctx.shot(app, 'recovery-before-kill');
      // A hard kill, never the window's graceful close.
      await ctx.close(app);
      const previous = ctx.records().length;

      recording(ctx, CONTINUE, RESUMED, true);
      const again = await ctx.launch(launch);
      ensure(again.pid !== app.pid, 'recovery must launch a new native app process');
      const next = again.page;
      // Printed when this fails: where the screen came back to is kept by the page, not the engine.
      ctx.notes.push(`after the restart: place ${await next.eval("localStorage.getItem('faber.place')")}`);
      await next.waitVisible(css('article.ai').hasText(SAVED));
      const interrupted = await next.named('button', 'answer.closedContinue');
      await next.waitVisible(css('article.ai .faber-act').hasText(await next.textOf('answer.closed')));
      await next.waitVisible(interrupted);
      await ctx.shot(again, 'recovery-after-kill');
      await next.click(interrupted);
      await next.waitVisible(css('article.ai').hasText(RESUMED).css('.actions'));
      await next.waitVisible(css('article.ai').hasText(SAVED));
      const turns = ctx.records().slice(previous).filter((r) => r.args.includes('-p') && !r.args.includes('--no-session-persistence'));
      equal(turns.length, 1, 'Continue starts exactly one native turn');
      ensure(turns[0]?.args.some((a, i) => a === '--resume' && turns[0]?.args[i + 1] === SESSION), `Continue did not resume the saved native session: ${turns[0]?.args.join(' ')}`);
      const after = JSON.parse(readFileSync(file, 'utf8')) as Saved;
      const messages = after.messages ?? [];
      equal(after.sessions?.claude, SESSION, 'the native session remains saved after Continue');
      ensure(messages.some((m) => m.id === answer && m.text === SAVED && m.status === 'done'), 'Continue lost or replaced the saved answer');
      ensure(messages.some((m) => m.id === turn && m.closed === true && m.status === 'stopped'), 'Continue lost or replaced the interrupted turn');
      equal(messages.filter((m) => m.role === 'user' && m.text === ASK).length, 1, "the person's request is not replayed");
      equal(messages.filter((m) => m.role === 'user' && m.text === NEXT).length, 1, 'the interrupted request is not replayed');
      equal(messages.filter((m) => m.wake?.why === 'wake.closed').length, 1, 'Continue sends one recovery request');
      await ctx.shot(again, 'recovery-continued');
    },
  },
];
