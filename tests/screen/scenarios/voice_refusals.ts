// Ported from testkit/src/screen/voice.rs: who may not hear the microphone or see the camera. The microphone is a WAV file
// (Chromium's own fake device), and the permission still goes through the app's rule: the switch that answers the prompt by
// itself is not used.
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { type Ctx, fixtures } from '../driver/app.ts';
import { ensure, equal, eventually, invoke, type Scenario } from '../driver/helpers.ts';
import { css, type Page } from '../driver/page.ts';
import type { Launch } from '../driver/sandbox.ts';
import { goTo, openBrowser, probe, startSite } from '../driver/site.ts';

/** The clip goes into the sandbox: a repository path may hold a space. */
function withClip(ctx: Ctx): Launch {
  const clip = path.join(ctx.sandbox.dir, 'clip.wav');
  copyFileSync(path.join(fixtures, 'voice/pt-package.wav'), clip);
  return { args: ['--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${clip}%noloop`] };
}

/** A refusal is only proven where a device exists to refuse: without one every request ends before any permission is asked. */
async function needDevices(page: Page): Promise<void> {
  const kinds = String(await page.eval("navigator.mediaDevices.enumerateDevices().then(d => d.map(x => x.kind).join(' '), e => e.name)"));
  ensure(kinds.includes('audioinput') && kinds.includes('videoinput'), `this machine gives the screen no microphone and camera to refuse (${JSON.stringify(kinds)})`);
}

/** An answer's own page asks for the microphone and tells the screen what it was answered. */
const ASKING_PAGE = `\`\`\`html
<title>Asks</title><p>Asking</p>
<script>
const say = r => parent.postMessage({ micResult: r }, '*');
if (!navigator.mediaDevices?.getUserMedia) say('no-api');
else navigator.mediaDevices.getUserMedia({ audio: true }).then(s => { s.getTracks().forEach(t => t.stop()); say('granted'); }, e => say(e.name));
</script>
\`\`\``;

export const scenarios: Scenario[] = [
  {
    name: 'voice: a page in the browser pane that asks for the microphone is refused',
    async run(ctx) {
      const site = await startSite();
      try {
        const app = await openBrowser(ctx, 'en', withClip(ctx));
        const { page } = app;
        await needDevices(page);
        await goTo(page, site.url('/mic'));
        await page.waitFor('the page in the pane', "!document.querySelector('.site-empty')");
        let answer = '';
        await eventually('the page to hear the answer to its request', 15_000, async () => {
          answer = (await probe(page).catch(() => ({}) as { page?: { text?: string } })).page?.text ?? '';
          return answer.includes('mic: ');
        });
        ensure(answer.includes('mic: NotAllowedError'), `a page in the browser pane must be refused the microphone: ${JSON.stringify(answer)}`);
        await ctx.close(app);
      } finally {
        site.close();
      }
    },
  },
  {
    name: 'voice: a visual answer, the agent\'s app pane and the camera on the main screen are refused',
    async run(ctx) {
      ctx.writeSettings({ language: 'en', setup: 'done', appearance: { base: 'sala' }, tutorialDone: true });
      const folder = path.join(ctx.sandbox.data, 'conversations');
      mkdirSync(folder, { recursive: true });
      writeFileSync(path.join(folder, 'asks.json'), JSON.stringify({
        id: 'asks', title: 'Asks', area: 'chat', sessions: {}, createdAt: 1, updatedAt: 2,
        messages: [{ id: 'asks-1', role: 'assistant', text: ASKING_PAGE, at: 1, vendor: 'claude', status: 'done' }],
      }));
      const app = await ctx.launch(withClip(ctx));
      const { page } = app;
      await needDevices(page);
      // The camera, from the screen itself: nobody gets it, not even the page that may use the microphone.
      equal(await page.eval("navigator.mediaDevices.getUserMedia({ video: true }).then(() => 'granted', e => e.name)"), 'NotAllowedError', 'the main screen asking for the camera');
      // The answer's page, in its sandboxed frame.
      await page.eval("window.__asked = []; window.addEventListener('message', e => { if (e.data?.micResult) window.__asked.push(e.data.micResult); }); void 0");
      await page.click(css('.list .item').hasText('Asks'));
      await page.waitCount(css('.visual-card'), 1);
      await page.eval("document.querySelector('.visual-card .visual-open').click(); void 0");
      await page.waitFor("the answer's page to hear the answer to its request", 'window.__asked.length > 0');
      // A refusal by policy is NotAllowedError, and by the opaque origin of the sandboxed frame SecurityError: both are no.
      const asked = await page.eval('window.__asked[0]');
      ensure(asked === 'NotAllowedError' || asked === 'SecurityError', `a visual answer's frame asking for the microphone: ${String(asked)}`);
      // The agent's app pane: the screen's own origin in a view the agent drives. The first read of a new app view may be told
      // to read again while the screen inside mounts.
      let said: unknown;
      for (let i = 0; i < 5 && said === undefined; i++) {
        try {
          const answer = await invoke<{ text: string }>(page, 'test_app_control', { input: { app: 'faber-test', action: 'mic' }, owner: 'mic-proof' });
          said = JSON.parse(answer.text);
        } catch (error) {
          if (i === 4) throw error;
          await new Promise((done) => setTimeout(done, 1000));
        }
      }
      ensure(isDeepStrictEqual(said, { microphone: 'NotAllowedError', camera: 'NotAllowedError' }), `the agent's app pane: ${JSON.stringify(said)}`);
      await ctx.close(app);
    },
  },
];
