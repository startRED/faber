// Ported from testkit/src/screen/setup.rs: the account cards of the first run, end to end: connecting an installed CLI,
// installing one from a loopback release, going on with none, memory with the first run open, and that closing it leaves no
// process or file behind.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { type Ctx, fixtures, type Opened } from '../driver/app.ts';
import { resize, saved, settingsFile } from '../driver/elements.ts';
import { ask, ensure, equal, eventually, invoke, pause, QUESTION, type Scenario } from '../driver/helpers.ts';
import { css, type Page } from '../driver/page.ts';
import { AGY_PROGRAM, type Release, serveRelease } from '../driver/release.ts';
import type { Launch } from '../driver/sandbox.ts';

const BUDGET_MB = 500;
const recording = (name: string) => path.join(fixtures, 'setup', name);
const claudeInstalled = (release: Release): Launch => ({ claude: 'fake', codex: 'off', recording: recording('claude.setup.json'), setupSource: release.origin });
/** ChatGPT is not installed: its program arrives from the loopback release. */
const codexMissing = (release: Release): Launch => ({ claude: 'off', codex: 'absent', recording: recording('codex.setup.json'), setupSource: release.origin });

/** The state every setup scenario starts from: the guide is due, a release server is up, and Claude is signed in when `connected`. */
async function withRelease(ctx: Ctx, connected: boolean, run: (release: Release) => Promise<void>): Promise<void> {
  ctx.writeSettings({ language: 'en' });
  const release = await serveRelease(ctx);
  if (connected) writeFileSync(path.join(ctx.sandbox.state, 'claude.signed-in'), 'true');
  try {
    await run(release);
  } finally {
    release.close();
  }
}

const card = (vendor: string) => css(`.setup-card[data-vendor="${vendor}"]`);
const guide = css('.fr-stage');
const lines = (ctx: Ctx) => ctx.records().map((r) => r.args.join(' '));

/** Waits for the dialog and, in the first run, opens "Customize installation", where the account cards are. */
async function waitForGuide(page: Page): Promise<void> {
  await page.waitVisible(guide);
  if ((await page.count(css(".first-more[aria-expanded='false']"))) > 0) {
    await page.click(css('.first-more'));
    await page.waitVisible(css('.first-install .picks'));
  }
}

const clickInGuide = async (page: Page, key: string) => page.click(guide.role('button', await page.textOf(key)).exact());
const actionOf = async (page: Page, vendor: string, key: string) => card(vendor).role('button', await page.textOf(key)).exact();

async function connected(page: Page, vendor: string): Promise<void> {
  await page.waitVisible(card(vendor).text(await page.textOf('setup.connected')).exact());
  for (const key of ['setup.install', 'setup.signIn']) equal(await page.count(await actionOf(page, vendor, key)), 0, `${vendor} must not offer ${key} once connected`);
}

/** Continue on the first run, which starts the first conversation. */
async function finish(page: Page): Promise<void> {
  await clickInGuide(page, 'first.continue');
  await page.waitGone(guide);
}

async function skipTour(page: Page): Promise<void> {
  await page.waitVisible(css('.coach'));
  await page.press('Escape');
  await page.waitGone(css('.tour'));
}

async function readyToChat(page: Page): Promise<void> {
  await page.waitVisible(await page.named('heading', 'empty.chatTitle'));
  equal(await page.isDisabled(await page.labelled('composer.message')), false, 'the composer is enabled right after setup');
}

async function answered(page: Page, word: string): Promise<void> {
  await ask(page, QUESTION);
  await page.waitVisible((await page.named('article', 'answer.label')).text(word));
}

/** ChatGPT's card is open and its program is not installed: installs it from the loopback release, signs in, and waits
 * until the card says it is connected. */
