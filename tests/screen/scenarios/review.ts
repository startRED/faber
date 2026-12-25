// Ported from testkit/src/screen/review.rs: measured regressions from the UX review.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Ctx, Opened } from '../driver/app.ts';
import { claudeChat, ensure, noCli, pause, type Scenario, startSettings, systemMotion } from '../driver/helpers.ts';
import { css } from '../driver/page.ts';

const TOGGLES = String.raw`(() => {
      const root = document.querySelector('.main');
      window.__reviewNodes = { live: root.querySelectorAll('*').length, peak: 0, done: false };
      let turns = 0;
      // Docked, the run button gives way to the column's tabs and its close button (board 5-15).
      const toggle = () => document.querySelector('.run-btn') ?? document.querySelector('.dock-close');
      const timer = setInterval(() => {
        toggle().click();
        if (++turns === 60) { clearInterval(timer); setTimeout(() => window.__reviewNodes.done = true, 300); }
      }, 50);
      const sample = () => {
        window.__reviewNodes.peak = Math.max(window.__reviewNodes.peak,
          document.querySelector('.motion-exit')?.shadowRoot?.querySelectorAll('*').length ?? 0);
        if (!window.__reviewNodes.done) requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    })()`;
const RINGS = String.raw`(() => {
      const article = document.querySelector('.col > article.ai:last-child');
      const paragraph = article.querySelector('.md p');
      const link = document.createElement('a'); link.href = 'https://example.test'; link.textContent = 'A reference'; paragraph.prepend(link);
      return [article.querySelector('.actions button'), link].map(el => {
        el.focus();
        const style = getComputedStyle(el); const outset = Math.max(0, parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset));
        const paint = el.closest('.md p') ?? el.closest('.ai'); const edge = paint.getBoundingClientRect(); const rect = el.getBoundingClientRect();
        return { keyboard: el.matches(':focus-visible'), visible: rect.left - outset >= edge.left - 1 && rect.right + outset <= edge.right + 1 && rect.bottom + outset <= edge.bottom + 1 };
      });
    })()`;
const SLIDE = String.raw`new Promise((resolve, reject) => {
          const thread = document.querySelector('.thread');
          const main = document.querySelector('.main');
          const opening = !document.querySelector('.runcol');
          const token = getComputedStyle(main).getPropertyValue(opening ? '--dur-move' : '--dur-exit').trim();
          const configured = parseFloat(token) * (token.endsWith('ms') ? 1 : token.endsWith('s') ? 1000 : 1);
          if (!(configured > 0)) throw new Error('the column timing token must be positive');
          const expected = opening ? Math.min(320, Math.max(150, configured)) : Math.min(250, configured);
          let duration;
          const samples = [];
          const sample = now => {
            const view = thread.getBoundingClientRect();
            let paragraph;
            for (let y = view.top + 10; y < view.bottom - 10 && !paragraph; y += 16) {
              const candidate = document.elementFromPoint(view.left + view.width * .4, y)?.closest('.ai > .md p');
              if (candidate && candidate.firstChild?.nodeType === Node.TEXT_NODE && candidate.firstChild.textContent.startsWith('A ')) paragraph = candidate;
            }
            if (!paragraph) throw new Error('the probe must find an actually painted answer glyph');
            const range = document.createRange(); range.setStart(paragraph.firstChild, 0); range.setEnd(paragraph.firstChild, 1);
            samples.push([now, view.width, range.getBoundingClientRect().width]);
            if (duration === undefined) {
              const slide = [...document.querySelectorAll('.runcol')].flatMap(el => el.getAnimations())
                .find(a => a.effect?.getKeyframes().some(f => f.transform !== undefined && f.transform !== 'none'));
              duration = slide?.effect.getComputedTiming().duration;
            }
          };
          // Docked, the run button gives way to the column's tabs and its close button (board 5-15).
          sample(performance.now()); document.querySelector(opening ? '.run-btn' : '.dock-close').click();
          const started = performance.now();
          const frame = now => { try { sample(now); if (now - started < 400) requestAnimationFrame(frame); else resolve({samples, expected, duration, opening}); } catch (error) { reject(error); } };
          requestAnimationFrame(frame);
        })`;
