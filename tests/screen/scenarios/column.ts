// Ported from testkit/src/screen/shell.rs: how the running column opens for a question, closes and stays closed.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Ctx } from '../driver/app.ts';
import { askTwoWrites, twoWrites } from '../driver/cards.ts';
import { ask, ensure, equal, pause, type Scenario, selectModel, setSize, startSettings, systemMotion, TWO_WRITES } from '../driver/helpers.ts';
import { css, type Page } from '../driver/page.ts';
import { checkShell, DOCKS_FROM, runButton, shell } from '../driver/shell-view.ts';

/** What has focus: where it sits and what it is, in a few words. */
const focusOf = (page: Page) => page.eval<{ column: boolean; side: boolean; run: boolean; composer: boolean; what: string }>(
  "(() => { const a = document.activeElement; return { column: !!a && !!a.closest('.runcol'), side: !!a && !!a.closest('.side'), run: !!a && a.classList.contains('run-btn'), composer: !!a && a.matches('.composer textarea'), what: a ? a.tagName + ':' + (a.getAttribute('aria-label') || a.textContent || '').slice(0, 24) : 'none' }; })()");

/** Focus must stay inside `place` over many Tabs and must move: a dialog that swallowed every Tab would pass the first half. */
async function tabStaysIn(page: Page, place: 'column' | 'side', at: string): Promise<void> {
  const visited = new Set<string>();
  for (const chord of ['Tab', 'Shift+Tab']) {
    for (let i = 0; i < 14; i++) {
      await page.press(chord);
      const focus = await focusOf(page);
      ensure(focus[place], `${at}: ${chord} took focus out of the ${place}: ${focus.what}`);
      visited.add(focus.what);
    }
  }
  ensure(visited.size >= 3, `${at}: focus did not move through the dialog: ${[...visited].join(', ')}`);
}

const CRUMB_NAMED = "document.querySelector('.crumb b')?.textContent.length > 0 && !document.querySelector('.crumb b').textContent.includes('New')";

/** The column the person opens and closes again before it would have opened itself. Where it does not dock it is a dialog
 * over the stage and the run button behind it is inert, so Esc closes it there. */
async function dismissal(ctx: Ctx, reduce: boolean, width: number): Promise<void> {
  startSettings(ctx, 'en');
  const { page } = await ctx.launch(twoWrites(ctx));
  await systemMotion(page, reduce);
  await setSize(page, width, 900);
  await selectModel(page, 'Claude Haiku');
  await ask(page, TWO_WRITES);
  await page.waitFor('the conversation to open', CRUMB_NAMED);
  await page.fill(await page.labelled('composer.message'), 'x');
  // Keys keep coming until the question is on screen; the next moment the person opens the column and closes it again.
  const card = css('article .ask').hasText('a.txt');
  for (let i = 0; i < 60; i++) {
    await page.press('ArrowLeft');
    if (await page.isVisible(card)) break;
    await pause(0.25);
  }
  await page.waitVisible(card);
  ensure(!(await page.isVisible(css('.runcol'))), 'the column opened before the user did');
  // One more key starts the 1.5 s wait afresh, so a slow moment cannot let the column open by itself first.
  await page.press('ArrowLeft');
  await runButton(page);
  await page.waitVisible(css('.runcol'));
  if (width >= DOCKS_FROM) await runButton(page);
  else await page.press('Escape');
  await page.waitGone(css('.runcol'));
  // The wait ends here; the question is the one the person has just seen, so the column does not come back.
  await pause(3);
  ensure(!(await page.isVisible(css('.runcol'))), 'the column opened again for a question the user had dismissed');
  ensure(await page.isVisible(css('.run-btn.need')), 'the button should stay amber');
}

