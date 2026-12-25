// Ported from testkit/src/screen/browser_pane.rs: the browser beside a conversation, with real input, the native page's own
// bounds and captures of it.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Ctx, Opened } from '../driver/app.ts';
import { ensure, equal, invoke, noCli, pause, type Scenario, startSettings, systemMotion } from '../driver/helpers.ts';
import { css, type Page } from '../driver/page.ts';
import { goTo, openBrowser, probe, type Probe, type Site, startSite, PROBE_GONE, waitPage } from '../driver/site.ts';

const OTHER_CONVERSATION = '6f2c0000-0000-4000-8000-0000000000b2';

// Frames never wait for native getters; two staggered pipelines replace each answer without a frame-clock gap.
const CLOSE_SAMPLER = `window.__sampleBrowserClose=duration=>new Promise((resolve,reject)=>{
  const samples=[],probes=[],end=performance.now()+duration;
  let stopped=false,frameId;
  const stop=()=>{stopped=true;cancelAnimationFrame(frameId);clearTimeout(timeout);};
  const fail=error=>{stop();reject(error);};
  const timeout=setTimeout(()=>fail(new Error('browser close probes timed out')),5000);
  const place=kind=>{
    const column=document.querySelector('.runcol');
    return {kind,t:performance.now(),x:column?.getBoundingClientRect().x,viewport:innerWidth,dpr:devicePixelRatio,
      opacity:column?Number(getComputedStyle(column).opacity):null,exiting:column?.dataset.exiting==='true'};
  };
  const probe=async()=>{
    while(!stopped && performance.now()<end && document.querySelector('.runcol')){
      const sample=place('probe');samples.push(sample);
      const native=await window.__faberInvoke('test_site_probe',{capture:false,quick:true});
      const after=place('answer');samples.push(after);
      sample.afterX=after.x;sample.answered=after.t;sample.shown=native.shown;sample.nativeX=native.x;
    }
  };
  const frame=()=>{
    if(stopped)return;
    samples.push(place('frame'));
    if(probes.length<2 && performance.now()<end)probes.push(probe().catch(fail));
    if(performance.now()<end)frameId=requestAnimationFrame(frame);
    else Promise.all(probes).then(()=>{stop();resolve(samples);},fail);
  };
  // The capture listener runs before the close handler; this first probe cannot satisfy the exiting bracket.
  probes.push(probe().catch(fail));
  frameId=requestAnimationFrame(frame);
}); void 0`;

type Sample = { kind: string; t: number; x?: number; afterX?: number; viewport: number; opacity: number | null; exiting?: boolean; shown?: boolean; nativeX?: number };

const PARKED = "window.__faberInvoke('test_site_probe',{capture:false}).then(p=>p.shown===false && p.x < -10000)";

/** Starts the fixture and the app with the browser pane open, and closes the fixture however the scenario ends. */
async function withBrowser(ctx: Ctx, language: string, run: (app: Opened, site: Site) => Promise<void>): Promise<void> {
  const site = await startSite();
  try {
    const app = await openBrowser(ctx, language, noCli());
    await run(app, site);
    await ctx.close(app);
  } finally {
    site.close();
  }
}

function keep(ctx: Ctx, name: string, words: string | Buffer): void {
  mkdirSync(ctx.shots, { recursive: true });
  writeFileSync(path.join(ctx.shots, name), words);
}

function savePicture(ctx: Ctx, seen: Probe, name: string): string {
  ensure(seen.picture, 'native child screenshot missing');
  const bytes = Buffer.from(seen.picture, 'base64');
  ensure(bytes.length > 0 && bytes.length <= 1_000_000, `child screenshot size is outside the 1 MB evidence limit: ${bytes.length} bytes`);
  keep(ctx, name, bytes);
  return seen.picture;
}

async function hostSize(page: Page, width: number, height: number): Promise<void> {
  await invoke(page, 'test_host_size', { width, height });
}

async function resize(page: Page, width: number, height: number): Promise<void> {
  await hostSize(page, width, height);
  await page.waitFor('the real window to reach its requested size', `innerWidth === ${width} && innerHeight === ${height}`);
  await page.waitFor('the native page to align with the resized site box',
    "window.__faberInvoke('test_site_probe',{capture:false}).then(p => { const r=document.querySelector('.site-view').getBoundingClientRect(),d=devicePixelRatio; return p.shown && Math.abs(p.x-r.left*d)<=2 && Math.abs(p.y-r.top*d)<=2 && Math.abs(p.width-r.width*d)<=2 && Math.abs(p.height-r.height*d)<=2; })");
}