const LAYOUT = String.raw`new Promise(resolve => {
      const view = window.__reviewLayoutView;
      const fold = document.createElement('div'); fold.className = 'fold';
      fold.innerHTML = '<div class="fold-inner"><div style="height:240px">Project rows</div></div>';
      const details = document.createElement('div'); details.className = 'steps';
      details.innerHTML = '<button class="steps-head" aria-expanded="false">Measured work</button>';
      details.firstChild.onclick = () => { const list = details.querySelector('.steps-list'); if (list) list.remove(); else details.insertAdjacentHTML('beforeend', '<div class="steps-list">' + '<div class="step">Work step</div>'.repeat(200) + '</div>'); };
      const field = document.querySelector('.composer textarea');
      const card = field.closest('.composer');
      const type = (lines) => { field.value = 'line\n'.repeat(lines); field.dispatchEvent(new Event('input', { bubbles: true })); };
      if (view === 'fold') document.querySelector('.side-scroll').append(fold);
      if (view === 'disclosure') {
        const answer = document.querySelector('.col > article.ai:last-child');
        answer.insertBefore(details, answer.querySelector(':scope > .md'));
        details.querySelector('.steps-head').scrollIntoView();
      }
      getComputedStyle(fold).gridTemplateRows;
      // Measure size transitions after fixture insertion and its separate arrival motion have settled.
      setTimeout(async () => {
      const intervals = [], idle = [], costs = [], animated = []; let toggles = 0;
      const elements = [view === 'fold' ? fold : view === 'disclosure' ? details : view === 'composer' ? card : null];
      const measure = (active, cycle) => new Promise(done => {
        let previous = performance.now(), running = 0;
        const start = previous;
        if (active) {
          if (view === 'fold') fold.classList.toggle('open');
          else if (view === 'disclosure') { details.querySelector('.steps-head').click(); if (!!details.querySelector('.steps-list') === (cycle % 2 === 0)) toggles++; }
          else type(8 + cycle);
        }
        const frame = now => {
        const stamp = performance.now();
        (active ? intervals : idle).push(stamp - previous); previous = stamp;
        const begin = performance.now();
        for (const el of elements) el.getBoundingClientRect();
        if (active) costs.push(performance.now() - begin);
        running = Math.max(running, elements.filter(el => el.getAnimations().length > 0).length);
        if (now - start < 280) requestAnimationFrame(frame);
        else { if (active) animated.push(running); done(); }
        };
        requestAnimationFrame(frame);
      });
      // Five fixed cycles give p95 enough samples at 60 Hz; an idle baseline exposes host stalls.
      for (let i = 0; i < 5; i++) await measure(false, i);
      for (let i = 0; i < 5; i++) await measure(true, i);
      fold.remove(); details.remove(); type(0);
      const p95 = values => [...values].sort((a,b) => a-b)[Math.floor(values.length*.95)];
      resolve({view, toggles, frames: intervals.length, animated: Math.min(...animated), expected: elements.length,
        p95: p95(intervals), layout: p95(costs), idle: p95(idle), worst: Math.max(...intervals), idleWorst: Math.max(...idle)});
      }, 300);
    })`;
const PROBE = String.raw`(() => {
        const button = document.createElement('button');
        button.id = 'pointer-probe';
        button.textContent = window.__faberText('tour.skip', {}, 'en');
        button.style.cssText = 'position:fixed;left:20px;top:120px;width:100px;height:40px;z-index:100';
        document.body.append(button);
        const animation = button.animate([{transform:'translateX(0)'}, {transform:'translateX(0)',offset:0.8}, {transform:'translateX(200px)'}], {delay:60,duration:500,fill:'forwards'});
        button.onclick = () => { window.__pointerEvidence = { moving: animation.playState === 'running' }; };
        return true;
    })()`;

