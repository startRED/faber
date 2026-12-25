// Ported from testkit/src/screen/performance.rs: a reproducible synthetic workload, measured in the hidden app. No timing
// threshold: it establishes a baseline, within the memory budget.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Ctx } from '../driver/app.ts';
import { claudeChat, ensure, type Scenario, setSize, startSettings } from '../driver/helpers.ts';
import { css, type Page } from '../driver/page.ts';

const SAMPLES = 120;
const ID = '5f1c0000-0000-4000-8000-000000000001';
// Two animation frames are a scheduling and layout estimate, not a paint acknowledgement or true INP.
const FRAMES = 'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))';

function seedThousandMessages(ctx: Ctx): string {
  startSettings(ctx, 'en');
  const at = 1_790_000_000_000;
  const paragraph = 'Rayleigh scattering sends **short blue wavelengths** in every direction, so the sky looks blue. ';
  const fence = '```';
  const messages = Array.from({ length: 1000 }, (_, i) => {
    const id = `5f1c${i.toString(16).padStart(4, '0')}-0000-4000-8000-0000000000${(i % 256).toString(16).padStart(2, '0')}`;
    if (i % 2 === 0) return { id, role: 'user', text: `Question ${i / 2}: why is the sky blue?`, at: at + i };
    const text = [paragraph.repeat(6), '- one\n- two', `${fence}js\nconsole.log(${i});\n${fence}`].join('\n\n');
    return {
      id, role: 'assistant', text, at: at + i, vendor: 'claude', model: 'claude-haiku-5-5', status: 'done',
      tools: [{ id: `tool-${i}`, name: 'Read', input: { file_path: 'example.txt' }, ok: true, output: 'Synthetic bounded output.\n'.repeat(40) }],
    };
  });
  const folder = path.join(ctx.sandbox.data, 'conversations');
  mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `${ID}.json`);
  writeFileSync(file, JSON.stringify({ id: ID, title: 'Long one', area: 'chat', sessions: {}, createdAt: at, updatedAt: at, messages }));
  return file;
}

function distribution(values: number[]): string {
  ensure(values.length >= 100 && values.every((v) => Number.isFinite(v) && v >= 0), 'invalid baseline samples');
  values.sort((a, b) => a - b);
  const percentile = (p: number) => values[Math.ceil(values.length * p) - 1]!;
  return `n=${values.length}, p50 ${percentile(0.5).toFixed(2)} ms, p95 ${percentile(0.95).toFixed(2)} ms, max ${values.at(-1)!.toFixed(2)} ms`;
}

async function scroll(page: Page, i: number): Promise<void> {
  const fraction = i % 2 === 0 ? 0.25 : 0.75;
  ensure(await page.eval(`(() => {const el=document.querySelector('.thread'); const before=el.scrollTop; el.scrollTop=(el.scrollHeight-el.clientHeight)*${fraction}; return Math.abs(el.scrollTop-before)>1;})()`),
    'synthetic scroll did not move the thread');
}