async function selectPreview(page: Page): Promise<void> {
  await page.click(css('.site-more'));
  await page.waitFor('the menu to park the native page it covers', PARKED);
  const size = (await page.textOf('site.screenSize', undefined, { size: '' })).trim();
  await page.click(css('[role=menuitem]').hasText(size));
  await page.click(css('[role=menuitem]').hasText('1920 × 1080'));
}

/** The column keeps drawing after the window's resize event: the address field must settle, on two frames, inside it. */
const settleAddress = (page: Page) => page.waitFor('the address field to settle after the resize',
  "new Promise(resolve=>{const first=document.querySelector('.site-address'),before=first?.getBoundingClientRect();requestAnimationFrame(()=>requestAnimationFrame(()=>{const field=document.querySelector('.site-address'),now=field?.getBoundingClientRect();resolve(!!field && field===first && now.width>0 && now.width===before.width && now.left===before.left && now.right<=innerWidth);}));})");

async function failureIn(ctx: Ctx, language: string, width: number): Promise<void> {
  await withBrowser(ctx, language, async (app, site) => {
    const { page } = app;
    // A no-op native size change emits no resize event.
    if (await page.eval(`innerWidth===${width} && innerHeight===800`)) {
      const initial = width === 720 ? 1280 : 720;
      await hostSize(page, initial, 800);
      await page.waitFor('the initial host size before opening a page', `innerWidth===${initial} && innerHeight===800`);
    }
    // Observe the synthetic field across resizing without replacing the native bridge's read-only functions.
    await page.eval(`(() => {
      const trace = window.__browserRetryTrace = [];
      const record = (entry) => { if (trace.length < 80) trace.push(entry); };
      const fields = new WeakMap();
      let nextField = 0;
      const fieldState = field => {
        if (!field) return {};
        if (!fields.has(field)) fields.set(field, ++nextField);
        return {field:fields.get(field), value:field.value, connected:field.isConnected, focused:document.activeElement===field};
      };
      const current = () => fieldState(document.querySelector('.site-address'));
      record({type:'start', width:innerWidth, ...current()});
      window.addEventListener('resize', () => record({type:'resize', width:innerWidth, ...current()}));
      for (const type of ['input', 'keydown', 'keyup', 'focusin', 'focusout']) {
        document.addEventListener(type, e => {
          if (!e.target?.matches?.('.site-address')) return;
          record({type, key:e.key, trusted:e.isTrusted, ...fieldState(e.target)});
        }, true);
      }
      return true;
    })()`);
    const trace = () => page.eval('JSON.stringify(window.__browserRetryTrace)').then(String);
    // The address is typed before the resize: crossing the docking width draws the pane again, and the words must stay.
    const url = site.url('/one');
    await page.fill(css('.site-address'), url);
    await page.eval("window.__typedField=document.querySelector('.site-address'); true");
    await hostSize(page, width, 800);
    // Native dimensions can change before resize remounts the column and its address field.
    await page.waitFor('the host resize event and its new address field', `innerWidth===${width} && innerHeight===800 && window.__browserRetryTrace.some(e=>e.type==='resize' && e.width===${width})`)
      .catch(async (error: Error) => { throw new Error(`${error.message}; resize trace: ${await trace()}`); });
    await settleAddress(page);
    const kept = await page.eval<{ value: string; focused: boolean; replaced: boolean }>("(() => { const f=document.querySelector('.site-address'); return {value:f.value,focused:document.activeElement===f,replaced:window.__typedField!==f}; })()");
    // Down to 720 px the column leaves its docked place, so the field is drawn again; a wider size may keep it.
    ensure(width >= 900 || kept.replaced, `the resize to ${width}px did not draw the pane again, so nothing was proven: ${JSON.stringify(kept)}`);
    ensure(kept.value === url && kept.focused, `the resize lost the typed address: ${JSON.stringify(kept)}; address trace: ${await trace()}`);
    ctx.notes.push(`typed address across the resize to ${width}px: ${JSON.stringify(kept)}`);
    // A failed native open is injected at the command boundary, not presented as a real network failure.
    await invoke(page, 'test_site_refuse_once');
    await page.pressOn(css('.site-address'), 'Enter');
    await page.waitVisible(css('#running').role('alert', await page.textOf('site.openFailed')).exact())
      .catch(async (error: Error) => { throw new Error(`${error.message}; address trace: ${await trace()}`); });
    await page.eval('document.fonts.ready.then(()=>true)');
    await page.waitFor('the error composition to stop moving', "(() => { document.body.getBoundingClientRect(); return document.getAnimations().every(a=>a.effect.getTiming().iterations===Infinity || a.playState!=='running'); })()");
    await ctx.shot(app, `browser-open-error-${language}-${width}`);
    await goTo(page, url);
    await waitPage(page, site, 'one');
    await page.waitGone(css('#running [role=alert]'));
    ctx.notes.push('one native open was deliberately refused; the same address retried successfully without a second refusal');
  });
}

