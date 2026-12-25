// Ported from testkit/src/screen/app.rs: visual answers keep no frame once closed, and give their memory back.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Ctx, Opened } from '../driver/app.ts';
import { claudeChat, ensure, equal, noCli, pause, type Scenario, setSize, startSettings } from '../driver/helpers.ts';
import { css } from '../driver/page.ts';
import { type Proc, same } from '../driver/processes.ts';

const BUDGET_MB = 500;
/** How much the second narrow cycle may retain over the first. Twenty runs on a Windows 11 PC grew 0.6 to 6.0 MB.
 * A steady leak under 8 MB per reopening can pass; more cycles would catch it at a few minutes per run. */
const CYCLE_GROWTH_MB = 8;

/** The largest of three readings of the app and its renderers, held to the budget. */
async function measure(ctx: Ctx, app: Opened, what: string): Promise<number> {
  const samples: number[] = [];
  for (let i = 0; i < 3; i++) samples.push(await ctx.screenMemoryMb(app));
  const most = Math.max(...samples);
  const shown = samples.map((mb) => mb.toFixed(1)).join(', ');
  ctx.notes.push(`${what}: ${shown} MB [${await ctx.memoryParts(app)}]`);
  ensure(most <= BUDGET_MB, `${what}: ${shown} MB; limit ${BUDGET_MB} MB`);
  return most;
}

/** After a view closes: its frame can be collected, no new browser process stays, and the memory is back near `baseline`. */
async function framesCollected(ctx: Ctx, app: Opened, baseline: number, marginMb: number, before: Proc[], what: string): Promise<number> {
  const { page } = app;
  const started = Date.now();
  let closed = 0;
  let retained: unknown[] = [];
  let extra: number[] = [];
  for (;;) {
    await page.cdp.call('HeapProfiler.collectGarbage');
    const seconds = () => (Date.now() - started) / 1000;
    closed = await measure(ctx, app, `${what} +${seconds().toFixed(1)}s`);
    extra = (await ctx.processTree(app)).filter((row) => /^(msedgewebview2|electron)/i.test(row.name) && !before.some((old) => same(old, row))).map((row) => row.pid);
    retained = await page.eval('window.__visualFrames.flatMap((ref,i)=>{const frame=ref.deref();return frame?[{i,connected:frame.isConnected,srcdocBytes:frame.srcdoc.length,urlBytes:frame.src.length}]:[]})');
    ctx.notes.push(`${what}: extra processes ${JSON.stringify(extra)}; remaining frame references: ${JSON.stringify(retained)}`);
    if ((seconds() >= 2 && closed <= baseline + marginMb && retained.length === 0 && extra.length === 0) || seconds() >= 15) break;
    await pause(1);
  }
  const numbers = `${what}: ${closed.toFixed(1)} MB, baseline ${baseline.toFixed(1)} MB, retained difference ${(closed - baseline).toFixed(1)} MB, margin ${marginMb.toFixed(1)} MB; remaining frame references: ${JSON.stringify(retained)}`;
  ctx.notes.push(numbers);
  ensure(extra.length === 0, `${numbers}; extra processes still alive: ${extra.join(', ')}`);
  ensure(retained.length === 0, `${numbers}; retired frames must be collectible`);
  ensure(closed <= baseline + marginMb, `${numbers}; exceeds the post-close margin after collection`);
  return closed;
}

/** The processor of one core, in percent, over a pause. */
async function idleCpu(ctx: Ctx, app: Opened, seconds: number): Promise<number> {
  const before = await ctx.cpuMs(app);
  const started = Date.now();
  await pause(seconds);
  return (((await ctx.cpuMs(app)) - before) / (Date.now() - started)) * 100;
}

const ready = (event: string) => `document.addEventListener('load',function ready(e){if(e.target instanceof HTMLIFrameElement && e.target.matches('.visual-frame')){document.removeEventListener('load',ready,true);document.body.dataset.${event}='yes';}},true)`;
const OPEN_NEWEST = "[...document.querySelectorAll('.visual-card .visual-open')].at(-1).click();document.querySelector('.visual-expand').click()";

function seed(ctx: Ctx, id: string, title: string, messages: object[]): void {
  const folder = path.join(ctx.sandbox.data, 'conversations');
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, `${id}.json`), JSON.stringify({ id, title, area: 'chat', sessions: {}, createdAt: 1, updatedAt: 2, messages }));
}