async function largeThread(ctx: Ctx, softwareRendering: boolean): Promise<Opened> {
  startSettings(ctx, 'en');
  const id = '5f1c0000-0000-4000-8000-000000000002';
  const block = 'A **complete answer** with explanatory prose, a list and code.\n\n- First result\n- Second result\n\n```js\nconst result = 42;\nconsole.log(result);\n```\n\n';
  const messages = Array.from({ length: 40 }, (_, i) => ({ id: `review-${i}`, role: i % 2 === 0 ? 'user' : 'assistant', text: i % 2 === 0 ? 'A question.' : block.repeat(60), at: 0, status: 'done' }));
  const folder = path.join(ctx.sandbox.data, 'conversations');
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, `${id}.json`), JSON.stringify({ id, title: 'Review stress', area: 'chat', sessions: {}, createdAt: 0, updatedAt: 0, messages }));
  const app = await ctx.launch({ ...claudeChat(), softwareRendering });
  const { page } = app;
  // Hosted desktops can be narrower than the docked-column breakpoint.
  await page.cdp.call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await systemMotion(page, false);
  await page.waitFor('docked viewport with full motion', "innerWidth === 1440 && innerHeight === 900 && document.documentElement.dataset.motion === 'full' && !document.documentElement.classList.contains('resizing')");
  await page.click(css('.list .item').hasText('Review stress'));
  await page.waitVisible(css('article.ai').last());
  await pause(0.4);
  await page.waitFor('the opened conversation stays at the bottom', "(() => { const el = document.querySelector('.thread'); return el.scrollHeight - el.scrollTop - el.clientHeight < 1; })()");
  await pause(0.2);
  return app;
}

type Nodes = { live: number; peak: number; done: boolean };
type Slide = { samples: Array<[number, number, number]>; expected: number; duration: number | undefined; opening: boolean };
type Motion = { view: string; toggles: number; frames: number; animated: number; expected: number; p95: number; layout: number; idle: number; worst: number; idleWorst: number };