const widthSetup = `(() => {
  window.__widthStopClose?.();
  return new Promise(resolve=>setTimeout(resolve,300));
})()`;

/** Arms an observer that closes the column through its own button in the first frame where the view's width is moving. */
const ARM_CLOSE = `(() => {
  const shell=document.querySelector('.shell');
  const active=()=>(document.querySelector('.runcol')?.getAnimations({subtree:true})??[]).filter(a=>a.playState==='running' && a.effect.getComputedTiming().progress>0 && a.effect.getComputedTiming().progress<1).map(a=>({property:a.transitionProperty??a.animationName??'animate',time:a.currentTime}));
  window.__interruptPreparation={events:[]};
  window.__interruptClick=null;
  window.__interruptMissed=false;
  window.__interruptX=undefined;
  let pending=false;
  const observe=()=>{
    window.__interruptPreparation.events.push({property:'view',t:performance.now()});
    if(pending || window.__interruptClick)return;
    pending=true;
    const until=performance.now()+1000;
    const close=async()=>{
      const native=await window.__faberInvoke('test_site_probe',{capture:false,quick:true});
      window.__interruptPreparation.native={shown:native.shown,x:native.x,t:performance.now()};
      const column=document.querySelector('.runcol');
      const button=column?.querySelector('.dock-close');
      // The layered shell settles the column's width in one step: close once it has stopped moving sideways, while its
      // entrance still runs. The shell marks the transition a frame late on a slow machine: that one is not it yet.
      const x=column?.getBoundingClientRect().x,steady=window.__interruptX!==undefined&&Math.abs(x-window.__interruptX)<0.5;
      window.__interruptX=x;
      const moving=active(),rect=button?.getBoundingClientRect();
      if(!steady || !shell.classList.contains('glide') || !native.shown || native.x<=-10000 || !moving.length || !button?.isConnected || button.disabled || button.closest('[inert]') || !rect?.width || !rect.height){
        if(performance.now()<until)requestAnimationFrame(close);
        else{watcher.disconnect();window.__interruptMissed=true;}
        return;
      }
      watcher.disconnect();
      button.addEventListener('click',event=>{
        window.__interruptClick={active:active(),trusted:event.isTrusted,glide:shell.classList.contains('glide'),native:window.__interruptPreparation.native,x:column.getBoundingClientRect().x,t:performance.now()};
        window.__interruptDone=window.__sampleBrowserClose(650);
      },{once:true,capture:true});
      button.click();
    };
    requestAnimationFrame(close);
  };
  const watcher=new MutationObserver(()=>{if(document.querySelector('.runcol')?.children.length)observe();});
  watcher.observe(shell,{childList:true,subtree:true});
  window.__widthStopClose=()=>watcher.disconnect();
})()`;

