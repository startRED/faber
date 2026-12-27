// Ported from testkit/src/screen/reply_media.rs: media in a reply play, release once scrolled away or left, and stay within
// the memory budget, measured against a control of the same height with no media.
import { copyFileSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { type Ctx, fixtures, type Opened } from '../driver/app.ts';
import { resize } from '../driver/elements.ts';
import { claudeChat, ensure, equal, eventually, noCli, pause, startSettings, type Scenario } from '../driver/helpers.ts';
import { css, type Page } from '../driver/page.ts';
import { processes, tree, withRoles } from '../driver/processes.ts';
import { freePort, openSpawned, stop } from '../driver/spawn.ts';

const CYCLES = 20;
const WARM_CYCLES = 3;
const CONTROL_HEIGHTS = `(() => {
  const cells = [...document.querySelectorAll('.md td')];
  return cells.map(cell => cell.getAttribute('height')).join() === '240,240,420,65'
    && cells.every(cell => Math.round(cell.getBoundingClientRect().height) >= Number(cell.getAttribute('height')));
})()`;
const MEDIA_NODES = '.reply-media-shell :is(img, video, audio)';
// Chromium can report the previous URL in currentSrc after load() resets the detached player, so what is checked is that
// the old resource has no loaded data and there is no active load or playback.
const RELEASED = `window.__s5Media.length === 4 && window.__s5Media.every(el =>
  !el.hasAttribute('src') && (el.tagName === 'IMG' ? !el.currentSrc :
    el.paused && el.readyState === HTMLMediaElement.HAVE_NOTHING && el.networkState !== HTMLMediaElement.NETWORK_LOADING))`;
const MEDIA_STATE = `JSON.stringify(window.__s5Media.map(el => ({tag:el.tagName, connected:el.isConnected,
  src:el.getAttribute('src'), currentSrc:el.currentSrc, paused:el.paused, readyState:el.readyState, networkState:el.networkState})))`;
const AT_TAIL = `(() => {
  const t = document.querySelector('.thread');
  return t.scrollTop > 1000 && t.scrollHeight - t.scrollTop - t.clientHeight < 2;
})()`;

/** A path refused by an open lease gives a probe that cannot create grants while close is in flight. */
const leaseProbe = (id: string) => `window.__faberInvoke('media_grant', {id:${JSON.stringify(id)}, path:'../clip.mp4'}).then(() => 'allowed', err => err.key ?? err)`;

function seed(folder: string, work: string, id: string, words: string): void {
  for (const [name, title, text] of [[id, 'Reply playback', words], ['reply-away', 'Another conversation', 'No media here.']]) {
    writeFileSync(path.join(folder, `${name}.json`), JSON.stringify({
      id: name, title, area: 'chat', sessions: {}, workingFolder: work, createdAt: 1, updatedAt: 2,
      messages: [{ id: 'answer', role: 'assistant', text, at: 2, status: 'done' }],
    }));
  }
}

type Sample = { private: number; gpu: number; heap: number };
type Dom = [documents: number, nodes: number, listeners: number];
type Measured = { samples: Sample[]; midpoint: Dom; final: Dom };

/** The process Chromium draws with, asked of the browser itself. */
async function gpuPid(port: number): Promise<number> {
  const { webSocketDebuggerUrl } = (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()) as { webSocketDebuggerUrl: string };
  const socket = new WebSocket(webSocketDebuggerUrl);
  try {
    await new Promise<void>((resolve, reject) => {
      socket.onopen = () => resolve();
      socket.onerror = () => reject(new Error('the DevTools socket refused the connection'));
    });
    const answer = new Promise<{ processInfo: Array<{ type: string; id: number }> }>((resolve) => {
      socket.onmessage = ({ data }) => resolve((JSON.parse(String(data)) as { result: { processInfo: Array<{ type: string; id: number }> } }).result);
    });
    socket.send(JSON.stringify({ id: 1, method: 'SystemInfo.getProcessInfo' }));
    const gpu = (await answer).processInfo.find((row) => row.type.toLowerCase() === 'gpu');
    ensure(gpu, 'missing GPU process in the fixture browser');
    return gpu.id;
  } finally {
    socket.close();
  }
}

type App = { page: Page; port: number; pid: number; inspect: number };
const sample = async (app: App) => withRoles(tree(await processes(), app.pid));
const totalMb = async (app: App) => (await sample(app)).reduce((sum, p) => sum + p.privateMb, 0);
const cpuMs = async (app: App) => (await sample(app)).reduce((sum, p) => sum + p.cpuMs, 0);

async function underCap(app: App, what: string): Promise<number> {
  const now = await sample(app);
  const mb = now.reduce((sum, p) => sum + p.privateMb, 0);
  ensure(now.some((p) => p.renderer) && mb <= 500, `${what}: ${mb.toFixed(1)} MiB (cap 500 MiB, with the renderer in the sample)`);
  return mb;
}

async function settledDom(page: Page): Promise<Dom> {
  let previous = '';
  for (let i = 0; i < 5; i++) {
    await page.cdp.call('HeapProfiler.collectGarbage');
    const dom = (await page.cdp.call('Memory.getDOMCounters')) as { documents: number; nodes: number; jsEventListeners: number };
    const counts: Dom = [dom.documents, dom.nodes, dom.jsEventListeners];
    if (previous === counts.join()) return counts;
    previous = counts.join();
  }
  throw new Error(`closed DOM did not stabilize after five collections; last counts ${previous}`);
}

/** One command to the Node inspector that listens on `port`. */
async function inspector(port: number, method: string, params: Record<string, unknown> = {}): Promise<void> {
  const [target] = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Array<{ webSocketDebuggerUrl: string }>;
  ensure(target, `nothing to inspect on ${port}`);
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  try {
    await new Promise<void>((resolve, reject) => {
      socket.onopen = () => resolve();
      socket.onerror = () => reject(new Error(`the inspector on ${port} refused the connection`));
    });
    const answer = new Promise<{ error?: unknown; result?: { exceptionDetails?: unknown } }>((resolve) => {
      socket.onmessage = ({ data }) => resolve(JSON.parse(String(data)));
    });
    socket.send(JSON.stringify({ id: 1, method, params }));
    const { error, result } = await answer;
    ensure(!error && !result?.exceptionDetails, `${method} on ${port}: ${JSON.stringify(error ?? result)}`);
  } finally {
    socket.close();
  }
}

/** Where Node listens once another process asks it to inspect itself. */
const ASKED_PORT = 9229;

/** Collects the garbage of every heap the app has, and asks every process to give back what it only caches. Left alone each
 * does it in its own time, one big step in each app, so a reading taken before it in one app and after it in the other
 * measures the step. What is still held after it is what something keeps. The page's own heap is collected at every close;
 * the other two are the main process's and the engine's. */
async function reclaim(app: App): Promise<void> {
  // Until a round frees nothing to speak of: one round does not always take all there is.
  for (let before = await totalMb(app), round = 1; ; round++) {
    await inspector(app.inspect, 'HeapProfiler.collectGarbage');
    // The engine is the one other Node process; the other helpers take no such question.
    for (const helper of (await sample(app)).filter((p) => p.role === 'utility')) {
      await inspector(app.inspect, 'Runtime.evaluate', { expression: `try { process._debugProcess(${helper.pid}) } catch {}` });
    }
    await eventually('the engine to take the inspector', 10_000, () => inspector(ASKED_PORT, 'HeapProfiler.collectGarbage').then(() => true, () => false));
    await app.page.cdp.call('Memory.simulatePressureNotification', { level: 'critical' });
    await app.page.cdp.call('HeapProfiler.collectGarbage');
    await pause(3);
    const after = await totalMb(app);
    if (before - after < 3 || round === 5) return;
    before = after;
  }
}

async function wheelToStart(page: Page): Promise<void> {
  await page.waitFor('reply tail and viewport settle', `(async () => {
    const t = document.querySelector('.thread');
    const view = () => [t.scrollTop, t.scrollHeight, t.clientHeight, t.clientWidth].join();
    const before = view();
    await new Promise(done => setTimeout(done, 250));
    return t.isConnected && ${AT_TAIL} && before === view();
  })()`);
  const point = await page.eval<{ x: number; y: number }>("(() => {const r = document.querySelector('.thread').getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2};})()");
  await page.cdp.call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: point.x, y: point.y, deltaX: 0, deltaY: -100000 });
  await page.waitFor('trusted scroll reaches the start of the reply', "document.querySelector('.thread').scrollTop < 2");
}

