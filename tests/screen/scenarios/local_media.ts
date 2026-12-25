// Ported from testkit/src/screen/local_media.rs: a local video plays and seeks, the screen gets typed refusals, and
// releasing it ends the source and the grant, also across a restart.
import { copyFileSync, linkSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fixtures } from '../driver/app.ts';
import { ensure, equal, noCli, pause, type Scenario } from '../driver/helpers.ts';
import type { Page } from '../driver/page.ts';

const PLAYBACK = `
  window.mediaInvoke = (command, args) => window.__faberInvoke(command, args);
  window.mediaCheck = async () => {
    const invoke = window.mediaInvoke;
    const id = 'local-media';
    const lease = await invoke('media_enter', { id });
    const url = await invoke('media_grant', { id, path: 'seek.webm' });
    const video = document.createElement('video');
    document.body.append(video);
    video.muted = true;
    const wait = (name) => new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('No video event: ' + name)), 6000);
      video.addEventListener(name, () => { clearTimeout(timeout); resolve(); }, { once: true });
      video.addEventListener('error', () => { clearTimeout(timeout); reject(new Error(video.error?.message)); }, { once: true });
    });
    try {
      let event = wait('loadedmetadata');
      video.src = url;
      await event;
      await video.play();
      event = wait('timeupdate');
      await event;
      if (video.currentTime <= 0) throw new Error('The video did not play');
      video.pause();
      const seek = wait('seeked');
      video.currentTime = 4.5;
      await seek;
      if (Math.abs(video.currentTime - 4.5) > 0.1) throw new Error('The video did not seek');
      window.mediaRun = { video, lease, url };
      return url;
    } catch (error) {
      await window.mediaStop(video, lease);
      throw error;
    }
  };
  window.mediaStop = async (video, lease, url) => {
    video.pause();
    video.removeAttribute('src');
    video.load();
    video.remove();
    if (url) await window.mediaInvoke('media_release', { lease, url });
    await window.mediaInvoke('media_leave', { lease });
    delete window.mediaRun;
  };
  void 0;
`;

const STOP = 'window.mediaStop(window.mediaRun.video, window.mediaRun.lease, window.mediaRun.url)';

/** Loads the address in a new protocol request, even if Chromium kept already delivered media. */
async function videoRefused(page: Page, url: unknown, what: string): Promise<void> {
  await page.cdp.call('Network.enable');
  await page.cdp.call('Network.setCacheDisabled', { cacheDisabled: true });
  try {
    equal(await page.eval(`new Promise(resolve=>{const v=document.createElement('video');v.onerror=()=>resolve(true);v.onloadedmetadata=()=>resolve(false);v.src=${JSON.stringify(url)};})`), true, what);
  } finally {
    await page.cdp.call('Network.setCacheDisabled', { cacheDisabled: false });
  }
}