async function interruptWidth(ctx: Ctx, app: Opened, site: Site): Promise<void> {
  const { page } = app;
  await page.eval(CLOSE_SAMPLER);
  await systemMotion(page, false);
  await goTo(page, site.url('/one'));
  await waitPage(page, site, 'one');
  const state = () => page.eval('JSON.stringify({preparation:window.__interruptPreparation,click:window.__interruptClick,shell:document.querySelector(".shell")?.className,viewport:innerWidth})').then(String);
  for (const width of [1920, 1280, 720]) {
    await resize(page, width, 800);
    await page.eval(widthSetup);
    // The page shows while the 220 ms transition runs, and a busy PC can answer the probe only after it is over: the
    // observer then says it missed, and the aside and the browser switch again, at most three times.
    let attempt = 0;
    for (;;) {
      attempt++;
      if (attempt > 1) await page.eval('new Promise(resolve=>setTimeout(resolve,300))');
      // The side conversation has no topbar button (board 4-11); the person's shortcut opens it at every width.
      for (const type of ['keyDown', 'keyUp']) await page.cdp.call('Input.dispatchKeyEvent', { type, key: ';', code: 'Semicolon', windowsVirtualKeyCode: 186, modifiers: 2 });
      // Close through the real control in the observed frame; protocol round trips can outlast the 220 ms transition.
      await page.eval(ARM_CLOSE);
      // The observer is armed; two frames prove the frame clock runs before the click it has to see.
      equal(await page.eval('new Promise(resolve=>{const late=setTimeout(()=>resolve(false),2000);requestAnimationFrame(()=>requestAnimationFrame(()=>{clearTimeout(late);resolve(true);}));})'), true, `frames before the click at ${width}px`);
      if (width < 900) await page.press('Control+Shift+B');
      // Docked beside the stage, the column's Browser tab stands for the topbar button (board 5-15).
      else await page.click(css('.pane-site:not([hidden]), #dock-tab-browser'));
      // A screen that draws no frame after the click can run no transition: say that, instead of waiting 15 s for one.
      ensure(await page.eval('new Promise(resolve=>{const late=setTimeout(()=>resolve(false),2000);requestAnimationFrame(()=>{clearTimeout(late);resolve(true);});})'), `no frame after the click at ${width}px; ${await state()}`);
      await page.waitFor('the browser to close in an observed intermediate width frame', '!!window.__interruptClick || window.__interruptMissed')
        .catch(async (error: Error) => { throw new Error(`${error.message}; ${await state()}`); });
      if (await page.eval('!!window.__interruptClick')) break;
      ensure(attempt < 3, `the page was never shown during a running width transition, ${attempt} tries at ${width}px; ${await state()}`);
    }
    await page.waitFor('the interrupted pane to release its actual content', "!document.querySelector('.site-address')");
    const clicked = await page.eval<{ trusted: boolean; glide: boolean; t: number; native: { shown: boolean }; active: unknown[] }>('window.__interruptClick');
    ensure(!clicked.trusted && clicked.glide && clicked.native.shown && clicked.active.length > 0, `the programmatic close missed an actual width transition: ${JSON.stringify(clicked)}`);
    const samples = await page.eval<Sample[]>('window.__interruptDone');
    const trace = JSON.stringify(samples);
    keep(ctx, `browser-interrupted-close-${width}.json`, JSON.stringify({ click: clicked, samples }));
    const departing = samples.filter((s) => s.exiting && s.t >= clicked.t && s.x !== undefined && s.x + 24 < width);
    ensure(departing.filter((s) => s.kind === 'frame').length >= 2, `fewer than two visible departing frames: ${trace}`);
    ensure(samples.every((s) => s.opacity === null || s.opacity >= 0.99), `the pane faded during its interrupted close: ${trace}`);
    const bracketed = departing.filter((s) => s.afterX !== undefined && s.afterX + 24 < width);
    ensure(bracketed.length > 0, `no native answer bracketed a visible departing column: ${trace}`);
    ensure(bracketed.every((s) => s.shown && s.nativeX !== undefined && s.nativeX > -10000), `the native page disappeared while its moving column was visible: ${trace}`);
    // The width settles in one step, possibly just after the click: travel is judged from where the exit begins.
    let previous = departing[0]?.x;
    ensure(previous !== undefined, "no departing frame carried the column's position");
    for (const sample of departing) {
      ensure(sample.x !== undefined && sample.x >= previous - 2, `the exiting pane reversed from ${previous.toFixed(1)}px to ${sample.x?.toFixed(1)}px: ${trace}`);
      previous = sample.x;
    }
    await page.waitFor('the interrupted native page to park', "window.__faberInvoke('test_site_probe',{capture:false}).then(p=>!p.shown)");
    await page.click(css('.pane-site'));
    await waitPage(page, site, 'one');
    ctx.notes.push(`programmatic close during an observed real view-width transition at ${width}px (try ${attempt}): ${samples.length} observations`);
  }
}