const scrollTo = (page: Page, selector: string) => page.eval(`document.querySelector('${selector}').scrollIntoView({block:'center',behavior:'instant'})`);

async function playMedia(page: Page): Promise<void> {
  await page.waitFor('both gallery photos are decoded in the viewport', `(() => {
    const images = [...document.querySelectorAll('.reply-media-gallery img')];
    const thread = document.querySelector('.thread').getBoundingClientRect();
    if (images.length !== 2 || !images.every(img => {
      const r = img.getBoundingClientRect();
      return img.complete && img.naturalWidth > 0 && r.width > 0 && r.height > 0 && r.bottom > thread.top && r.top < thread.bottom;
    })) return false;
    // A look that was already under way ends after the players are added too.
    window.__s5Media ??= images;
    return true;
  })()`);
  for (const tag of ['video', 'audio']) {
    await page.eval(`document.querySelector('figure.reply-media-${tag}').scrollIntoView({block:'${tag === 'audio' ? 'nearest' : 'center'}',behavior:'instant'})`);
    const selector = `.reply-media-${tag} ${tag}`;
    await page.waitFor('player source and metadata', `document.querySelector('${selector}')?.readyState >= 1`);
    if (tag === 'video') {
      equal(await page.eval("document.querySelector('.reply-media-video figcaption').textContent.trim()"), 'Clip', 'the video caption leaves duration to the player controls');
      equal(await page.eval("getComputedStyle(document.querySelector('.reply-media-video video')).colorScheme"), 'dark', 'the video uses a dark surface behind the decoded frame');
    }
    equal(await page.eval(`(async () => {
      const player = document.querySelector('${selector}');
      window.__s5Media.push(player);
      player.muted = true;
      if ('${tag}' === 'audio') { await player.play(); return true; }
      const presented = new Promise(resolve => {
        const frame = player.requestVideoFrameCallback((_, info) => { clearTimeout(timer); resolve(info.width > 0 && info.height > 0); });
        const timer = setTimeout(() => { player.cancelVideoFrameCallback(frame); resolve(false); }, 4000);
      });
      await player.play();
      return presented;
    })()`), true, 'the player starts and the video presents a decoded frame');
    if (tag === 'audio') await page.waitFor('audio advances and the first player pauses', 'window.__s5Media[3].currentTime > 0 && window.__s5Media[2].paused');
  }
  await page.waitFor('all live reply media nodes are tracked', `[...document.querySelectorAll('${MEDIA_NODES}')].every(el => window.__s5Media.includes(el))`);
}