/** A page that reports, to its parent only, the focus, input, clicks and context menu it gets. */
const REPORTING = `<input style="position:fixed;inset:0;width:100%;height:100%;box-sizing:border-box" aria-label="Visual input"><script>
  const input=document.querySelector('input');
  const counter=document.querySelector('button');
  document.addEventListener('focusin',e=>parent.postMessage({visualTestFocus:document.body.dataset.version+':'+e.target.tagName},'*'));
  counter.addEventListener('click',()=>setTimeout(()=>parent.postMessage({visualTestCounter:counter.textContent,version:document.body.dataset.version},'*'),0));
  input.addEventListener('input',()=>parent.postMessage({visualTestInput:input.value,version:document.body.dataset.version,focused:document.activeElement===input},'*'));
  addEventListener('contextmenu',e=>parent.postMessage({visualTestMenu:e.defaultPrevented,trusted:e.isTrusted},'*'));
  parent.postMessage({visualTestReady:document.body.dataset.version},'*');
</script></body>`;
const LISTEN = "window.addEventListener('message',e=>{if(e.source!==document.querySelector('.visual-frame')?.contentWindow)return; if(e.data?.visualTestReady)document.body.dataset.visualReadyVersion=e.data.visualTestReady; if(e.data?.visualTestFocus)document.body.dataset.visualFocused=e.data.visualTestFocus; if(e.data?.visualTestCounter)document.body.dataset.visualCounter=e.data.version+':'+e.data.visualTestCounter; if(e.data?.visualTestInput && e.data.focused)document.body.dataset.visualTyped=e.data.version+':'+e.data.visualTestInput; if(e.data?.visualTestMenu===true && e.data.trusted)document.body.dataset.visualMenuBlocked='yes';})";