async function placement(ctx: Ctx, app: Opened, site: Site): Promise<void> {
  const { page } = app;
  await page.eval(CLOSE_SAMPLER);
  await page.eval("localStorage.setItem('faber.browser-proof.host','keep-host-marker'); true");
  await systemMotion(page, false);
  const started = Date.now();
  const cpuStart = await ctx.cpuMs(app);
  let peak = 0;
  const sampleMemory = async () => {
    peak = Math.max(peak, await ctx.screenMemoryMb(app));
    ensure(peak <= 500, `browser-pane sampled peak ${peak.toFixed(1)} MB exceeds 500 MB`);
  };
  const storage = (expected: string) => page.waitFor('the synthetic storage marker in the native page',
    `window.__faberInvoke('test_site_probe',{capture:false}).then(p=>p.page?.text.includes(${JSON.stringify(expected)}))${PROBE_GONE}`);
  ensure(await page.eval("window.__faberInvoke('test_host_size',{width:1,height:1}).then(()=>false,e=>String(e).includes('outside'))"), 'invalid test host dimensions were not refused');

  await goTo(page, site.url('/one'));
  await waitPage(page, site, 'one', 1);
  await storage('storage: written');
  const one = await probe(page, true);
  equal(one.private, true, 'the observed browser profile must remain InPrivate');
  const first = savePicture(ctx, one, 'browser-pane-one.png');
  await sampleMemory();
  await goTo(page, site.url('/two'));
  await waitPage(page, site, 'two', 1);
  await storage('storage: synthetic-conversation-one');
  ensure(savePicture(ctx, await probe(page, true), 'browser-pane-two.png') !== first, 'child screenshots for /one and /two were identical');
  await sampleMemory();

  await page.waitEnabled(css('.site-back'));
  await page.click(css('.site-back'));
  await waitPage(page, site, 'one');
  await page.waitEnabled(css('.site-forward'));
  await page.click(css('.site-forward'));
  await waitPage(page, site, 'two');
  // At 1280 px the browser folds the sidebar away; close it before choosing another conversation.
  await page.click(css('.dock-close'));
  await page.waitGone(css('.site-address'));
  await page.waitVisible(css('.proj-chats .item').hasText('Other fixture'));
  await page.click(css('.proj-chats .item').hasText('Other fixture'));
  await page.waitVisible(css('article').hasText('Other fixture: the answer'));
  await page.waitGone(css('.site-address'));
  await page.click(css('.pane-site'));
  await page.waitVisible(css('.site-address'));
  const next = site.count('/two') + 1;
  await goTo(page, site.url('/two'));
  await waitPage(page, site, 'two', next);
  await storage('storage: absent');
  const other = await probe(page);
  equal(other.owner, OTHER_CONVERSATION, 'the new pane belongs to the selected conversation');
  equal(other.private, true, 'the replacement browser remains InPrivate');
  equal(await page.eval("localStorage.getItem('faber.browser-proof.host')"), 'keep-host-marker', "private-pane replacement preserves the host's synthetic storage");
  const reload = site.count('/two') + 1;
  await page.click(css('.site-reload'));
  await waitPage(page, site, 'two', reload);

  await selectPreview(page);
  await page.waitVisible(css('.site-preview:has(.site-fit)'));
  await page.waitFor('the native page to finish applying its selected viewport', "window.__faberInvoke('test_site_probe',{capture:false}).then(p => p.shown && p.page?.width===1920 && p.page?.height===1080)");
  const sized = await probe(page);
  equal(sized.page?.width, 1920, 'the selected native browser page width');
  equal(sized.page?.height, 1080, 'the selected native browser page height');
  await page.click(css('.site-fit'));
  await page.waitGone(css('.site-preview:has(.site-fit)'));

  await page.click(css('.site-wide'));
  await page.waitFor('the browser column to widen', "document.querySelector('.runcol')?.classList.contains('wide')");
  await page.click(css('.site-wide'));
  await page.waitFor('the browser column to return', "!document.querySelector('.runcol')?.classList.contains('wide')");

  for (const [width, height] of [[720, 800], [1280, 800], [1920, 1080]] as const) {
    await resize(page, width, height);
    const bounds = await page.eval<Record<'x' | 'y' | 'width' | 'height' | 'dpr', number>>("(() => { const r=document.querySelector('.site-view').getBoundingClientRect(); const d=devicePixelRatio; return {x:r.left*d,y:r.top*d,width:r.width*d,height:r.height*d,dpr:d}; })()");
    const native = await probe(page);
    equal(native.shown, true, 'child remains shown at every physical window size');
    for (const key of ['x', 'y', 'width', 'height'] as const) {
      const actual = native[key];
      ensure(actual !== undefined && Math.abs(actual - bounds[key]) <= 2, `at ${width}x${height}, native ${key}=${actual}px but site box x DPR is ${bounds[key].toFixed(1)}px`);
    }
    ctx.notes.push(`native browser placement at ${width}x${height} logical px: ${native.x},${native.y} ${native.width}x${native.height}; DPR ${bounds.dpr}`);
  }

  const reopened = async (width: number, phase: string) => {
    const snapshot = await page.eval(`Promise.all([window.__faberInvoke('site_tabs',{id:${JSON.stringify(OTHER_CONVERSATION)}}),window.__faberInvoke('test_site_probe',{capture:false})]).then(([tabs,native])=>({tabs,native,address:document.querySelector('.site-address')?.value,strip:[...document.querySelectorAll('.site-tab')].map(t=>({text:t.textContent,front:t.classList.contains('front')}))}))`);
    keep(ctx, `browser-reopen-${phase}-${width}.json`, JSON.stringify(snapshot));
  };
  for (const width of [720, 1920]) {
    await resize(page, width, 800);
    // Native resize intentionally suppresses travel for 250 ms; exercise a close after that resize has settled.
    await page.eval('new Promise(resolve=>setTimeout(resolve,300))');
    await reopened(width, 'before');
    await page.eval(`(() => { window.__browserCloseTrace=null; document.querySelector('.dock-close').addEventListener('click',()=>{ window.__browserCloseTrace=window.__sampleBrowserClose(800); },{once:true,capture:true}); return true; })()`);
    await page.click(css('.dock-close'));
    await page.waitGone(css('.site-address'));
    const samples = await page.eval<Sample[]>('window.__browserCloseTrace');
    const trace = JSON.stringify(samples);
    const visible = samples.filter((s) => s.exiting && s.x !== undefined && s.x + 24 < s.viewport && s.afterX !== undefined && s.afterX + 24 < s.viewport);
    ensure(visible.length > 0, `no visible close sample captured at ${width}px: ${trace}`);
    ensure(visible.every((s) => s.shown && s.nativeX !== undefined && s.nativeX > -10000), `native page parked while its departing column was still visible at ${width}px: ${trace}`);
    const xs = samples.filter((s) => s.exiting && s.shown).map((s) => s.nativeX).filter((x): x is number => x !== undefined && x > -10000);
    const [left, right] = [Math.min(...xs), Math.max(...xs)];
    const intermediate = xs.filter((x) => x > left + 2 && x < right - 2).length;
    ensure(intermediate > 0, `the native page jumped instead of following close motion: ${trace}`);
    ensure(samples.every((s) => s.opacity === null || s.opacity >= 0.99), `the closing column faded instead of sliding: ${trace}`);
    keep(ctx, `browser-close-motion-${width}.json`, trace);
    ctx.notes.push(`native browser close at ${width}px: ${intermediate} intermediate native positions in ${samples.length} observations`);
    await page.waitFor('the closed browser pane to park', "window.__faberInvoke('test_site_probe', {capture:false}).then(p => p.shown === false && p.x < -10000 && p.y < -10000)");
    await page.click(css('.pane-site'));
    await page.waitVisible(css('.site-address'));
    await reopened(width, 'after');
    await waitPage(page, site, 'two');
  }
  ensure(ctx.records().length === 0, 'the browser scenario started a CLI');
  await sampleMemory();
  ctx.notes.push(`browser scenario sampled peak ${peak.toFixed(1)} MiB; CPU ${((await ctx.cpuMs(app)) - cpuStart).toFixed(0)} ms over ${((Date.now() - started) / 1000).toFixed(1)} s`);
  await page.click(await page.named('button', 'window.minimize'));
  // CDP focus emulation normally keeps an offscreen document visible even after native minimization.
  await page.cdp.call('Emulation.setFocusEmulationEnabled', { enabled: false });
  await page.waitFor('the native host to report minimized', "window.__faberInvoke('test_site_probe',{capture:false}).then(p=>p.hostMinimized===true)");
  const hidden = await page.eval('document.hidden');
  const before = await ctx.cpuMs(app);
  const since = Date.now();
  await pause(5);
  const wall = Date.now() - since;
  const cpu = (await ctx.cpuMs(app)) - before;
  const minimized = await ctx.memoryMb(app);
  ensure(minimized <= 400, `minimized browser app sample ${minimized.toFixed(1)} MiB exceeds 400 MiB`);
  ctx.notes.push(`minimized: document.hidden=${String(hidden)}; ${minimized.toFixed(1)} MiB, ${cpu.toFixed(0)} ms CPU over ${wall} ms`);
}