async function measure(ctx: Ctx, app: App, id: string, media: boolean): Promise<Measured> {
  const { page } = app;
  const play = css('.list .item').hasText('Reply playback');
  const away = css('.list .item').hasText('Another conversation');
  const label = media ? 'media' : 'control';
  const samples: Sample[] = [];
  let midpoint: Dom | undefined;
  let final: Dom | undefined;
  let peak = 0;
  const gpu = await gpuPid(app.port);
  for (let cycle = 1; cycle <= WARM_CYCLES + CYCLES; cycle++) {
    await page.click(play);
    if (media) await page.waitCount(css('.reply-media-gallery figure'), 2);
    else {
      await page.waitCount(css('.md td[height="240"]'), 2);
      await page.waitFor('the control stands as tall as the media', CONTROL_HEIGHTS);
      await page.waitCount(css('.reply-media-shell'), 0);
    }
    const opened = await underCap(app, `${label} cycle ${cycle} open`);
    await wheelToStart(page);
    if (media) await playMedia(page);
    else {
      await scrollTo(page, '.md td[height="420"]');
      await scrollTo(page, '.md td[height="65"]');
    }
    const played = await underCap(app, `${label} cycle ${cycle} play`);
    await page.eval("(() => {const t=document.querySelector('.thread');t.scrollTo({top:t.scrollHeight,behavior:'instant'});})()");
    await page.waitFor('scroll returns to the tail', AT_TAIL);
    if (media) {
      await page.waitFor('no sourced media remain in the reply', `!document.querySelector('${MEDIA_NODES}[src]')`);
      await page.waitFor('all four retained media elements release off screen', RELEASED).catch(async (error: Error) => {
        throw new Error(`cycle ${cycle}: ${error.message}; ${String(await page.eval(MEDIA_STATE))}`);
      });
      if (cycle === 1) {
        // Negative control: the check of a closed lease must reject one that is still open.
        equal(await page.eval(leaseProbe(id)), 'error.media.path', 'the offscreen reply still owns its lease');
      }
    }
    await page.click(away);
    await page.waitVisible(css('.thread article.ai').hasText('No media here.'));
    if (media) {
      await page.waitCount(css('.reply-media-shell'), 0);
      await page.waitCount(css(MEDIA_NODES), 0);
      await page.waitFor('the host refuses a grant for the departed conversation', `(${leaseProbe(id)}).then(key => key === 'error.media.closed')`);
      equal(await page.eval(leaseProbe(id)), 'error.media.closed', 'the conversation has no active media lease or grants');
      equal(await page.eval(RELEASED), true, 'the retained elements stay released after closing');
      await page.eval('delete window.__s5Media');
    }
    const checkpoint = cycle - WARM_CYCLES;
    const repeated = cycle === 1 || checkpoint === 10 || checkpoint === CYCLES || (!media && checkpoint === 1);
    let dom: Dom | undefined;
    if (repeated) dom = await settledDom(page);
    else await page.cdp.call('HeapProfiler.collectGarbage');
    if (checkpoint === CYCLES) final = dom;
    if (checkpoint === 10) midpoint = dom;
    // Both ends of the compared window.
    if (checkpoint === CYCLES - 9 || checkpoint === CYCLES) {
      const held = await totalMb(app);
      await reclaim(app);
      ctx.notes.push(`${label} cycle ${cycle}: reclaim took ${(held - (await totalMb(app))).toFixed(1)} MiB`);
    }
    const heap = ((await page.cdp.call('Runtime.getHeapUsage')) as { usedSize: number }).usedSize / 1_048_576;
    const now = await sample(app);
    const drawing = now.find((p) => p.pid === gpu);
    ensure(drawing, 'the fixture GPU process was absent from the memory sample');
    const total = now.reduce((sum, p) => sum + p.privateMb, 0);
    peak = Math.max(peak, opened, played, total);
    // A step in the total says nothing by itself: whose memory it is, and what the page still holds, say whether something is kept.
    const roles = [...Map.groupBy(now, (p) => p.role)].map(([role, of]) => `${role}x${of.length} ${of.reduce((sum, p) => sum + p.privateMb, 0).toFixed(0)}`).sort().join(' ');
    const live = (await page.cdp.call('Memory.getDOMCounters')) as { documents: number; nodes: number; jsEventListeners: number };
    const reading = `${label} cycle ${cycle}: open ${opened.toFixed(1)}, play ${played.toFixed(1)}, close ${total.toFixed(1)}, GPU ${drawing.privateMb.toFixed(1)}, JS heap ${heap.toFixed(2)} MiB; ${roles}; DOM ${live.documents}/${live.nodes}/${live.jsEventListeners}`;
    ctx.notes.push(reading);
    ensure(total <= 500, reading);
    if (checkpoint > 0) samples.push({ private: total, gpu: drawing.privateMb, heap });
  }
  const before = await cpuMs(app);
  const idle = Date.now();
  await pause(2);
  const idleCpu = ((await cpuMs(app)) - before) / ((Date.now() - idle) / 1000) / 10;
  const retained = await underCap(app, `${label} idle`);
  ctx.notes.push(`${label}: sampled peak ${Math.max(peak, retained).toFixed(1)} MiB, idle ${retained.toFixed(1)} MiB, CPU ${idleCpu.toFixed(1)}% of one core`);
  ensure(!media || idleCpu < 5, `reply media idle CPU ${idleCpu.toFixed(1)}%, limit 5%`);
  ensure(midpoint && final, 'missing closed DOM measurement');
  return { samples, midpoint, final };
}