export const scenarios: Scenario[] = [
  {
    name: 'local media plays and seeks, then releases its source and grant',
    async run(ctx) {
      ctx.writeSettings({ language: 'en', setup: 'done', tutorialDone: true });
      const folder = path.join(ctx.sandbox.data, 'conversations');
      let working = path.join(ctx.sandbox.data, 'local-media-work');
      mkdirSync(folder, { recursive: true });
      mkdirSync(working, { recursive: true });
      working = realpathSync.native(working);
      copyFileSync(path.join(fixtures, 'media/seek.webm'), path.join(working, 'seek.webm'));
      writeFileSync(path.join(working, 'wrong.webm'), '<html>Not a video</html>');
      writeFileSync(path.join(folder, 'local-media.json'), JSON.stringify({
        id: 'local-media', title: 'Local media', area: 'chat', sessions: {}, workingFolder: working, createdAt: 1, updatedAt: 2, messages: [],
      }));
      let app = await ctx.launch(noCli());
      let { page } = app;
      await page.eval(PLAYBACK);
      equal(await page.eval(`(async () => {
        const id = 'local-media';
        const lease = await window.mediaInvoke('media_enter', { id });
        try {
          return JSON.stringify(await Promise.all(['../outside.webm', '.codex/auth.json', 'wrong.webm'].map((path) =>
            window.mediaInvoke('media_grant', { id, path }).then(() => 'allowed', (err) => err.key ?? err))));
        } finally {
          await window.mediaInvoke('media_leave', { lease });
        }
      })()`), JSON.stringify(['error.media.path', 'error.media.path', 'error.media.gone']), 'the screen receives typed file refusals');
      equal(await page.eval(`(async () => {
        const invoke = window.mediaInvoke;
        const id = 'local-media';
        const lease = await invoke('media_enter', { id });
        const grant = (url) => invoke('media_grant_web', { id, url }).then(() => 'allowed', (err) => err.key ?? err);
        try {
          const errors = [];
          for (const webSearch of ['off', 'cached', 'live']) {
            await invoke('save_settings', { patch: { webSearch, blockedHosts: ['blocked.invalid'] } });
            errors.push(await grant('https://127.0.0.1/picture'));
          }
          errors.push(await grant('http://127.0.0.1/picture'));
          errors.push(await grant('https://cdn.blocked.invalid/picture'));
          return JSON.stringify(errors);
        } finally {
          await invoke('media_leave', { lease });
        }
      })()`), JSON.stringify(['error.media.webOff', 'error.media.webCached', 'error.media.webPrivate', 'error.media.webHttps', 'error.media.webBlocked']),
      'the visible screen receives typed web media refusals without contacting a site');
      const collect = async () => {
        await page.cdp.call('HeapProfiler.collectGarbage');
        await pause(1);
      };
      const cold = await ctx.memoryMb(app);
      // Compare repeated loads after Chromium has initialized its decoder and media buffers once.
      await page.eval('window.mediaCheck()');
      await page.eval(STOP);
      await collect();
      const baseline = await ctx.memoryMb(app);
      let peak = Math.max(cold, baseline);
      let old: unknown;
      const cpuBefore = await ctx.cpuMs(app);
      for (let i = 0; i < 20; i++) {
        const url = await page.eval<string>('window.mediaCheck()');
        ensure(url.startsWith('faber-media://') || url.startsWith('http://faber-media.localhost/'), `unexpected media URL: ${url}`);
        ensure(url !== old, 'reopened view reused a previous grant');
        old = url;
        peak = Math.max(peak, await ctx.memoryMb(app));
        await page.eval(STOP);
      }
      await videoRefused(page, old, 'the protocol refuses a URL from a left view');
      const activeCpu = (await ctx.cpuMs(app)) - cpuBefore;
      await collect();
      const idleStart = Date.now();
      const idleBefore = await ctx.cpuMs(app);
      await pause(2);
      const idleCpu = ((await ctx.cpuMs(app)) - idleBefore) / ((Date.now() - idleStart) / 1000) / 10;
      const retained = await ctx.memoryMb(app);
      const measured = `20 local video cycles: cold ${cold.toFixed(1)} MB, warm ${baseline.toFixed(1)} MB, sampled peak ${peak.toFixed(1)} MB, after release ${retained.toFixed(1)} MB, CPU ${activeCpu.toFixed(0)} ms, idle ${idleCpu.toFixed(1)}% of one core`;
      ctx.notes.push(measured);
      ensure(peak < 400 && retained < 400 && retained - cold < 25 && retained - baseline < 15 && idleCpu < 5, `media budget exceeded: ${measured}`);

      const beforeRestart = await page.eval<string>('window.mediaCheck()');
      await page.eval('window.mediaRun.video.removeAttribute("src");window.mediaRun.video.load();window.mediaRun.video.remove()');
      const outside = path.join(ctx.sandbox.data, 'outside.webm');
      const leaf = path.join(working, 'seek.webm');
      copyFileSync(leaf, outside);
      rmSync(leaf);
      linkSync(outside, leaf);
      await videoRefused(page, beforeRestart, 'a link swapped in after playback cannot be loaded');
      rmSync(leaf);
      copyFileSync(outside, leaf);

      await ctx.close(app);
      app = await ctx.launch(noCli());
      page = app.page;
      await videoRefused(page, beforeRestart, 'a restart does not restore an old grant');
      await page.eval(PLAYBACK);
      ensure((await page.eval('window.mediaCheck()')) !== beforeRestart, 'reopening after restart reused an old grant');
      await page.eval(STOP);
    },
  },
];