/** From 2026-12-04 to 2026-12-23 the tool told the agent of pictures, flows, clicks by number and by position, and the
 * shell refused them all: 13 of 26 calls failed, and a click on control 2 went looking for the word "2". */
async function agentActions(ctx: Ctx, page: Page, site: Site): Promise<void> {
  type Answer = { said: string; shot: number };
  const ask = async (input: unknown): Promise<Answer> => {
    const answer = await page.eval<{ said?: string; shot?: number | null }>(`window.__faberInvoke('test_app_control',{input:${JSON.stringify(input)},owner:'agent-proof'}).then(p=>({said:p?.said,shot:p?.shot}),e=>({said:'REFUSED '+(e?.detail??e?.key??e)}))`);
    return { said: answer.said ?? '', shot: answer.shot ?? 0 };
  };
  const has = (said: string, words: string) => ensure(said.includes(words), `the answer lacks ${JSON.stringify(words)}: ${said}`);
  const number = (said: string, control: string) => {
    for (const line of said.split('\n')) {
      const found = /^\[(\d+)\] (.*)$/.exec(line);
      if (found?.[2]?.startsWith(control)) return Number(found[1]);
    }
    throw new Error(`no control ${JSON.stringify(control)} in: ${said}`);
  };
  const agent = site.url('/agent');

  // A flow that begins by opening its page needs none open before it.
  has((await ask({ action: 'steps', steps: [{ action: 'open', url: agent }, { action: 'assert', text: 'Long words of the page' }] })).said,
    '2. check "Long words of the page" is on the page - done');
  const read = (await ask({ url: agent })).said;
  const add = number(read, 'button "Add"');
  const name = number(read, 'textbox "Name"');
  // A control whose words hold every number: only a real number finds the right one.
  ensure(add < 10 && read.includes('button "1 2 3 4 5 6 7 8 9"'), `no control named by the numbers: ${read}`);
  has((await ask({ action: 'click', ref: add })).said, 'added 1');
  const typed = (await ask({ action: 'type', ref: name, text: 'Ana' })).said;
  has(typed, 'hello Ana');
  has(typed, 'only what changed');
  const controls = (await ask({ action: 'controls' })).said;
  ensure(!controls.includes('Long words of the page'), `controls alone came with the page's text: ${controls}`);

  for (const extra of [{}, { ref: add }, { region: { x: 0, y: 0, width: 200, height: 100 } }]) {
    const input = { action: 'shot', ...extra };
    const { said, shot } = await ask(input);
    ensure(shot > 500 && said.includes('The picture you asked for'), `${JSON.stringify(input)}: ${shot} bytes, ${said}`);
  }

  has((await ask({ action: 'click_at', x: 100, y: 500 })).said, 'map 1');
  has((await ask({ action: 'drag', x: 100, y: 500, to_x: 220, to_y: 520 })).said, 'dragged 120');
  has((await ask({ action: 'click_at', x: 40, y: 20 })).said, 'click it by its number');

  const flow = (await ask({ action: 'steps', steps: [
    { action: 'open', url: agent }, { action: 'click', target: 'Later' }, { action: 'wait', text: 'now it is here', seconds: 5 },
    { action: 'assert', text: 'now it is here' }, { action: 'assert', text: 'nowhere on this page' }, { action: 'click', target: 'Add' },
  ] })).said;
  has(flow, '4. check "now it is here" is on the page - done');
  has(flow, '5. check "nowhere on this page" is on the page - failed: that text is not on the page');
  ensure(!flow.includes('6. ') && !flow.includes('added 1'), `the flow went on after a failed step: ${flow}`);

  await ask({ action: 'click', target: 'Break' });
  has((await ask({ action: 'watch', seconds: 5 })).said, 'page error: Error: broke later');
  has((await ask({ action: 'click', target: 'Popup' })).said, 'a new window was not opened: 127.0.0.1');

  // A page that crashed says so at once, and opens again.
  await ask('crash');
  const crashed = Date.now();
  has((await ask({ action: 'read' })).said, 'the page crashed; open it again');
  ensure(Date.now() - crashed < 5000, 'a crashed page is not waited for');
  has((await ask({ url: agent })).said, 'button "Add"');

  // A login is the person's: no action of the agent, no picture, in a flow too.
  const login = (await ask({ action: 'steps', steps: [
    { action: 'open', url: site.url('/agent-login') }, { action: 'assert', text: 'Long words of the page' }, { action: 'click', target: 'Add' },
  ] })).said;
  has(login, 'is on the page - done');
  has(login, 'failed: the page asks for a login');
  const picture = await ask({ action: 'shot' });
  ensure(picture.shot === 0 && picture.said.includes('Your turn'), `a picture of a login: ${picture.shot} bytes, ${picture.said}`);
  has((await ask({ action: 'click_at', x: 100, y: 500 })).said, 'which only the person does');
  ctx.notes.push("read, numbers, controls, type, three kinds of picture, click and drag by position, flow, watch and a login's refusals ran on a native page");
}

