// Ported from testkit/src/screen/shell.rs and app.rs: what the person has written and was reading stays put.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { type Ctx, fixtures } from '../driver/app.ts';
import { css, type Page } from '../driver/page.ts';
import { ask, claudeChat, ensure, equal, pause, QUESTION, type Scenario, seedConversation, seedProject, selectModel, startSettings, systemMotion } from '../driver/helpers.ts';

/** Holds back the screen's next `open` calls for `ms`, on their way over the engine's port. */
const delayOpen = (page: Page, ms: number) => page.eval(`(() => { const real = MessagePort.prototype.postMessage; window.__slowed = 0;
  MessagePort.prototype.postMessage = function (message, ...rest) {
    if (message && message.command === 'open') { window.__slowed++; setTimeout(() => real.call(this, message, ...rest), ${ms}); return; }
    return real.call(this, message, ...rest);
  }; return true; })()`);

/** The chat recording with a long run of tool calls before its answer. */
export function longRecording(ctx: Ctx, steps: number, output: number): string {
  const lines = readFileSync(path.join(fixtures, 'claude/chat.jsonl'), 'utf8').split('\n').filter((line) => line.trim());
  const session = 'c5b9834c-dfc7-4086-beed-2212be93b722';
  const body = 'fn line() { /* read */ }\n'.repeat(Math.floor(output / 25));
  const wait = JSON.stringify({ dir: 'out', msg: { faber_pause: 30 } });
  const work: string[] = [];
  for (let i = 0; i < steps; i++) {
    const id = `toolu_long${String(i).padStart(5, '0')}`;
    const call = { type: 'tool_use', id, name: 'Read', input: { file_path: `src/part_${i}.rs` } };
    const usage = { input_tokens: 2, output_tokens: 10, cache_read_input_tokens: 1000, cache_creation_input_tokens: 0 };
    const message = { model: 'claude-haiku-5-5', id: `msg_long${i}`, type: 'message', role: 'assistant', content: [call], usage };
    work.push(JSON.stringify({ dir: 'out', msg: { type: 'assistant', message, parent_tool_use_id: null, session_id: session } }), wait);
    const result = { type: 'tool_result', tool_use_id: id, content: `${i}\n${body}` };
    work.push(JSON.stringify({ dir: 'out', msg: { type: 'user', message: { role: 'user', content: [result] }, parent_tool_use_id: null, session_id: session } }), wait);
  }
  // After the person's message and the CLI's start, before the answer's own text.
  const at = lines.findIndex((line) => line.includes('"subtype":"init"'));
  ensure(at >= 0, 'chat.jsonl has no init line');
  lines.splice(at + 1, 0, ...work);
  const file = path.join(ctx.sandbox.tmp, 'long-answer.jsonl');
  writeFileSync(file, lines.join('\n'));
  return file;
}

type Reading = { same: boolean; offset: number; top: number; draft: string; tools: number; finished: boolean };