/** Presses the chords in the composer every 0.3 s until the question is on screen, then a little longer. */
async function keysUntilTheQuestion(page: Page, chords: string[]): Promise<number> {
  const card = css('article .ask').hasText('a.txt');
  let after = 0;
  for (let turn = 0; turn < 60; turn++) {
    await page.press(chords[turn % chords.length] as string);
    const last = Date.now();
    ensure(!(await page.isVisible(css('.runcol'))), 'the column opened while keys were still coming');
    await pause(0.3);
    if (await page.isVisible(card)) {
      after++;
      // Finish the whole key cycle: its net caret movement must not depend on when the question arrived.
      if (after >= 4 && (turn + 1) % chords.length === 0) return last;
    }
  }
  throw new Error('the question never arrived');
}

export const scenarios: Scenario[] = [
  {
    name: 'the running column opens by itself once for each question, and closing it leaves the button amber',
    async run(ctx) {
      startSettings(ctx, 'en');
      const app = await ctx.launch(twoWrites(ctx));
      const { page } = app;
      await askTwoWrites(page);
      // Not at once: the person has just typed. It comes 1.5 s after the last key.
      const column = css('.runcol');
      await page.waitVisible(column);
      const seen = await shell(page);
      ensure(seen.modal === null, 'a column that opens by itself is not a dialog');
      ensure(!seen.focusIn, 'a column that opens by itself does not take focus');
      await page.waitVisible(css('.runcol .ask').hasText('a.txt'));
      // Docked, the run button gives way to the column's tabs (board 5-15): the Running tab is the amber one.
      await page.waitVisible(css('#dock-tab-running.need'));
      // The row that waits names its vendor, like every other row.
      await page.waitVisible(css('.runcol .ri.need .vm').hasText('Claude'));
      const diagnosis = css('.runcol .run-diagnosis');
      const summary = diagnosis.css('summary').hasText(await page.textOf('run.whyStalled'));
      const reason = diagnosis.css('p').hasText(await page.textOf('run.stallApproval'));
      const needsYou = await page.textOf('run.stallBy.person');
      await page.waitVisible(summary);
      await page.waitGone(reason);
      await page.click(summary);
      await page.waitVisible(reason);
      await page.waitVisible(diagnosis.css('p').hasText(needsYou));
      await page.waitVisible(css('.runcol .ask').hasText('a.txt'));
      await ctx.shot(app, 'running-why-stalled-desktop');
      await page.click(summary);
      await page.waitGone(reason);
      await page.cdp.call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
      await page.waitVisible(summary);
      await page.click(summary);
      await page.waitVisible(reason);
      await page.waitVisible(css('.runcol .ask').hasText('a.txt'));
      await ctx.shot(app, 'running-why-stalled-phone');
      await page.click(summary);
      await page.waitGone(reason);
      await page.cdp.call('Emulation.clearDeviceMetricsOverride');
      // A question with a long path stays inside the reading column and the stage, beside the docked column.
      equal(await page.eval("(() => { const stage = document.querySelector('.main').getBoundingClientRect().right; return [...document.querySelectorAll('article .ask, article .step-line, article .steps-head')].every((e) => e.getBoundingClientRect().right <= stage + 0.5); })()"), true, 'the card and the step rows stay inside the stage');
      await ctx.shot(app, 'running-column-asks');
      // Closing it leaves only the button amber, and the same question does not open it again.
      await page.click(await page.named('button', 'run.close'));
      await page.waitGone(column);
      await pause(2);
      ensure(!(await page.isVisible(column)), 'the column opened again for the same question');
      ensure(await page.isVisible(css('.run-btn.need')), 'the button should stay amber while a question waits');
      const words = await page.textOf('run.needs', undefined, { n: 1 });
      const button = await page.innerText(css('.run-btn'));
      ensure(button.includes(words), `the amber button should say "${words}": "${button}"`);
      // The button brings it back, and the card there answers the question; the card in the thread goes with it.
      await runButton(page);
      await page.waitVisible(column);
      await page.click(css('.runcol .ask').hasText('a.txt').role('button', await page.textOf('ask.allow')).exact());
      await page.waitGone(css('.ask').hasText('a.txt'));
      // The next question is a new one: the column comes by itself again (it was open already, so it stays).
      await page.waitVisible(css('.runcol .ask').hasText('b.txt'));
      await page.click(css('.runcol .ask').hasText('b.txt').role('button', await page.textOf('ask.deny')).exact());
      await page.waitVisible((await page.named('article', 'answer.label')).css('.actions'));
      equal(await page.count(css('.ask')), 0, 'no card should be left');
      // Answered, nothing waits any more: the button is no longer amber.
      await page.waitGone(css('.run-btn.need'));
    },
  },
  {
    name: 'a question that waits when the screen loads shows the amber button at once and opens the column once',
    async run(ctx) {
      startSettings(ctx, 'en');
      const { page } = await ctx.launch(twoWrites(ctx));
      await askTwoWrites(page);
      await page.waitVisible(css('.runcol .ask').hasText('a.txt'));
      await page.reload();
      // Amber at once: the run button, or the Running tab once the column has docked beside the stage (board 5-15).
      await page.waitVisible(css('.run-btn.need, #dock-tab-running.need'));
      await page.waitVisible(css('.runcol .ask').hasText('a.txt'));
      // Closed by the person, it stays closed for the same question.
      await page.click(await page.named('button', 'run.close'));
      await pause(2);
      ensure(!(await page.isVisible(css('.runcol'))), 'the column opened again for the same question');
    },
  },
  {
    name: "over the stage the column opens above the composer without taking focus, and the user's own opening is modal",
    async run(ctx) {
      startSettings(ctx, 'en');
      const app = await ctx.launch(twoWrites(ctx));
      const { page } = app;
      await setSize(page, 1000, 700);
      await askTwoWrites(page);
      const column = css('.work > .runcol');
      await page.waitVisible(column);
      await pause(0.45);
      let seen = await shell(page);
      ensure(seen.modal === null, 'a column that opens by itself is not a dialog at any width');
      ensure(!seen.focusIn, 'it does not take focus');
      ensure(seen.composer && seen.over && seen.composer.b <= seen.over.y + 0.5, `it lies below the composer: ${JSON.stringify(seen.over)}`);
      // Esc closes it only while focus is inside it: the composer has focus, so the column stays.
      await page.click(await page.labelled('composer.message'));
      await page.press('Escape');
      await pause(0.3);
      ensure(await page.isVisible(column), 'Esc closed a column that did not have focus');
      await ctx.shot(app, 'running-column-over');
      // Opened by the person it is a modal dialog: focus moves in, Esc closes it, and focus goes back to the button.
      await runButton(page);
      await page.waitGone(column);
      await runButton(page);
      await page.waitVisible(column);
      seen = await shell(page);
      equal(seen.modal, 'true', 'opened by the user');
      ensure(seen.focusIn, 'focus should be in the column');
      await page.press('Escape');
      await page.waitGone(column);
      equal(await page.eval("document.activeElement === document.querySelector('.run-btn')"), true, 'focus goes back to the button');
      await page.cdp.call('Emulation.clearDeviceMetricsOverride');
    },
  },
  {
    name: 'the column over the stage leaves the greeting\'s composer in reach',
    async run(ctx) {
      startSettings(ctx, 'en');
      const { page } = await ctx.launch(twoWrites(ctx));
      await setSize(page, DOCKS_FROM - 1, 700);
      await askTwoWrites(page);
      // The question is shown by itself, over the stage; then the person starts a new conversation without closing it.
      await page.waitVisible(css('.work > .runcol .ask').hasText('a.txt'));
      await page.press('Control+n');
      await page.waitVisible(await page.named('heading', 'empty.chatTitle'));
      for (const [width, height] of [[DOCKS_FROM - 1, 700], [899, 700], [720, 480]] as const) {
        await setSize(page, width, height);
        await page.waitVisible(css('.work.under .thread.welcome'));
        const at = `${width}x${height}, the greeting with the column over the stage`;
        await pause(0.3);
        checkShell(at, await shell(page), width, false);
        const found = await page.eval<{ apart: boolean; wide: number }>("(() => { const c = document.querySelector('.composer').getBoundingClientRect(); const k = document.querySelector('.work > .runcol').getBoundingClientRect(); return { apart: c.bottom <= k.top + 0.5, wide: c.width }; })()");
        ensure(found.apart, `${at}: the column covers the composer`);
        ensure(found.wide >= 240, `${at}: the composer is only ${found.wide} px wide`);
        // The person can write in it: a click lands in the box, and the column keeps out of the way.
        await page.click(await page.labelled('composer.message'));
        ensure((await focusOf(page)).composer, `${at}: a click on the composer did not focus it`);
      }
      await page.cdp.call('Emulation.clearDeviceMetricsOverride');
    },
  },
  {
    name: 'a modal dialog keeps Tab inside it, Ctrl+N leaves it, a resize moves focus with it, and two dialogs never stack',
    async run(ctx) {
      startSettings(ctx, 'en');
      const { page } = await ctx.launch(twoWrites(ctx));
      await setSize(page, 1000, 700);
      await askTwoWrites(page);
      await page.waitVisible(css('.work > .runcol .ask').hasText('a.txt'));
      // From the keyboard: Ctrl+. closes the column that opened itself, and opens it again as a modal dialog.
      await page.press('Control+.');
      await page.waitGone(css('.runcol'));
      await page.press('Control+.');
      await page.waitVisible(css('.work > .runcol'));
      const inColumn = "!!document.activeElement.closest('.runcol')";
      await page.waitFor('focus to move into the column', inColumn);
      equal(await page.attr(css('.runcol'), 'aria-modal'), 'true', 'the column opened from the keyboard is modal');
      await tabStaysIn(page, 'column', '1000, the running column');
      // The window widens: the column docks and is no dialog, and focus is on its selected tab (board 5-15). Narrowing makes
      // it a dialog again and focus goes in.
      await setSize(page, 1440, 900);
      await page.waitVisible(css('.shell > .runcol'));
      equal(await page.attr(css('.runcol'), 'aria-modal'), null, 'the docked column is no dialog');
      await page.waitFor("focus to go to the docked column's selected tab", "document.activeElement.matches('.shell > .runcol [role=tab][aria-selected=true]')");
      await setSize(page, 1000, 700);
      await page.waitVisible(css('.work > .runcol'));
      await page.waitFor('focus to go into the column', inColumn);
      // Ctrl+N from inside the dialog: the column goes, and the new conversation's composer has focus.
      await page.press('Control+n');
      await page.waitGone(css('.runcol'));
      await page.waitFor('the composer to have focus', "document.activeElement === document.querySelector('.composer textarea')");
      // The sidebar overlay of a narrow window is a dialog too.
      await setSize(page, 720, 480);
      await page.click(await page.named('button', 'side.show'));
      await page.waitVisible(css('.side.shown'));
      await page.waitFor('focus to move into the sidebar', "!!document.activeElement.closest('.side')");
      await tabStaysIn(page, 'side', '720, the sidebar');
      // Two dialogs never stack: Ctrl+. with the sidebar open swaps it for the column, which is whole and not inert.
      await page.press('Control+.');
      await page.waitGone(css('.side.shown'));
      await page.waitVisible(css('.work > .runcol'));
      await page.waitFor('focus to move into the column', inColumn);
      equal(await page.eval("!document.querySelector('.runcol').closest('[inert]')"), true, 'the column is not inert under the sidebar');
      await tabStaysIn(page, 'column', '720, the column that replaced the sidebar');
      await page.press('Escape');
      await page.waitGone(css('.runcol'));
      // The same chord does nothing while Settings is open: it would change a column nobody can see.
      await page.press('Control+,');
      await page.waitGone(css('.shell'));
      await page.press('Control+.');
      await page.press('Escape');
      await page.waitVisible(css('.shell'));
      await pause(0.3);
      ensure(!(await page.isVisible(css('.runcol'))), 'Ctrl+. in Settings opened the column behind it');
      await page.cdp.call('Emulation.clearDeviceMetricsOverride');
    },
  },
  {
    name: 'the column waits for every key, also those that change no text, and opens with the caret where it was',
    async run(ctx) {
      startSettings(ctx, 'en');
      const launch = twoWrites(ctx);
      let recording = readFileSync(launch.recording, 'utf8');
      const permission = recording.indexOf('{"dir":"out","msg":{"type":"control_request"');
      ensure(permission >= 0, 'the tool recording has no permission request');
      recording = `${recording.slice(0, permission)}{"dir":"out","msg":{"faber_hold":true}}\n${recording.slice(permission)}`;
      const held = path.join(ctx.sandbox.dir, 'typing-question.jsonl');
      writeFileSync(held, recording);
      const { page } = await ctx.launch({ ...launch, recording: held });
      await selectModel(page, 'Claude Haiku');
      await ask(page, TWO_WRITES);
      // The title can arrive before the snapshot replaces the welcome composer with the conversation's composer.
      await page.waitVisible(css('.dock .composer textarea'));
      await page.waitEnabled(css('.composer .model-chip'));
      ensure(!(await page.isVisible(css('article .ask'))), 'the question arrived before typing setup was ready');
      ensure(!(await page.isVisible(css('.runcol'))), 'the column opened before typing setup was ready');
      const composer = await page.labelled('composer.message');
      // As in `ask`, establish native input focus on the replacement field before typing through DevTools.
      await page.click(composer);
      await page.fill(composer, 'hello');
      await page.waitFor('the typed text and its caret', "(() => { const f = document.querySelector('.dock .composer textarea'); return document.activeElement === f && f.value === 'hello' && f.selectionStart === 5 && f.selectionEnd === 5; })()");
      await page.press('ArrowLeft');
      await page.press('ArrowLeft');
      const typedAt = Date.now();
      const state = async () => page.on<{ focused: boolean; at: number; end: number; value: string }>(composer, 'attached', 'return { focused: document.activeElement === el, at: el.selectionStart, end: el.selectionEnd, value: el.value };');
      const initial = await state();
      equal(initial.value, 'hello', 'the draft before the snapshot arrives');
      ensure(initial.at === 3 && initial.end === 3, `the initial caret: ${initial.at}-${initial.end}`);
      ensure(Date.now() - typedAt < 1400, 'typing setup exceeded the quiet window before releasing the question');
      // Hold the question until the replacement composer is ready and has received real keys.
      writeFileSync(path.join(ctx.sandbox.state, 'release'), '');
      // Only arrow keys from here on: they change no text, so no `input` event comes.
      const last = await keysUntilTheQuestion(page, ['ArrowLeft', 'ArrowRight']);
      const closedFor = Date.now() - last;
      ensure(closedFor < 1400, `too slow to look: ${closedFor} ms`);
      ensure(!(await page.isVisible(css('.runcol'))), `the column opened ${closedFor} ms after the last key`);
      const before = await state();
      ensure(before.at === 3 && before.end === 3, 'the keys returned the caret to 3 before the column opens');
      await page.waitVisible(css('.runcol .ask').hasText('a.txt'));
      const waited = Date.now() - last;
      ensure(waited >= 1450, `the column opened ${waited} ms after the last key`);
      const now = await state();
      equal(now.focused, true, 'focus is still in the composer');
      ensure(now.at === 3 && now.end === 3, 'the caret has not moved');
      equal(now.value, 'hello', 'the text');
      const seen = await shell(page);
      ensure(seen.modal === null && !seen.focusIn, 'the column that opened by itself is not a dialog and has no focus');
    },
  },
  { name: 'a column opened and closed while it waits for the typing stays closed', run: (ctx) => dismissal(ctx, false, 1440) },
  { name: 'with reduced motion on, a column opened and closed while it waits for the typing stays closed', run: (ctx) => dismissal(ctx, true, 1440) },
  { name: 'in a window too narrow to dock it, a column closed with Esc while it waits for the typing stays closed', run: (ctx) => dismissal(ctx, false, 1000) },
];