async function tabs(ctx: Ctx, app: Opened, site: Site): Promise<void> {
  const { page } = app;
  const waitTabs = (count: number) => page.waitFor('the real browser tab count', `document.querySelectorAll('.site-tab').length===${count}`);
  const at = (name: string) => waitPage(page, site, name);
  const address = css('.site-address');
  await goTo(page, site.url('/one'));
  await at('one');
  await page.click(css('.site-new'));
  await waitTabs(2);
  await goTo(page, site.url('/two'));
  await at('two');
  await page.click(css('.site-tab:first-child .site-tab-go'));
  await at('one');
  await page.pressOn(address, 'Control+Tab');
  await at('two');
  await page.click(css('.site-tab.front .site-tab-close'));
  await waitTabs(1);
  await at('one');
  await page.pressOn(address, 'Control+t');
  await waitTabs(2);
  await goTo(page, site.url('/two'));
  await at('two');
  await page.pressOn(address, 'Control+Shift+Tab');
  await at('one');
  await page.pressOn(address, 'Control+Tab');
  await at('two');
  await page.rightClick(css('.site-tab.front .site-tab-go'));
  const closeOthers = await page.named('menuitem', 'site.closeOthers');
  await page.click(closeOthers);
  await waitTabs(1);
  await at('two');
  await page.pressOn(address, 'Control+t');
  await waitTabs(2);
  await goTo(page, site.url('/one'));
  await at('one');
  await page.pressOn(address, 'Control+w');
  await waitTabs(1);
  await at('two');
  await page.pressOn(address, 'Control+Shift+t');
  await waitTabs(2);
  await at('one');
  await page.waitVisible(css('.site-tab.front .site-tab-go'));
  const middle = await page.eval<{ x: number; y: number }>("(() => { const r=document.querySelector('.site-tab.front .site-tab-go').getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()");
  for (const [type, buttons] of [['mousePressed', 4], ['mouseReleased', 0]] as const) {
    await page.cdp.call('Input.dispatchMouseEvent', { type, button: 'middle', buttons, clickCount: 1, x: middle.x, y: middle.y });
  }
  await waitTabs(1);
  await at('two');
  // The overflow menu uses retained titles; wait for this native page title before moving it into the background.
  await page.waitVisible(css('.site-tab.front .site-tab-go').hasText('Native fixture two'));
  for (let count = 2; count <= 12; count++) {
    await page.click(css('.site-new'));
    await waitTabs(count);
    const load = site.count('/one') + 1;
    await goTo(page, site.url('/one'));
    await waitPage(page, site, 'one', load);
  }
  await page.click(await page.named('button', 'site.allTabs'));
  await page.click(css('[role=menuitem]').hasText('Native fixture two'));
  await at('two');
  await page.waitVisible(css('#dock-tab-browser[aria-selected=true]'));
  await ctx.shot(app, 'control-browser-tabs-overflow');
  await page.rightClick(css('.site-tab.front .site-tab-go'));
  await page.click(closeOthers);
  await waitTabs(1);
  await at('two');
  await page.click(css('.site-tab.front .site-tab-close'));
  await page.waitGone(address);
  await page.waitFor('the last tab to release the native page', "window.__faberInvoke('test_site_probe',{capture:false,quick:true}).then(p=>p.shown===false && p.width == null)");
  ensure(ctx.records().length === 0, 'the browser-tab control walk started a CLI');
}