export const scenarios: Scenario[] = [
  {
    name: 'pointer respects delayed finite layout motion before clicking',
    async run(ctx) {
      startSettings(ctx, 'en');
      const app = await ctx.launch(noCli());
      const { page } = app;
      await systemMotion(page, false);
      await page.waitVisible(css('.app'));
      await page.eval(PROBE);
      await page.click(css('#pointer-probe'));
      const evidence = await page.eval<{ moving: boolean } | undefined>('window.__pointerEvidence');
      ensure(evidence?.moving === false, `pointer clicked before finite layout motion settled: ${JSON.stringify(evidence)}`);
      await ctx.close(app);
    },
  },
  {
    name: 'review 2: rapid column toggles on a large thread stay below 500 MB without stage clones',
    async run(ctx) {
      const app = await largeThread(ctx, false);
      const { page } = app;
      const before = await ctx.memoryMb(app);
      await page.eval(TOGGLES);
      let peak = before;
      while (!(await page.eval<boolean>('window.__reviewNodes.done'))) {
        peak = Math.max(peak, await ctx.memoryMb(app));
        await pause(0.025);
      }
      const nodes = await page.eval<Nodes>('window.__reviewNodes');
      await pause(0.4);
      const after = await ctx.memoryMb(app);
      ctx.notes.push(`large thread: ${before.toFixed(1)} MB before, ${peak.toFixed(1)} MB peak, ${after.toFixed(1)} MB after; live/exit nodes ${nodes.live}/${nodes.peak}`);
      ensure(peak <= 500, `${before.toFixed(1)} MB before, ${peak.toFixed(1)} MB peak, ${after.toFixed(1)} MB after exceeds 500 MB; nodes ${JSON.stringify(nodes)}`);
      ensure(nodes.peak < 500, `a whole stage was cloned: ${JSON.stringify(nodes)}`);
      ensure(await page.eval<boolean>("!document.querySelector('.motion-exit')"), 'exit surface survived settling');
    },
  },
  {
    name: 'review 12: the running column slides while the stage takes its width in one step',
    async run(ctx) {
      const { page } = await largeThread(ctx, false);
      await page.eval("document.querySelector('.runcol') && document.querySelector('.dock-close').click()");
      await pause(0.4);
      // docs/design/looks.md: the running column slides over its direction's timing token; the stage takes its new width in
      // one step, so the answer is laid out once instead of on every frame, and its text is never stretched.
      for (let turn = 0; turn < 2; turn++) {
        const found = await page.eval<Slide>(SLIDE);
        const { samples: frames, expected, duration } = found;
        ensure(duration === expected, `the running column did not slide over its direction's timing token: ${JSON.stringify(found)}`);
        const [, first, glyph] = frames[0] as [number, number, number];
        const last = (frames.at(-1) as [number, number, number])[1];
        const travel = Math.abs(first - last);
        const intermediate = frames.filter((f) => Math.abs(f[1] - first) > 0.01 && Math.abs(f[1] - last) > 0.01).length;
        ctx.notes.push(`natural toggle: ${frames.length} frames, ${travel.toFixed(1)}px stage change`);
        ensure(travel > 300, `the stage did not make room for the running column: ${JSON.stringify(found)}`);
        ensure(intermediate === 0, `the stage was laid out at in-between widths instead of one step: ${JSON.stringify(found)}`);
        ensure(frames.every((f) => Math.abs(f[2] - glyph) < 0.1), `text is horizontally stretched: ${JSON.stringify(found)}`);
        const intervals = frames.slice(1).map((f, i) => f[0] - (frames[i] as [number, number, number])[0]).sort((a, b) => a - b);
        const p95 = intervals[Math.floor(intervals.length * 0.95)] as number;
        ctx.notes.push(`column p95 frame interval ${p95.toFixed(1)} ms`);
        ensure(p95 < 26, `column motion missed the frame budget: ${p95.toFixed(1)} ms`);
      }
    },
  },
  {
    name: 'review 5: retained layout motion stays within the frame budget on a large thread',
    async run(ctx) {
      const { page } = await largeThread(ctx, true);
      // The greeting's padding and the composer's height used to be animated here. They are not any more: padding and height
      // are layout, so the greeting makes room at once and the composer card opens up by a clip (ui/motion.ts `reveal`).
      for (const view of ['fold', 'disclosure', 'composer']) {
        await page.eval(`window.__reviewLayoutView = '${view}'`);
        const m = await page.eval<Motion>(LAYOUT);
        ctx.notes.push(`${view} layout motion: ${m.frames} frames, p95 ${m.p95} ms, layout ${m.layout} ms, idle p95 ${m.idle} ms; worst ${m.worst}/${m.idleWorst} ms`);
        const seen = JSON.stringify(m);
        if (view === 'disclosure') ensure(m.toggles === 5, `the step group did not open and close: ${seen}`);
        else ensure(m.animated === m.expected, `the size transitions did not run: ${seen}`);
        ensure(m.frames >= 60, `not enough frames: ${seen}`);
        ensure(m.idle < 25, `the idle host missed the frame budget: ${seen}`);
        ensure(m.p95 < 25 && m.layout < 8, `layout animations exceed the frame budget: ${seen}`);
      }
    },
  },
  {
    name: 'review 2: paint containment keeps keyboard focus rings visible',
    async run(ctx) {
      const { page } = await largeThread(ctx, false);
      await page.press('Tab');
      const rows = await page.eval<Array<{ keyboard: boolean; visible: boolean }>>(RINGS);
      ensure(rows.length > 0 && rows.every((row) => row.keyboard), `probe did not use visible keyboard focus: ${JSON.stringify(rows)}`);
      ensure(rows.every((row) => row.visible), `paint containment clips keyboard focus: ${JSON.stringify(rows)}`);
    },
  },
];
