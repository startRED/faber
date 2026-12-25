// Ported from testkit/src/screen/visual_network.rs: a reply's images, styles, fonts, video and audio send nothing in any
// Web search mode. The public address answers only through the test's interceptor, which notes whatever reaches it, and the
// private one is a loopback server that notes every connection.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { equal, invoke, noCli, pause, type Scenario } from '../driver/helpers.ts';
import { intercept } from '../driver/intercept.ts';
import { css, type Page } from '../driver/page.ts';
import { openSpawned, stop } from '../driver/spawn.ts';

const PUBLIC = 'https://visual-fixture.example';

/** A style that asks for a picture, a sheet and two fonts of other computers. `from` names who wrote it in every address. */
const remoteStyle = (from: string, own: string) => `<p style="background-image:url('${PUBLIC}/releases/latest?${from}')">Remote background</p>
<style>@import url('${PUBLIC}/releases/latest?${from}');@font-face{font-family:Remote-${from};src:url('${PUBLIC}/codex.zip?${from}')}@font-face{font-family:Private-${from};src:url('${own}/codex.zip?${from}')}</style>
<p style="font-family:Remote-${from}">Remote font</p><p style="font-family:Private-${from}">Private font</p>`;

/** The reply's own style never reaches the page: nothing of it is left, and the page did not even try an address of its own. */
async function asksForNothing(page: Page): Promise<void> {
  equal(await page.count(css('.md :is(style, link, p[style])')), 0, "a reply's style, sheet and inline style are gone");
  equal(await page.eval("JSON.stringify([...document.fonts].map(font=>font.family).filter(name=>name.includes('reply-')))"), '[]', "a reply declares no font in Faber's document");
  equal(await page.eval("JSON.stringify(window.__replyNetworkViolations.filter(e=>!e.uri.includes('?page-')))"), '[]', 'a reply makes the page ask for nothing, so the policy has nothing of it to block');
}

/** The second wall, proven without a reply: the same style, put in the page by this check, is stopped by Faber's own policy. */
async function policyBlocks(page: Page, setting: string, own: string): Promise<void> {
  const from = `page-${setting}`;
  await page.eval(`document.body.insertAdjacentHTML('beforeend', ${JSON.stringify(`<div id="style-probe">${remoteStyle(from, own)}</div>`)});void 0`);
  for (const [what, directive, uri] of [
    ['a private font before its real Origin could authorize the request', 'font-src', `${own}/codex.zip?${from}`],
    ['a public font', 'font-src', `${PUBLIC}/codex.zip?${from}`],
    ['a remote background', 'img-src', `${PUBLIC}/releases/latest?${from}`],
    ['an imported sheet', 'style-src-elem', `${PUBLIC}/releases/latest?${from}`],
  ]) {
    await page.waitFor(`Faber's own policy to block ${what}`, `window.__replyNetworkViolations.some(e=>e.uri===${JSON.stringify(uri)}&&e.directive===${JSON.stringify(directive)})`);
  }
  await pause(0.3);
  await page.eval("document.getElementById('style-probe').remove()");
}

export const scenarios: Scenario[] = [
  {
    name: 'visual answers: remote reply images and styles send nothing in any Web search mode',
    async run(ctx) {
      ctx.writeSettings({ language: 'en', setup: 'done', appearance: { base: 'sala' }, tutorialDone: true, webSearch: 'off' });
      let connections = 0;
      const server = createServer((socket) => { connections++; socket.destroy(); });
      await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
      const own = `https://127.0.0.1:${(server.address() as { port: number }).port}`;
      try {
        const folder = path.join(ctx.sandbox.data, 'conversations');
        mkdirSync(folder, { recursive: true });
        for (const setting of ['off', 'cached', 'live']) {
          const direct = setting === 'live' ? '' : `\n\n![Direct image](${PUBLIC}/image.png)\n\n[Direct video](${PUBLIC}/video.mp4)\n\n[Direct audio](${PUBLIC}/audio.mp3)`;
          const markdown = `![Remote image](${PUBLIC}/releases/latest)\n\n${remoteStyle(`reply-${setting}`, own)}
<video preload="auto" src="${PUBLIC}/releases/latest"><source src="${PUBLIC}/video.mp4"></video>
<audio preload="auto" src="${PUBLIC}/releases/latest"><source src="${PUBLIC}/audio.mp3"></audio>${direct}`;
          writeFileSync(path.join(folder, `remote-reply-${setting}.json`), JSON.stringify({
            id: `remote-reply-${setting}`, title: `Remote reply ${setting}`, area: 'chat', sessions: {}, createdAt: 1, updatedAt: 2,
            messages: [{ id: `remote-${setting}`, role: 'assistant', text: markdown, at: 1, vendor: 'claude', status: 'done' }],
          }));
        }
        const app = await openSpawned(ctx, noCli());
        const { page } = app;
        // Whatever the page asks of the public address stops here and is noted; nothing leaves the machine.
        const reached = await intercept(app.port, `${PUBLIC}/*`);
        await page.eval(`window.__replyNetworkViolations=[];document.addEventListener('securitypolicyviolation',e=>window.__replyNetworkViolations.push({uri:e.blockedURI,directive:e.effectiveDirective}));void 0`);
        const nothingSent = (what: string) => equal(JSON.stringify([connections, ...reached.requests]), '[0]', what);
        for (const setting of ['off', 'cached', 'live']) {
          await invoke(page, 'save_settings', { patch: { webSearch: setting } });
          await page.click(css('.list .item').hasText(`Remote reply ${setting}`));
          await page.waitVisible(css(`.md a[href='${PUBLIC}/releases/latest']`).hasText('Remote image'));
          if (setting !== 'live') {
            for (const [file, label] of [['image.png', 'Direct image'], ['video.mp4', 'Direct video'], ['audio.mp3', 'Direct audio']]) {
              await page.waitVisible(css(`.md a[href='${PUBLIC}/${file}']`).hasText(label!));
            }
          }
          equal(await page.count(css('.md :is(img, video, audio, source, iframe, object, embed, [src], [poster], [srcset])')), 0, 'untrusted reply media do not mount as resource elements');
          for (const words of ['Remote background', 'Remote font', 'Private font']) await page.waitVisible(css('.md p').hasText(words));
          await pause(0.3);
          await asksForNothing(page);
          equal(await page.count(css('.visual-frame')), 0, 'reading a reply never opens a visual page');
          nothingSent(`Web search ${setting} sends no image, background, import, font or media of a reply from the main document`);
          await policyBlocks(page, setting, own);
          await asksForNothing(page);
          nothingSent(`Web search ${setting} sends no background, import or font of a style that did reach the main document`);
        }
        reached.close();
        await stop(app);
        ctx.notes.push("With Web search off, Cached or Live, a reply's images, styles, fonts, video and audio reached neither the page nor the fixture, and the same style put in the page was blocked by Faber's own policy.");
      } finally {
        server.close();
      }
    },
  },
];