export const scenarios: Scenario[] = [
  {
    name: 'performance baseline: input, scroll and resize on a thousand messages within the memory budget',
    async run(ctx) {
      const fixture = readFileSync(seedThousandMessages(ctx));
      ctx.notes.push(`Baseline synthetic fixture SHA-256: ${createHash('sha256').update(fixture).digest('hex')}`);
      const app = await ctx.launch(claudeChat());
      const { page } = app;
      await page.click(css('.list .item').hasText('Long one'));
      await page.waitVisible(css('article.ai').last());
      const drawn = await page.count(css('article.ai'));
      ensure(drawn > 0 && drawn <= 25, `expected bounded initial answers, found ${drawn}`);
      await page.waitVisible(css('article.ai .steps.one').last());
      ensure((await page.count(css('article.ai .step-line[aria-expanded="true"]'))) === 0, "the fixture's tool details should start closed");
      // Exercise the real older-message loader once before measuring a stable scrollable slice.
      await page.on(css('.thread'), 'attached', 'el.scrollTop=0; return {};');
      // A forty-message page arrives over several frames; measure only after all twenty answers are mounted.
      await page.waitFor('complete older-message page', `document.querySelectorAll('article.ai').length===${drawn + 20}`);
      await setSize(page, 1028, 779);
      await page.eval(FRAMES);
      const mounted = await page.count(css('article.ai'));
      ensure(mounted > drawn && mounted <= drawn + 25, `older-message load mounted ${mounted} answers from ${drawn}`);
      ensure((await page.count(css('article.ai .steps.one'))) === mounted, 'mounted answers lost their tool groups');
      const loadedMb = await ctx.memoryMb(app);
      let peakMb = loadedMb;
      const sample = async () => { peakMb = Math.max(peakMb, await ctx.memoryMb(app)); };

      await page.eval(`(() => {
        const input=document.querySelector('.composer textarea');
        if (!input) throw Error('missing composer');
        input.focus();
        window.__baseline={samples:[],trusted:0,target:input};
        input.addEventListener('input', event => {
          const started=performance.now();
          if (event.isTrusted) window.__baseline.trusted++;
          requestAnimationFrame(() => requestAnimationFrame(() => window.__baseline.samples.push(performance.now()-started)));
        });
        return true;
      })()`);
      for (let i = 0; i < SAMPLES; i++) {
        await page.cdp.insertText('a');
        await page.waitFor('native input frame sample', `window.__baseline.samples.length===${i + 1}`);
      }
      const input = await page.eval<{ values: number[]; trusted: number; value: string }>("({values:window.__baseline.samples,trusted:window.__baseline.trusted,value:document.querySelector('.composer textarea').value})");
      ensure(input.trusted === SAMPLES && input.value === 'a'.repeat(SAMPLES), 'native typing did not reach the composer exactly once per sample');
      ctx.notes.push(`Baseline native CDP insertText input event to two rAF (not INP): ${distribution(input.values)}`);
      await sample();

      for (const operation of ['synthetic scrollTop', 'CDP viewport resize']) {
        const samples: number[] = [];
        for (let i = 0; i < SAMPLES; i++) {
          const started = performance.now();
          if (operation === 'synthetic scrollTop') await scroll(page, i);
          else {
            const width = i % 2 === 0 ? 720 : 1028;
            await setSize(page, width, 779);
            ensure((await page.eval('innerWidth')) === width, 'viewport did not resize');
          }
          await page.eval(FRAMES);
          samples.push(performance.now() - started);
          if (i % 20 === 0) await sample();
        }
        ctx.notes.push(`Baseline ${operation} round trip + two rAF (includes driver overhead): ${distribution(samples)}`);
      }

      // Matched fixed windows include process sampling outside their wall-clock intervals.
      const idleBefore = await ctx.cpuMs(app);
      const idleStarted = performance.now();
      await page.eval('new Promise(resolve=>setTimeout(resolve,5000))');
      const idleWall = performance.now() - idleStarted;
      const idleCpu = (await ctx.cpuMs(app)) - idleBefore;
      const activeBefore = await ctx.cpuMs(app);
      const activeStarted = performance.now();
      let actions = 0;
      while (performance.now() - activeStarted < 5000) {
        if (actions % 2 === 0) await page.press('Backspace');
        else await page.cdp.insertText('a');
        await scroll(page, actions);
        await setSize(page, actions % 2 === 0 ? 720 : 1028, 779);
        await page.eval(FRAMES);
        actions++;
      }
      const activeWall = performance.now() - activeStarted;
      const activeCpu = (await ctx.cpuMs(app)) - activeBefore;
      const final = await page.eval<{ trusted: number; value: string }>("({trusted:window.__baseline.trusted,value:document.querySelector('.composer textarea').value})");
      ensure(final.trusted === SAMPLES + actions && final.value === 'a'.repeat(SAMPLES - (actions % 2)), 'active native edits did not reach the composer exactly once per cycle');
      await sample();
      const groups = await page.count(css('article.ai .steps.one'));
      ensure(groups > 0 && groups <= mounted && (await page.count(css('article.ai .step-line[aria-expanded="true"]'))) === 0, `expected bounded tool rows with closed details, found ${groups}`);
      ensure(actions > 0 && [loadedMb, peakMb, idleWall, idleCpu, activeWall, activeCpu].every((v) => Number.isFinite(v) && v >= 0), 'invalid baseline resource measurement');
      ctx.notes.push(`Baseline synthetic 1000 messages, 500 tools with closed details x 40 output lines: whole app loaded ${loadedMb.toFixed(1)} MB, sampled peak ${peakMb.toFixed(1)} MB; matched 5 s windows: idle ${idleCpu.toFixed(0)} ms CPU over ${idleWall.toFixed(0)} ms (${(idleCpu / idleWall * 100).toFixed(1)}% one core), active ${activeCpu.toFixed(0)} ms CPU over ${activeWall.toFixed(0)} ms (${(activeCpu / activeWall * 100).toFixed(1)}% one core), ${actions} input/scroll/resize cycles; one workload, no optimization claim`);
      ensure(peakMb <= 500, `baseline sampled peak ${peakMb.toFixed(1)} MB exceeds 500 MB`);
    },
  },
];