async function installAndConnectCodex(ctx: Ctx, page: Page, release: Release): Promise<void> {
  await page.waitVisible(card('codex').text(await page.textOf('setup.notInstalled')).exact());
  await page.click(await actionOf(page, 'codex', 'setup.install'));
  const signIn = await actionOf(page, 'codex', 'setup.signIn');
  await page.waitVisible(signIn).catch(async (error: Error) => {
    throw new Error(`${error.message}; card: ${String(await page.eval(`document.querySelector('.setup-card[data-vendor="codex"]')?.textContent`))}; asked: ${release.requests.join(', ')}; ran: ${lines(ctx).join(' | ')}; data: ${readdirSync(ctx.sandbox.data, { recursive: true }).map(String).filter((n) => /bin|tmp|download|codex|log/i.test(n)).join(', ')}; screen: ${String(await page.eval("document.querySelector('.fr-stage')?.innerText"))}`);
  });
  ensure(readFileSync(path.join(ctx.sandbox.data, 'bin/codex.exe')).equals(release.payload), 'the served executable must be the installed CLI');
  ensure(release.requests.includes('/codex.zip'), `the archive should have been downloaded: ${release.requests.join(', ')}`);
  await page.click(signIn);
  const marker = path.join(ctx.sandbox.state, 'codex.signed-in');
  await eventually('the fake sign-in to complete', 15_000, () => {
    try {
      return readFileSync(marker).length > 0;
    } catch {
      return false;
    }
  });
  const again = await actionOf(page, 'codex', 'setup.checkAgain');
  if (await page.isVisible(again)) await page.click(again);
  await connected(page, 'codex');
  const ran = lines(ctx);
  ensure(ran.includes('login'), `the guide should sign in: ${ran.join(', ')}`);
  ensure(ran.includes('login status'), `the guide should check the sign-in: ${ran.join(', ')}`);
}

/** Three samples of the app's whole tree, held to the budget. */
async function measure(ctx: Ctx, app: Opened, what: string): Promise<void> {
  const samples: number[] = [];
  for (let i = 0; i < 3; i++) samples.push(await ctx.screenMemoryMb(app));
  const shown = samples.map((mb) => mb.toFixed(1)).join(', ');
  ctx.notes.push(`${what}: ${shown} MB`);
  ensure(Math.max(...samples) <= BUDGET_MB, `${what}: ${shown} MB; limit ${BUDGET_MB} MB`);
}

