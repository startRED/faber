// Ported from testkit/src/screen/streaming.rs: a long reply streaming into a 320-message conversation.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ask, ensure, pause, type Scenario, selectModel, setSize, startSettings } from '../driver/helpers.ts';
import { css } from '../driver/page.ts';

/** The earlier messages, the rounds of the reply, the pieces of words in each round and the time between two pieces. */
const EARLIER = 320;
const ROUNDS = 24;
const PIECES = 30;
const PIECE_MS = 12;
const BUDGET_MB = 500;
const ASK = 'Stream the long report.';
const SESSION = '5f1c0000-0000-4000-8000-0000000000aa';
const ID = '5f1d0000-0000-4000-8000-0000000000ff';

const out = (msg: object) => ({ dir: 'out', msg });
const event = (event: object) => out({ type: 'stream_event', event, session_id: SESSION, parent_tool_use_id: null });
const said = (type: 'assistant' | 'user', message: object) => out({ type, message, session_id: SESSION, parent_tool_use_id: null });

/** The reply as the CLI would send it: per round, words in pieces, the whole text block, then a command and its result. */
function recording(): object[] {
  const lines: object[] = [
    { dir: 'in', msg: { type: 'user', message: { role: 'user', content: ASK }, parent_tool_use_id: null, session_id: '' } },
    out({ type: 'system', subtype: 'init', session_id: SESSION, model: 'claude-haiku-5-5' }),
  ];
  for (let round = 0; round < ROUNDS; round++) {
    lines.push(event({ type: 'message_start', message: { model: 'claude-haiku-5-5', id: `msg-${round}`, role: 'assistant', content: [] } }));
    lines.push(event({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }));
    let text = '';
    for (let piece = 0; piece < PIECES; piece++) {
      const words = piece + 1 === PIECES ? `step ${round} is clear.\n\n` : `word${piece} of round ${round}, `;
      text += words;
      lines.push(event({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: words } }), out({ faber_pause: PIECE_MS }));
    }
    lines.push(said('assistant', { role: 'assistant', id: `msg-${round}`, content: [{ type: 'text', text }] }));
    if (round + 1 < ROUNDS) {
      const tool = `bash-${round}`;
      lines.push(said('assistant', { role: 'assistant', id: `msg-${round}-tool`, content: [{ type: 'tool_use', id: tool, name: 'Bash', input: { command: `node step-${round}.js` } }] }));
      lines.push(out({ faber_pause: 40 }));
      lines.push(said('user', { role: 'user', content: [{ type: 'tool_result', tool_use_id: tool, content: 'Output line of the step.\n'.repeat(30) }] }));
    }
  }
  lines.push(out({ type: 'result', subtype: 'success', is_error: false, session_id: SESSION, total_cost_usd: 0.001, usage: { input_tokens: 10, output_tokens: 2000 } }));
  return lines;
}

export const scenarios: Scenario[] = [
  {
    name: 'streaming: a long reply into a 320-message conversation, its processor and memory while it streams',
    async run(ctx) {
      startSettings(ctx, 'en');
      const at = 1_790_000_000_000;
      const paragraph = 'Rayleigh scattering sends **short blue wavelengths** in every direction, so the sky looks blue. ';
      const messages = Array.from({ length: EARLIER }, (_, i) => {
        const id = `5f1d${i.toString(16).padStart(4, '0')}-0000-4000-8000-000000000000`;
        if (i % 2 === 0) return { id, role: 'user', text: `Question ${i / 2}: why is the sky blue?`, at: at + i };
        return {
          id, role: 'assistant', text: paragraph.repeat(4), at: at + i, vendor: 'claude', model: 'claude-haiku-5-5', status: 'done',
          tools: [{ id: `seed-${i}`, name: 'Read', input: { file_path: 'notes.md' }, ok: true, output: 'Synthetic bounded output.\n'.repeat(20) }],
        };
      });
      const folder = path.join(ctx.sandbox.data, 'conversations');
      mkdirSync(folder, { recursive: true });
      writeFileSync(path.join(folder, `${ID}.json`), JSON.stringify({ id: ID, title: 'Long stream', area: 'chat', sessions: { claude: SESSION }, createdAt: at, updatedAt: at + EARLIER, messages }));
      const file = path.join(ctx.sandbox.dir, 'streaming.jsonl');
      writeFileSync(file, recording().map((line) => JSON.stringify(line)).join('\n'));
      const app = await ctx.launch({ claude: 'fake', recording: file });
      const { page } = app;
      await setSize(page, 1280, 800);
      await page.click(css('.list .item').hasText('Long stream'));
      await page.waitVisible(css('article.ai').last());
      const loaded = await ctx.screenMemoryMb(app);
      // Main-thread work while it streams: the sum of long tasks (50 ms and over) the page reports.
      await page.eval("(() => { window.__long = { n: 0, ms: 0 }; new PerformanceObserver((list) => { for (const e of list.getEntries()) { window.__long.n++; window.__long.ms += e.duration; } }).observe({ type: 'longtask' }); return true; })()");
      // Auto would send the request to a router process first, which would replay this recording instead of the chat.
      await selectModel(page, 'Claude Haiku');
      const cpuBefore = await ctx.cpuMs(app);
      const started = Date.now();
      await ask(page, ASK);
      let peak = loaded;
      const last = JSON.stringify(`step ${ROUNDS - 1} is clear.`);
      for (;;) {
        peak = Math.max(peak, await ctx.memoryMb(app));
        if (await page.eval<boolean>(`(() => { const a = [...document.querySelectorAll('article.ai')].at(-1); return !!a && a.querySelector('.actions') !== null && a.textContent.includes(${last}); })()`)) break;
        ensure(Date.now() - started < 120_000, 'the long reply did not finish streaming in two minutes');
        await pause(0.25);
      }
      const ms = Date.now() - started;
      const cpu = (await ctx.cpuMs(app)) - cpuBefore;
      peak = Math.max(peak, await ctx.memoryMb(app));
      const long = await page.eval<{ n: number; ms: number }>('window.__long');
      const nodes = await page.eval<number>("[...document.querySelectorAll('article.ai')].at(-1).querySelectorAll('*').length");
      const numbers = `Streaming ${ROUNDS} rounds x ${PIECES} pieces + ${ROUNDS - 1} commands into ${EARLIER} messages: loaded ${loaded.toFixed(1)} MB, sampled peak ${peak.toFixed(1)} MB; ${cpu.toFixed(0)} ms CPU over ${ms} ms (${((cpu / ms) * 100).toFixed(1)}% of one core); main-thread long tasks ${long.n} totalling ${long.ms.toFixed(0)} ms; the reply holds ${nodes} elements`;
      ctx.notes.push(numbers);
      ensure(peak <= BUDGET_MB, `${numbers}; over the ${BUDGET_MB} MB budget`);
      await ctx.close(app);
    },
  },
];