export const scenarios: Scenario[] = [
  {
    name: 'visual answers: pane memory before opening, while open and after closing',
    async run(ctx) {
      startSettings(ctx, 'en');
      seed(ctx, 'visual-pane-memory', 'Visual pane memory', [
        { id: 'visual-page', role: 'assistant', vendor: 'claude', at: 1, status: 'done', text: '```html\n<title>Memory chart</title><h1>Memory chart</h1><svg viewBox="0 0 300 160"><rect x="20" y="20" width="80" height="120" fill="teal"/></svg>\n```' },
        { id: 'visual-mermaid', role: 'assistant', vendor: 'claude', at: 2, status: 'done', text: '```mermaid\nflowchart LR\nA[Memory sample] --> B[Renderer released]\n```' },
      ]);
      const app = await ctx.launch(noCli());
      const { page } = app;
      await page.click(css('.list .item').hasText('Visual pane memory'));
      await page.waitCount(css('.visual-card'), 2);
      equal(await page.count(css('iframe')), 0, 'a closed visual pane keeps no frame');
      await page.cdp.call('HeapProfiler.collectGarbage');
      await pause(0.5);
      const before = await ctx.processTree(app);
      const baseline = await measure(ctx, app, 'visual answer before opening');
      // Wait for the opaque frame's real load in its parent, without reading across the sandbox boundary.
      await page.eval(ready('visualMemoryReady'));
      await page.click(css('.visual-card').hasText('Memory chart').css('.visual-open'));
      await page.waitCount(css('.visual-frame'), 1);
      await page.waitFor('the visual page to finish loading', "document.body.dataset.visualMemoryReady==='yes'");
      await page.eval("window.__visualFrames=[new WeakRef(document.querySelector('.visual-frame'))];void 0");
      await measure(ctx, app, 'visual answer inline preview');
      ctx.notes.push(`visual answer inline preview: idle processor of one core ${(await idleCpu(ctx, app, 2)).toFixed(1)}%`);
      equal(await page.count(css('#running')), 0, 'previewing keeps the conversation open');
      await ctx.shot(app, 'visual-answer-inline-preview');
      await page.eval(`delete document.body.dataset.visualMemoryReady;${ready('visualMemoryReady')}`);
      await page.click(css('.visual-expand'));
      await page.waitCount(css('.visual-frame'), 1);
      await page.waitFor('the expanded visual page to finish loading', "document.body.dataset.visualMemoryReady==='yes'");
      await page.eval("window.__visualFrames.push(new WeakRef(document.querySelector('.visual-frame')));void 0");
      await measure(ctx, app, 'visual answer while open');
      await page.click(await page.named('button', 'run.close'));
      await page.waitCount(css('.visual-pane'), 0);
      equal(await page.count(css('iframe')), 0, 'closing the visual pane removes its frame');
      await framesCollected(ctx, app, baseline, 15, before, 'visual answer after closing');
      ensure(process.env.FABER_LIVE_CDN !== '1', 'the Mermaid Live part (real CDN) is not ported');
      ctx.notes.push('Mermaid Live not measured');
    },
  },
  {
    name: 'visual answers: one open frame stays within the memory budget while switching versions and after closing',
    async run(ctx) {
      startSettings(ctx, 'en');
      seed(ctx, 'visual-budget', 'Visual memory', [1, 2].map((version) => ({
        id: `visual-${version}`, role: 'assistant', at: version, vendor: 'claude', model: 'claude-haiku-5-5', status: 'done',
        text: `\`\`\`html\n<!doctype html><html><head><title>Budget chart</title></head><body data-version="${version}"><h1>Budget chart</h1><svg viewBox="0 0 300 160"><rect x="20" y="20" width="80" height="${version * 50}" fill="teal"/></svg><button onclick="this.textContent=Number(this.textContent)+1">0</button></body></html>\n\`\`\``.replace('</body>', () => REPORTING),
      })));
      const app = await ctx.launch(claudeChat());
      const { page } = app;
      await page.click(css('.list .item').hasText('Visual memory'));
      await page.waitCount(css('.visual-card'), 2);
      equal(await page.count(css('iframe')), 0, 'closed visual answers keep no frame alive');
      await page.cdp.call('HeapProfiler.collectGarbage');
      await pause(0.5);
      const before = await ctx.processTree(app);
      const baseline = await measure(ctx, app, 'visual versions before opening');
      const idle = await idleCpu(ctx, app, 2);
      await page.eval(LISTEN);
      await page.eval("window.__visualLoads=0;document.addEventListener('load',e=>{if(e.target===document.querySelector('.visual-frame'))window.__visualLoads++;},true)");
      // Choose the interactive view in one turn so a transient thumbnail cannot change the load counters.
      await page.eval(OPEN_NEWEST);
      await page.waitVisible(css('.visual-pane'));
      await page.waitCount(css('.visual-frame'), 1);
      await page.waitFor('the first visual version to load', 'window.__visualLoads===1');
      const history = await page.eval('history.length');
      await page.eval("window.__visualFrames=[new WeakRef(document.querySelector('.visual-frame'))];void 0");
      const openCpu = await idleCpu(ctx, app, 2);
      const opened = await measure(ctx, app, 'visual versions while open');
      let peak = Math.max(opened, baseline);
      const cpuBefore = await ctx.cpuMs(app);
      const switching = Date.now();
      let loads = 1;
      const loaded = (version: number, what: string) => page.waitFor(what, `window.__visualLoads===${loads} && document.body.dataset.visualReadyVersion==='${version}'`);
      for (let i = 0; i < 10; i++) {
        for (const [control, version] of [['.visual-prev', 1], ['.visual-next', 2]] as const) {
          loads++;
          await page.click(css(control));
          await loaded(version, 'the chosen visual version to load in the same frame');
          equal(await page.eval('history.length'), history, 'version switches replace their browser history entry');
          equal(await page.count(css('iframe')), 1, 'switching versions keeps only one frame mounted');
          equal(await page.eval("document.querySelector('.visual-frame')===window.__visualFrames[0].deref()"), true, 'every version reuses the original frame');
          peak = Math.max(peak, await measure(ctx, app, `visual version switch ${loads - 1} to ${version}`));
        }
      }
      const switchMs = Date.now() - switching;
      const switchCpu = (await ctx.cpuMs(app)) - cpuBefore;
      const close = await page.named('button', 'run.close');
      await page.click(close);
      await page.waitCount(css('.visual-pane'), 0);
      equal(await page.count(css('iframe')), 0, 'closing the visual answer removes its frame');
      const numbers = `visual answers: before ${baseline.toFixed(1)} MB, open ${opened.toFixed(1)} MB, sampled peak ${peak.toFixed(1)} MB; processor of one core idle ${idle.toFixed(1)}%, open ${openCpu.toFixed(1)}%; twenty version switches ${switchCpu.toFixed(0)} ms CPU over ${switchMs} ms`;
      ctx.notes.push(numbers);
      // One-time browser cache warm-up: CI +5..+7 MB, the owner's PC +14.9 MB; allow 25 MB over the cold baseline.
      const closed = await framesCollected(ctx, app, baseline, 25, before, 'visual versions after closing');
      // Real browser input must cross the opaque frame, including the modal pane at the minimum window width.
      await setSize(page, 720, 600);
      await page.cdp.call('HeapProfiler.collectGarbage');
      const resized = await measure(ctx, app, 'visual versions closed after resize to 720 px');
      ctx.notes.push(`visual resize-only delta before reopening: ${(resized - closed).toFixed(1)} MB`);
      peak = Math.max(peak, resized);
      equal(await page.count(css('iframe')), 0, 'the narrow baseline has no open visual frame');
      let previous = resized;
      const forget = 'delete document.body.dataset.visualReadyVersion;delete document.body.dataset.visualFocused;delete document.body.dataset.visualCounter;delete document.body.dataset.visualTyped';
      for (const cycle of [1, 2]) {
        await page.eval(`${forget};delete document.body.dataset.visualMenuBlocked`);
        await page.eval(OPEN_NEWEST);
        await page.waitVisible(css('.visual-frame'));
        await page.eval("window.__visualFrames.push(new WeakRef(document.querySelector('.visual-frame')));void 0");
        // Visible belongs to the outer iframe, not its asynchronous document or that document's input listeners.
        loads++;
        await loaded(2, 'the reopened visual document to load and install its input handlers');
        equal(await page.eval("document.querySelector('#running').getAttribute('aria-modal')"), 'true', 'the 720 px pane is modal');
        await page.click(css('.visual-frame'));
        await page.waitFor('the reopened page input to receive real mouse focus', "document.body.dataset.visualFocused==='2:INPUT'");
        await page.eval(forget);
        await page.pressOn(css('.visual-prev'), 'ArrowLeft');
        loads++;
        await loaded(1, 'the keyboard-selected version to load its own input handlers');
        equal(await page.eval("document.querySelector('.visual-frame')===window.__visualFrames.at(-1).deref()"), true, 'the keyboard version switch reuses the reopened frame');
        // Repeat the switches on the warmed browser so the margins below also bound retention per switch.
        for (let i = 0; i < 10; i++) {
          for (const [control, version] of [['.visual-next', 2], ['.visual-prev', 1]] as const) {
            loads++;
            await page.click(css(control));
            await loaded(version, 'the warmed visual version to load in the same frame');
          }
        }
        equal(await page.count(css('iframe')), 1, 'the warmed switches keep only one frame mounted');
        await page.pressOn(css('.visual-next'), 'Tab');
        // The page's counter precedes its input in DOM order, even though the input covers it.
        await page.waitFor('Tab to enter the new version at its first control', "document.body.dataset.visualFocused==='1:BUTTON'");
        await page.press('Enter');
        await page.waitFor("Enter to activate the new version's counter", "document.body.dataset.visualCounter==='1:1'");
        await page.press('Tab');
        await page.waitFor("the next Tab to reach the new version's input", "document.body.dataset.visualFocused==='1:INPUT'");
        await page.press('Space');
        await page.waitFor('the new document to receive the Space key as text', "document.body.dataset.visualTyped==='1: '");
        // A press on a page that came by a version switch keeps the keyboard there (`ui/frame-focus.ts`).
        await page.eval("document.querySelector('.visual-next').focus()");
        await page.click(css('.visual-frame'));
        await pause(0.4);
        equal(await page.eval("document.activeElement===document.querySelector('.visual-frame')"), true, 'the pressed page keeps the keyboard');
        await page.eval('delete document.body.dataset.visualMenuBlocked');
        await page.rightClick(css('.visual-frame'));
        await page.waitFor('the real native context menu to be canceled inside the visual frame', "document.body.dataset.visualMenuBlocked==='yes'");
        await page.press('Escape');
        await page.waitCount(css('.visual-pane'), 0);
        equal(await page.count(css('iframe')), 0, 'Escape from the page input removes the frame at 720 px');
        // The first narrow reopening pays a one-time cost inside the 25 MB cap over the cold reading; a leak grows every
        // cycle, so the second is judged only on its own growth.
        const margin = cycle === 1 ? baseline + 25 - previous : CYCLE_GROWTH_MB;
        previous = await framesCollected(ctx, app, previous, margin, before, `visual answer after Escape at 720 px cycle ${cycle}`);
        peak = Math.max(peak, previous);
      }
      ensure(peak <= BUDGET_MB && closed <= BUDGET_MB, `${numbers}; over the ${BUDGET_MB} MB budget`);
    },
  },
];