export const scenarios: Scenario[] = [
  {
    name: 'setup: picked actions remain visible at 720x480',
    run: (ctx) => withRelease(ctx, false, async (release) => {
      const app = await ctx.launch({ claude: 'fake', codex: 'absent', recording: recording('claude.setup.json'), setupSource: release.origin });
      const { page } = app;
      await waitForGuide(page);
      await resize(page, 720, 480);
      for (const [choice, action] of [['setup.claude', 'setup.signIn'], ['setup.chatgpt', 'setup.install']] as const) {
        const label = JSON.stringify(await page.textOf(choice));
        const pick = `[...document.querySelectorAll('.pick')].find(b => b.querySelector('.pick-name').textContent.trim() === ${label}).click()`;
        await page.eval(pick);
        await page.waitVisible(guide.role('button', await page.textOf(action)).exact());
        const words = JSON.stringify(await page.textOf(action));
        await page.waitFor(`${action} inside the window`,
          `(() => { const b = [...document.querySelectorAll('.setup-card-actions button')].find(x => x.textContent.trim() === ${words}); const r = b.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.right <= innerWidth; })()`);
        await page.eval(pick);
      }
      await ctx.close(app);
    }),
  },
  {
    // Without `agy`, Antigravity is offered like the other two: Install fetches its manifest and the program it names, places
    // it in its installer's folder, runs its setup, and the card offers Sign in. French is the step's longest language, and
    // 720 px its narrowest window.
    name: 'setup: without agy, Antigravity installs from its official source and signs in, in French at 720 px',
    async run(ctx) {
      ctx.writeSettings({ language: 'fr' });
      const release = await serveRelease(ctx);
      const launch: Launch = { ...claudeInstalled(release), gemini: 'absent' };
      try {
        let app = await ctx.launch(launch);
        let { page } = app;
        await waitForGuide(page);
        await resize(page, 720, 480);
        const pick = guide.role('button', await page.textOf('setup.antigravity')).exact();
        await page.waitVisible(pick);
        await page.click(pick);
        await page.waitVisible(card('gemini').text(await page.textOf('setup.notInstalled')).exact());
        await page.waitVisible(card('gemini').text(await page.textOf('setup.antigravityPlan')).exact());
        const install = await actionOf(page, 'gemini', 'setup.install');
        await page.waitVisible(install);
        const fits = `(() => { const b = document.querySelector('.setup-card[data-vendor="gemini"] .setup-card-actions button').getBoundingClientRect(), box = document.querySelector('.firstrun'); return b.top >= 0 && b.bottom <= innerHeight && b.right <= innerWidth && box.scrollWidth <= box.clientWidth; })()`;
        await page.waitFor("Antigravity's Install inside the window, nothing wider than it", fits);
        await ctx.shot(app, 'setup-antigravity-install-fr-720');
        // 720 px is the narrowest the window can be, so that and a wide window are the two to see.
        await resize(page, 1280, 800);
        await ctx.shot(app, 'setup-antigravity-install-fr-1280');
        await resize(page, 720, 480);
        await page.click(install);

        const signIn = await actionOf(page, 'gemini', 'setup.signIn');
        await page.waitVisible(signIn);
        // Install fades out as Sign in fades in; the picture is of the card once both have finished.
        await page.waitFor("the card's animations to finish", "document.getAnimations().every(a => a.playState !== 'running')");
        await pause(0.3);
        const installed = readFileSync(path.join(ctx.sandbox.profile, 'AppData/Local/agy/bin/agy.exe'));
        ensure(installed.equals(release.payload), 'the served program must be the installed agy.exe');
        ensure(release.requests.some((r) => r.startsWith('/manifests/windows_')), `the manifest should have been read: ${release.requests.join(', ')}`);
        ensure(release.requests.includes(AGY_PROGRAM), `the program should have been downloaded: ${release.requests.join(', ')}`);
        ensure(lines(ctx).includes('install'), `agy.exe install should have run, as the official installer does: ${lines(ctx).join(', ')}`);
        await page.waitFor("Antigravity's sign-in inside the window, nothing wider than it", fits);
        await ctx.shot(app, 'setup-antigravity-fr-720');
        await resize(page, 1280, 800);
        await ctx.shot(app, 'setup-antigravity-fr-1280');
        ensure(statSync(path.join(ctx.sandbox.data, 'agy-check')).isDirectory(), "the sign-in check runs in a scratch folder inside Faber's data");
        await page.click(signIn);
        const marker = path.join(ctx.sandbox.state, 'gemini.signed-in');
        await eventually('the fake Antigravity sign-in to complete', 15_000, () => existsSync(marker));
        const again = await actionOf(page, 'gemini', 'setup.checkAgain');
        if (await page.isVisible(again)) await page.click(again);
        await connected(page, 'gemini');
        await finish(page);
        await skipTour(page);
        await readyToChat(page);
        const group = css('.model-menu .model-group.gemini').hasText('Antigravity');
        const model = css('.model-content .model-option').hasText('Gemini 4 Neon');
        await page.click(css('.composer .model-chip'));
        await page.waitVisible(group);
        await page.click(group);
        await page.waitVisible(model).catch(async (error: Error) => {
          const state = await invoke<{ antigravityModels?: unknown }>(page, 'state');
          throw new Error(`${error.message}; menu: ${String(await page.eval("document.querySelector('.model-menu')?.innerText"))}; the engine's Antigravity models: ${JSON.stringify(state.antigravityModels)}`);
        });
        await page.waitFor('the Antigravity mark in the model menu', "document.querySelector('.model-menu .model-group.gemini .mk.gemini')?.getBoundingClientRect().width > 0");
        await ctx.shot(app, 'composer-antigravity-fr-desktop');
        await page.press('Escape');
        await resize(page, 390, 844);
        await page.click(css('.composer .model-chip'));
        await page.waitVisible(group);
        await page.click(group);
        await ctx.shot(app, 'composer-antigravity-fr-phone');
        await ctx.close(app);
        app = await ctx.launch(launch);
        page = app.page;
        await readyToChat(page);
        await page.click(css('.composer .model-chip'));
        await page.waitVisible(group);
        await page.click(group);
        await page.waitVisible(model);
        await ctx.close(app);
      } finally {
        release.close();
      }
    },
  },
  {
    name: 'C5.1: installed signed-in Claude connects without reinstalling and answers the first question',
    run: (ctx) => withRelease(ctx, true, async (release) => {
      const app = await ctx.launch(claudeInstalled(release));
      const { page } = app;
      await waitForGuide(page);
      await clickInGuide(page, 'setup.claude');
      await connected(page, 'claude');
      equal(release.requests.length, 0, `an existing CLI must not be downloaded again: ${release.requests.join(', ')}`);
      const ran = lines(ctx);
      ensure(ran.includes('auth status'), `the guide should check the sign-in: ${ran.join(', ')}`);
      ensure(!ran.includes('auth login'), `the guide must not sign in again: ${ran.join(', ')}`);
      await finish(page);
      await skipTour(page);
      await readyToChat(page);
      await answered(page, 'Rayleigh');
      await ctx.close(app);
    }),
  },
  {
    name: 'C5.2: missing ChatGPT installs from loopback, signs in and answers without reopening',
    run: (ctx) => withRelease(ctx, false, async (release) => {
      const app = await ctx.launch(codexMissing(release));
      const { page } = app;
      await waitForGuide(page);
      await clickInGuide(page, 'setup.chatgpt');
      await installAndConnectCodex(ctx, page, release);
      await finish(page);
      await skipTour(page);
      await readyToChat(page);
      await answered(page, 'scatter');
      ensure((await page.eval('1')) === 1, 'the original app must still be running');
      await ctx.close(app);
    }),
  },
  {
    name: 'C5.3: Continue with no AI persists, shows connection guidance and never reopens setup automatically',
    run: (ctx) => withRelease(ctx, false, async (release) => {
      let app = await ctx.launch({ setupSource: release.origin });
      await waitForGuide(app.page);
      // No AI picked: Continue goes on all the same, and with no AI connected there is no tutorial to follow it.
      await finish(app.page);
      for (let launch = 0; launch < 2; launch++) {
        const { page } = app;
        await page.waitVisible(await page.named('heading', 'empty.noAiTitle'));
        const body = await page.innerText(css('.empty p'));
        equal(body, await page.textOf('empty.noAiBody'), 'no-subscription guidance');
        ensure(!body.includes('Settings') && !body.includes(await page.textOf('set.subscriptions')), `it should not name a Settings path: ${body}`);
        ensure(!['restart', 'reopen', 'relaunch'].some((w) => body.toLowerCase().includes(w)), `it should not ask to restart: ${body}`);
        equal(await page.count(guide), 0, 'the saved choice must suppress the guide');
        equal(await page.count(css('.tour')), 0, 'with no AI there is no tutorial');
        await saved(ctx, 'the setup decision to be durable before closing', (s) => s.setup === 'skipped');
        await ctx.close(app);
        if (launch === 0) app = await ctx.launch({ setupSource: release.origin });
      }
      equal(release.requests.length, 0, `nothing may be downloaded: ${release.requests.join(', ')}`);
      equal(lines(ctx).join(', '), '', 'going on with no AI must not start a CLI');
    }),
  },
  {
    name: 'C5.4: the first run with its account cards open, with no conversation, uses at most 500 MB',
    run: (ctx) => withRelease(ctx, false, async (release) => {
      const app = await ctx.launch({ setupSource: release.origin });
      await waitForGuide(app.page);
      await pause(1);
      await measure(ctx, app, 'open first run with its account cards');
      equal(lines(ctx).join(', '), '', 'opening the first run must not keep an idle CLI alive');
      await ctx.close(app);
    }),
  },
  {
    name: 'C5.5: closing the guide leaves no setup child or external writes',
    run: (ctx) => withRelease(ctx, true, async (release) => {
      const app = await ctx.launch(claudeInstalled(release));
      await waitForGuide(app.page);
      await clickInGuide(app.page, 'setup.claude');
      await connected(app.page, 'claude');
      // Closes while the guide itself is still open, and waits for the status and login children to stop.
      await ctx.close(app);
      await ctx.gone(5000);
    }),
  },
  {
    name: 'first run: no AI to the end shows no tutorial, and connecting an account afterwards starts it',
    run: (ctx) => withRelease(ctx, false, async (release) => {
      const app = await ctx.launch(codexMissing(release));
      const { page } = app;
      await waitForGuide(page);
      await finish(page);
      // With no AI connected the new conversation gives way to the empty state, and the tutorial does not start.
      await page.waitVisible(await page.named('heading', 'empty.noAiTitle'));
      equal(await page.count(css('.composer')), 0, 'no composer with no AI');
      await pause(0.5);
      equal(await page.count(css('.tour')), 0, 'no tutorial with no AI');
      // The button of the empty state opens the account cards in their plain mode; connecting there brings the tutorial.
      await page.click(await page.named('button', 'empty.noAiButton'));
      await waitForGuide(page);
      await clickInGuide(page, 'setup.chatgpt');
      await installAndConnectCodex(ctx, page, release);
      await page.click(guide.role('button', await page.textOf('setup.close')).exact());
      await skipTour(page);
      await saved(ctx, 'the end of the tutorial to be saved', (s) => s.tutorialDone === true);
      // Asking Codex for its limits and models starts app servers: they ask again only while the models are missing.
      const servers = ctx.records().filter((r) => r.args[0] === 'app-server').length;
      ensure(servers <= 3, `Codex was asked for its models too often: ${servers} app servers`);
      await ctx.close(app);
    }),
  },
  {
    name: 'reconnecting an account saves the setup choice and keeps the finished tutorial and the first-run answers',
    async run(ctx) {
      // A person who skipped the accounts long ago, finished the tutorial, and answered the first-run question.
      const kept = { base: 'oficina', textSize: 16 };
      ctx.writeSettings({ language: 'en', setup: 'skipped', appearance: kept, experience: 'experienced', tutorialDone: true });
      const release = await serveRelease(ctx);
      try {
        const app = await ctx.launch(codexMissing(release));
        const { page } = app;
        const open = await page.named('button', 'empty.noAiButton');
        await page.waitVisible(open);
        await page.click(open);
        await waitForGuide(page);
        await clickInGuide(page, 'setup.chatgpt');
        await installAndConnectCodex(ctx, page, release);
        await page.click(guide.role('button', await page.textOf('setup.close')).exact());
        await page.waitGone(guide);
        // The decision is saved, and what the first run stored is as it was: a finished tutorial is not taught again.
        await saved(ctx, 'the setup choice to be saved', (s) => s.setup === 'done');
        const settings = settingsFile(ctx);
        equal(JSON.stringify(settings.appearance), JSON.stringify(kept), 'the saved look');
        equal(settings.experience, 'experienced', 'the answer to the question about AI');
        equal(settings.tutorialDone, true, 'the finished tutorial');
        await pause(1);
        equal(await page.count(css('.tour')), 0, 'a finished tutorial never starts again');
        await ctx.close(app);
      } finally {
        release.close();
      }
    },
  },
];
