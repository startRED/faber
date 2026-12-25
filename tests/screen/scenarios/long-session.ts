// Ported from testkit/src/screen/long_session.rs (R461): twelve big conversations opened in turn must not stay in memory.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Opened } from '../driver/app.ts';
import { ensure, noCli, pause, type Scenario, setSize } from '../driver/helpers.ts';
import { css } from '../driver/page.ts';

/** Conversations opened in turn, and the tool calls of each reply: about 5.6 MB of JSON per conversation. */
const BIG = 12;
const TOOLS = 35;
/** What the app may keep after the big ones close: the screen's caches and the allocator's slack, not the conversations. */
const GROWTH_MB = 60;

/** A finished Chat conversation of 30 turns, each reply with `tools` calls as large as the engine keeps them. */
function big(i: number, tools: number): Record<string, unknown> {
  const output = 'Output line of a long command run by the agent.\n'.repeat(80);
  const input = 'echo a long command the agent wrote; '.repeat(40);
  const messages = Array.from({ length: 60 }, (_, m) => {
    const id = `long-${i}-${m}`;
    if (m % 2 === 0) return { id, role: 'user', at: m, text: `Step ${m} of the long task.` };
    const calls = Array.from({ length: tools }, (__, t) => ({ id: `${id}-t${t}`, name: 'Bash', input: { command: input }, ok: true, output }));
    return { id, role: 'assistant', at: m, status: 'done', text: `Done with step ${m} of task ${i}.`, tools: calls };
  });
  const two = String(i).padStart(2, '0');
  return { id: `long-${two}`, title: `Long task ${two}`, area: 'chat', createdAt: 1, updatedAt: 10 + i, sessions: {}, queued: [], messages };
}

export const scenarios: Scenario[] = [
  {
    name: 'long session: twelve big conversations opened in turn leave the memory where it started',
    async run(ctx) {
      ctx.writeSettings({ language: 'en', setup: 'done', tutorialDone: true, appearance: { base: 'sala', motion: 'none', effects: { ambient: false, texture: false, glow: false } } });
      const folder = path.join(ctx.sandbox.data, 'conversations');
      mkdirSync(folder, { recursive: true });
      writeFileSync(path.join(folder, 'small.json'), JSON.stringify({ ...big(99, 0), id: 'small', title: 'A small conversation', updatedAt: 1 }));
      for (let i = 0; i < BIG; i++) writeFileSync(path.join(folder, `long-${String(i).padStart(2, '0')}.json`), JSON.stringify(big(i, TOOLS)));

      const app = await ctx.launch(noCli());
      const { page } = app;
      await setSize(page, 1280, 800);
      // The last reply names its conversation, so each wait ends only once that conversation is drawn.
      const open = async (on: Opened, title: string, i: number) => {
        await on.page.click(css('.crow .item').hasText(title));
        await on.page.waitVisible(css('[data-message-index="59"]').hasText(`Done with step 59 of task ${i}.`));
      };
      await open(app, 'A small conversation', 99);
      const baseline = await ctx.screenMemoryMb(app);
      const heap = async () => ((await page.cdp.call('Runtime.getHeapUsage')).usedSize as number) / 1_048_576;
      const heapStart = await heap();
      const atStart = await ctx.memoryParts(app);
      let peak = baseline;
      const cpuBefore = await ctx.cpuMs(app);
      const started = Date.now();
      for (let i = 0; i < BIG; i++) {
        await open(app, `Long task ${String(i).padStart(2, '0')}`, i);
        peak = Math.max(peak, await ctx.memoryMb(app));
        ensure(peak <= 500, `opening big conversation ${i} reached ${peak.toFixed(1)} MB, above the 500 MB limit (R630)`);
      }
      const cpu = (await ctx.cpuMs(app)) - cpuBefore;
      const walk = Date.now() - started;
      await open(app, 'A small conversation', 99);
      // The screen frees the big thread when it collects. The engine gives back what it read once V8 finds it idle, about 35 s later:
      // what is still there after that really stayed.
      let after = Number.MAX_VALUE;
      for (const deadline = Date.now() + 45_000; Date.now() < deadline; await pause(0.5)) {
        await page.cdp.call('HeapProfiler.collectGarbage');
        after = Math.min(after, await ctx.memoryMb(app));
        // Read on until there is room to spare: a reading just under the limit would say nothing of how far it goes down.
        if (after - baseline <= GROWTH_MB * 0.9) break;
      }
      const atEnd = await ctx.memoryParts(app);
      const heapEnd = await heap();
      ctx.notes.push(`long session: processes at the start [${atStart}], at the end [${atEnd}]`);
      ctx.notes.push(`long session: baseline ${baseline.toFixed(1)} MB, peak ${peak.toFixed(1)} MB, after ${after.toFixed(1)} MB, ${walk} ms, ${cpu.toFixed(0)} ms processor`);
      ensure(after - baseline <= GROWTH_MB, `back on a small conversation the app kept ${(after - baseline).toFixed(1)} MB more than at the start (limit ${GROWTH_MB} MB): the big ones stayed in memory (at the start: ${atStart}, JS heap ${heapStart.toFixed(1)}; at the end: ${atEnd}, JS heap ${heapEnd.toFixed(1)})`);
    },
  },
];