export const scenarios: Scenario[] = [
  {
    name: 'a conversation that is still opening takes no message, and a draft written meanwhile stays',
    async run(ctx) {
      startSettings(ctx, 'en');
      seedProject(ctx, 'Demo');
      seedConversation(ctx, '5f1c0000-0000-4000-8000-0000000000a1', 'Alpha', undefined, 1_790_000_000_000);
      seedConversation(ctx, '5f1c0000-0000-4000-8000-0000000000b1', 'Beta', undefined, 1_790_000_100_000);
      const { page } = await ctx.launch(claudeChat());
      await page.click(css('.list .item').hasText('Alpha'));
      await page.waitVisible(css('article').hasText('Alpha: the answer'));
      // Beta takes 2.5 s to arrive. The screen still shows Alpha, so nothing may go out for either.
      await delayOpen(page, 2500);
      await page.click(css('.list .item').hasText('Beta'));
      equal(await page.eval('window.__slowed'), 1, 'the open of Beta was held back by the test');
      await page.waitFor('the crumb to name Beta', "document.querySelector('.crumb b')?.textContent === 'Beta'");
      ensure(await page.isVisible(css('article').hasText('Alpha: the answer')), 'the old conversation should still be on screen');
      const composer = await page.labelled('composer.message');
      await page.fill(composer, 'a message for Beta');
      const send = await page.named('button', 'composer.send');
      ensure(await page.isDisabled(send), 'a message could be sent while the conversation was still opening');
      await page.pressOn(composer, 'Enter');
      await pause(0.3);
      const value = async () => (await page.on<{ value: string }>(composer, 'attached', 'return { value: el.value };')).value;
      equal(await value(), 'a message for Beta', 'Enter does not send while the conversation opens');
      // Once Beta is in, the draft is still there, belongs to Beta and can go.
      await page.waitVisible(css('article').hasText('Beta: the answer'));
      await page.waitEnabled(send);
      equal(await value(), 'a message for Beta', 'the draft written while Beta opened');
    },
  },
  {
    name: 'control journey: reading and a draft survive pane toggles during live tool output',
    async run(ctx) {
      startSettings(ctx, 'en');
      const app = await ctx.launch({ ...claudeChat(), recording: longRecording(ctx, 360, 2500) });
      const { page } = app;
      await systemMotion(page, false);
      await selectModel(page, 'Claude Haiku');
      await ask(page, QUESTION);
      // The streaming thread follows the tail, so a saved screen coordinate can miss this moving setup button.
      // Open the disclosure through its own click handler before exercising the person's wheel and pane controls.
      await page.waitVisible(css('article.ai .steps-head'));
      // Open at work only while short (board 4-12), they fold past 20 steps: the person opens them for good.
      await page.on(css('article.ai .steps-head'), 'attached', "if (el.getAttribute('aria-expanded') === 'true') el.click(); el.click(); return {};");
      await page.waitFor('live tool output to fill the thread', "document.querySelectorAll('article.ai .steps .step:not(.thought)').length >= 25");
      await page.fill(css('.composer textarea'), 'Synthetic unsent draft');
      const point = await page.eval<{ x: number; y: number }>("(() => { const r=document.querySelector('.thread').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()");
      await page.cdp.call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: point.x, y: point.y, deltaX: 0, deltaY: -100000 });
      await page.waitFor('the person to reach the old question', "document.querySelector('.thread').scrollTop < 2");
      const before = await page.eval<{ offset: number; tools: number }>("(() => {window.__streamQuestion=document.querySelector('.you'); const t=document.querySelector('.thread');return {offset:window.__streamQuestion.getBoundingClientRect().top-t.getBoundingClientRect().top,tools:document.querySelectorAll('article.ai .steps .step:not(.thought)').length};})()");
      for (const reduced of [false, true]) {
        await systemMotion(page, reduced);
        for (let i = 0; i < 3; i++) {
          await page.press('Control+;');
          await page.waitVisible(css('.runcol'));
          await page.press('Control+;');
          await page.waitFor('the side chat to finish leaving', "!document.querySelector('.runcol')");
          const state = await page.eval<Reading>("(() => {const t=document.querySelector('.thread'),q=document.querySelector('.you');return {same:q===window.__streamQuestion,offset:q.getBoundingClientRect().top-t.getBoundingClientRect().top,top:t.scrollTop,draft:document.querySelector('.composer textarea').value,tools:document.querySelectorAll('article.ai .steps .step:not(.thought)').length,finished:!!document.querySelector('article.ai .actions')};})()");
          ensure(state.same && state.top < 2, `pane toggling replaced the old question or stole reading position: ${JSON.stringify(state)}`);
          ensure(Math.abs(state.offset - before.offset) <= 2, `the old question moved after closing the pane: ${JSON.stringify(before)} -> ${JSON.stringify(state)}`);
          equal(state.draft, 'Synthetic unsent draft', 'the main draft survives pane toggles');
          ensure(!state.finished, 'the pane sequence did not overlap live output');
        }
      }
      await page.waitFor('more tool output after the reading probe', `document.querySelectorAll('article.ai .steps .step:not(.thought)').length > ${before.tools}`);
      await ctx.shot(app, 'streaming-panes-reading-preserved');
      const stop = (await page.named('button', 'composer.stop')).exact();
      await page.click(stop);
      await page.waitGone(stop);
      equal(await page.eval("document.querySelector('.composer textarea').value"), 'Synthetic unsent draft', 'stopping the live turn retains the unsent draft');
      await ctx.close(app);
    },
  },
];