async function narrowReply(page: Page): Promise<void> {
  await page.waitVisible(css('.composer .send'));
  for (const height of [520, 480]) {
    await resize(page, 720, height);
    await page.waitFor(`the conversation at 720x${height} has no horizontal overflow and Send is reachable`, `(() => {
      const col = document.querySelector('.thread > .col');
      const button = document.querySelector('.composer .send');
      const send = button?.getBoundingClientRect();
      return innerWidth === 720 && innerHeight === ${height} && !!col && col.scrollWidth === col.clientWidth
        && !!send?.width && send.left >= 0 && send.right <= innerWidth && send.top >= 0 && send.bottom <= innerHeight
        && button.contains(document.elementFromPoint(send.x + send.width / 2, send.y + send.height / 2));
    })()`);
  }
}

/** The measured app is started by hand: it needs the DevTools port, to ask the browser for its drawing process. */
async function measured(ctx: Ctx, id: string, media: boolean): Promise<Measured> {
  const inspect = await freePort();
  const app = await openSpawned(ctx, { ...noCli(), args: [`--inspect=127.0.0.1:${inspect}`] });
  try {
    return await measure(ctx, { page: app.page, port: app.port, pid: app.child.pid!, inspect }, id, media);
  } finally {
    await stop(app);
  }
}