export const scenarios: Scenario[] = [
  {
    name: 'browser pane: native navigation and placement within the memory budget',
    run: (ctx) => withBrowser(ctx, 'en', (app, site) => placement(ctx, app, site)),
  },
  {
    name: 'browser pane: baseline-compatible native preview photographs',
    run: (ctx) => withBrowser(ctx, 'en', async (app, site) => {
      const { page } = app;
      await goTo(page, site.url('/one'));
      await waitPage(page, site, 'one');
      await selectPreview(page);
      for (const [width, height] of [[1280, 800], [720, 800], [1920, 1080]] as const) {
        await resize(page, width, height);
        await ctx.shot(app, `browser-preview-${width}`);
        savePicture(ctx, await probe(page, true), `browser-preview-child-${width}.png`);
      }
    }),
  },
  {
    name: 'browser pane: closing during a view-width transition keeps the page visible without reversing travel',
    run: (ctx) => withBrowser(ctx, 'en', (app, site) => interruptWidth(ctx, app, site)),
  },
  { name: 'browser pane: baseline-compatible opening failure photograph', run: (ctx) => failureIn(ctx, 'en', 1280) },
  {
    name: 'browser pane: every action the agent is told of works on a real page',
    async run(ctx) {
      startSettings(ctx, 'en');
      const site = await startSite();
      try {
        const app = await ctx.launch(noCli());
        await agentActions(ctx, app.page, site);
        await ctx.close(app);
      } finally {
        site.close();
      }
    },
  },
  {
    name: 'control walk: native browser tabs switch, reopen, overflow and close',
    run: (ctx) => withBrowser(ctx, 'en', (app, site) => tabs(ctx, app, site)),
  },
  { name: 'browser pane: German opening failure photograph', run: (ctx) => failureIn(ctx, 'de', 720) },
  {
    name: 'browser pane: German native preview photograph',
    run: (ctx) => withBrowser(ctx, 'de', async (app, site) => {
      const { page } = app;
      await goTo(page, site.url('/one'));
      await waitPage(page, site, 'one');
      await selectPreview(page);
      await resize(page, 720, 800);
      await ctx.shot(app, 'browser-preview-de-720');
    }),
  },
];