export const scenarios: Scenario[] = [
  {
    name: 'reply media plays, releases on scroll and stays within the memory budget',
    async run(ctx) {
      startSettings(ctx, 'en');
      const folder = path.join(ctx.sandbox.data, 'conversations');
      let work = path.join(ctx.sandbox.data, 'reply-media-work');
      mkdirSync(folder, { recursive: true });
      mkdirSync(work, { recursive: true });
      work = realpathSync.native(work);
      const tail = '\n\nMore text below the media.'.repeat(100);
      // A reply keeps no class or style of its own, so the control stands as tall as the media with the height of table
      // cells, which are also how the check finds them.
      seed(folder, work, 'reply-control', `<div><table><tr><td height="240">Pattern</td><td height="240">Gradient</td></tr></table></div>

<div><table><tr><td height="420">Clip</td></tr></table></div>

<div><table><tr><td height="65">Tone</td></tr></table></div>

See the clip for details.${tail}`);
      const control = await measured(ctx, 'reply-control', false);
      rmSync(path.join(folder, 'reply-control.json'));
      for (const file of ['picture1.png', 'picture2.png', 'clip.mp4', 'tone.wav']) copyFileSync(path.join(fixtures, 'media/reply', file), path.join(work, file));
      seed(folder, work, 'reply-play', `![Pattern](picture1.png)\n\n![Gradient](picture2.png)\n\n[Clip](clip.mp4)\n\n[Tone](tone.wav)\n\nSee [the clip](clip.mp4) for details.${tail}`);
      const media = await measured(ctx, 'reply-play', true);
      media.samples.forEach((one, i) => {
        const delta = one.heap - control.samples[i]!.heap;
        ensure(delta <= 15, `cycle ${i + 1}: closed JS heap is ${delta.toFixed(1)} MiB above control`);
      });
      const differential = (i: number) => media.samples[i]!.private - control.samples[i]!.private;
      const increase = differential(CYCLES - 1) - differential(CYCLES - 10);
      const gpu = media.samples.slice(CYCLES - 10).map((one) => one.gpu);
      const [low, high] = [Math.min(...gpu), Math.max(...gpu)];
      ctx.notes.push(`last ten closes: private increase above control ${increase.toFixed(1)} MiB, GPU ${low.toFixed(1)}-${high.toFixed(1)} MiB`);
      // Collected at both ends, a clean run sits between -12 and +1, so 8 catches what 15 caught before the garbage was taken out.
      ensure(increase <= 8 && high - low <= 15, `last ten closes exceeded 8 MiB of private memory or 15 of GPU: differential private net increase ${increase.toFixed(1)} MiB, GPU range ${low.toFixed(1)}-${high.toFixed(1)} MiB`);

      const again = await ctx.launch(noCli());
      await again.page.click(css('.list .item').hasText('Reply playback'));
      await again.page.waitCount(css('.reply-media-gallery figure'), 2);
      await again.page.reload();
      await again.page.waitCount(css('.reply-media-gallery figure'), 2);
      // The memory comparison needs no provider. Use a recorded one for the composer layout check.
      await ctx.close(again);
      const app = await ctx.launch(claudeChat());
      await app.page.click(css('.list .item').hasText('Reply playback'));
      await app.page.waitCount(css('.reply-media-gallery figure'), 2);
      await narrowReply(app.page);
      // Late document initialization is possible, so the same measured window as memory is compared.
      ensure(media.final[0] === media.midpoint[0] && media.final[1] <= control.final[1] + 100 && media.final[2] <= control.final[2] + 5,
        `closed DOM [documents, nodes, listeners]: measured cycle 10 media ${media.midpoint.join()}, final media ${media.final.join()}, control ${control.final.join()}`);
    },
  },
];
