// Faber goes to another disk and works there: the whole way with the real app, which closes and opens again by itself.
// `FABER_UI_DISK`: a folder of another disk to move to, for a proof on a PC with two; it is made and removed here.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Ctx, Opened } from '../driver/app.ts';
import { Cdp } from '../driver/cdp.ts';
import { git, gitProject } from '../driver/git.ts';
import { ask, claudeChat, ensure, equal, eventually, invoke, pause, QUESTION, type Scenario, setSize } from '../driver/helpers.ts';
import { css, type Loc } from '../driver/page.ts';
import { en } from '../../../ui/locales/en.ts';
import type { PlaceStatus } from '../../../src/shared/host.ts';

type Saved = { copy?: { path: string }; sessions?: Record<string, string>; messages: { role: string; text: string; note?: string }[] };
/** The conversation of the project: the only one. */
const fileIn = (data: string): string | undefined => {
  const folder = path.join(data, 'conversations');
  const name = existsSync(folder) ? readdirSync(folder).find((one) => /^[0-9a-f-]{36}\.json$/.test(one)) : undefined;
  return name && path.join(folder, name);
};
const saved = (data: string): Saved => JSON.parse(readFileSync(fileIn(data) ?? '', 'utf8')) as Saved;
/** The small window of a move or of a disk that is away. */
const small = async (port: number): Promise<Cdp> => {
  let page: Cdp | undefined;
  await eventually('the window of the move', 60_000, async () => {
    page = await Cdp.connect(port, 500, /^data:text\/html/).catch(() => undefined);
    return page !== undefined && (await page.eval<string>('document.body.innerText').catch(() => '')) !== '';
  });
  return page as Cdp;
};
const status = (app: Opened): Promise<PlaceStatus> => invoke<PlaceStatus>(app.page, 'place_status');

async function openStorage({ page }: Opened): Promise<void> {
  await setSize(page, 1280, 800);
  await page.press('Control+,');
  await page.waitVisible(css('[data-opt="set-place"]'));
  await page.eval('document.querySelector(\'[data-opt="set-place"]\').scrollIntoView({ block: "start" })');
}
/** The project's conversation answers one more message, in the session it had. */
async function goesOn(app: Opened, data: string): Promise<void> {
  const { page } = app;
  await setSize(page, 1280, 800);
  if (await page.count(css('[data-opt="set-place"]'))) await page.press('Escape');
  const projects = (await page.named('button', 'area.projects')).exact();
  await page.waitVisible(projects);
  await page.click(projects);
  const had = fileIn(data) === undefined ? undefined : saved(data);
  const project = css('.prow .item').hasText('Demo');
  await page.waitVisible(project);
  const chat = css('.proj-chats .item');
  if (had) {
    if ((await page.attr(project, 'aria-expanded')) !== 'true') await page.click(project);
    await page.click(chat);
  } else await page.click(project);
  await ask(page, QUESTION);
  await eventually('the answer in the file', 60_000, () => {
    if (fileIn(data) === undefined) return false;
    const { messages } = saved(data);
    return messages.length === (had?.messages.length ?? 0) + 2 && !!messages.at(-1)?.text && (messages.at(-1) as { status?: string }).status === 'done';
  });
  const now = saved(data);
  equal(now.messages.at(-1)?.note, undefined, 'the CLI went on with its own session, nothing was told again');
  if (had) equal(now.sessions?.claude, had.sessions?.claude, 'the same session');
  ensure(now.copy && existsSync(path.join(now.copy.path, 'fixture')) && now.copy.path.startsWith(path.join(data, 'copies')), `it works in its copy: ${now.copy?.path}`);
}

/** Presses the button that moves Faber. While something still runs (a title being written) Faber says so and stays: again then. */
async function moves(app: Opened, go: Loc, began: () => boolean): Promise<void> {
  await app.page.click(go);
  await eventually('the move to begin', 60_000, async () => {
    if (began()) return true;
    // A window that is closing may never answer.
    const said = await Promise.race([app.page.eval<string>(`document.querySelector('.store-note[role=alert]')?.textContent ?? ''`).catch(() => ''), pause(1).then(() => '')]);
    if (said === en['error.place.working']) await Promise.race([app.page.click(go).catch(() => {}), pause(1)]);
    else ensure(said === '', `it did not move: ${said}`);
    return began();
  });
}

export const scenarios: Scenario[] = [
  {
    name: 'place: Faber moves to another disk, goes on with an old conversation in its copy, survives a cut and a disk that is away, and comes back',
    async run(ctx: Ctx) {
      const config = ctx.sandbox.placed();
      const usual = ctx.sandbox.data;
      const { repo, launch } = gitProject(ctx);
      const settings = path.join(usual, 'settings.json');
      // One model by name: the choice by itself asks a CLI that answers one thing only, and waits for it.
      writeFileSync(settings, JSON.stringify({ ...(JSON.parse(readFileSync(settings, 'utf8')) as object), defaultModel: { vendor: 'claude', model: 'claude-haiku-5-5', effort: 'low' } }));
      // Enough files for a move that can be cut in the middle.
      for (let folder = 0; folder < 40; folder++) {
        mkdirSync(path.join(usual, 'attachments', `kept-${folder}`), { recursive: true });
        for (let file = 0; file < 100; file++) writeFileSync(path.join(usual, 'attachments', `kept-${folder}`, `${file}.txt`), `${folder} ${file}`.repeat(200));
      }
      const disk = process.env.FABER_UI_DISK ? mkdtempSync(path.join(process.env.FABER_UI_DISK, 'faber-place-')) : path.join(ctx.sandbox.dir, 'disk');
      mkdirSync(disk, { recursive: true });
      const home = path.join(disk, 'Faber');
      const data = path.join(home, 'data');
      const options = { ...claudeChat(), ...launch, place: { pick: disk } };
      try {
        let app = await ctx.launch(options);
        const { port } = app;
        await goesOn(app, usual);
        await openStorage(app);
        await app.page.click(await app.page.named('button', 'set.place.change'));
        const go = await app.page.named('button', 'set.place.go');
        await app.page.waitEnabled(go);
        await ctx.shot(app, 'place-ask');
        await moves(app, go, () => existsSync(data));

        // The lights go out while it copies.
        let window = await small(port);
        await eventually('files at the new place', 30_000, () => existsSync(path.join(data, 'attachments', 'kept-3')));
        await window.screenshot(path.join(ctx.shots, 'place-moving.png'));
        process.kill(await Cdp.owner(port));
        window.close();
        await pause(1);
        ensure(existsSync(data), 'it was cut in the middle');
        app = await ctx.launch(options);
        let now = await status(app);
        equal(now.folder, usual, 'the old place goes on');
        equal(now.last?.stopped, 'interrupted', 'and the person is told why');
        ensure(!existsSync(data), 'what the cut move wrote is gone');
        await goesOn(app, usual);

        await openStorage(app);
        await ctx.shot(app, 'place-stopped');
        await app.page.click(await app.page.named('button', 'set.place.change'));
        await app.page.waitEnabled(go);
        await moves(app, go, () => existsSync(data));
        app = await ctx.follow(app.port, undefined, 240_000);
        now = await status(app);
        equal(now.folder, home, 'it opened at the new place');
        equal(now.old[0]?.folder, usual, 'the old one waits to be deleted');
        const asBefore = readFileSync(fileIn(usual) ?? '', 'utf8');
        await goesOn(app, data);
        equal(readFileSync(fileIn(usual) ?? '', 'utf8'), asBefore, 'nothing is written in the old place');
        ensure(git(repo, 'worktree', 'list', '--porcelain').toLowerCase().includes((saved(data).copy?.path ?? '?').replaceAll('\\', '/').toLowerCase()), 'git knows where the copy is');

        await openStorage(app);
        await app.page.click(await app.page.named('button', 'set.place.oldRemove'));
        await ctx.shot(app, 'place-old');
        await app.page.click(css('.store-ask .btn.danger'));
        await app.page.waitGone(css('[data-opt="set-place-old"]'));
        ensure(!existsSync(usual), 'the old files are gone');
        equal(readdirSync(config).join(), 'Faber-place.json', 'one small file is left');
        await ctx.close(app);

        // The disk is away, then it comes back.
        // Windows holds the folder of a program for a moment after it ended.
        await eventually('the disk to be free', 15_000, () => { try { renameSync(home, `${home}-away`); return true; } catch { return false; } });
        ctx.lastPort = 0;
        const opening = ctx.launch(options);
        opening.catch(() => {});
        window = await small(await portOf(ctx));
        ensure((await window.eval<string>('document.body.innerText')).includes(home), 'it says which folder is missing');
        await window.screenshot(path.join(ctx.shots, 'place-away.png'));
        ensure(!existsSync(usual) && !existsSync(home), 'and opens nothing empty');
        window.close();
        renameSync(`${home}-away`, home);
        app = await opening;
        await goesOn(app, data);

        await openStorage(app);
        await app.page.click(await app.page.named('button', 'set.place.usual'));
        await app.page.waitEnabled(go);
        await moves(app, go, () => existsSync(usual));
        app = await ctx.follow(app.port, undefined, 240_000);
        now = await status(app);
        equal(now.folder, usual, `back at the usual place: ${JSON.stringify(now.last)}`);
        await goesOn(app, usual);
        await ctx.leave(app);
      } finally {
        if (process.env.FABER_UI_DISK) rmSync(disk, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
      }
    },
  },
  {
    name: 'place: the first start in the folder the installer was told, and the next one',
    async run(ctx: Ctx) {
      const config = ctx.sandbox.placed();
      const home = path.join(ctx.sandbox.dir, "My 'things'", 'Faber data');
      const data = path.join(home, 'data');
      rmSync(ctx.sandbox.data, { recursive: true, force: true });
      mkdirSync(home, { recursive: true });
      writeFileSync(path.join(config, 'Faber-place.json'), JSON.stringify({ version: 1, data, fresh: true }));
      const options = { ...claudeChat(), place: { pick: home } };
      let app = await ctx.launch(options);
      equal((await status(app)).folder, home, 'it lives there');
      await ctx.close(app);
      equal(readFileSync(path.join(config, 'Faber-place.json'), 'utf8'), JSON.stringify({ version: 1, data }), 'and from now on expects its data there');
      equal(readdirSync(config).join(), 'Faber-place.json', 'nothing went to the usual place');
      app = await ctx.launch(options);
      equal((await status(app)).folder, home, 'again');
      await ctx.leave(app);
    },
  },
];
/** The port of a launch that has not opened its window yet. */
async function portOf(ctx: Ctx): Promise<number> {
  await eventually('the launch to begin', 10_000, () => ctx.lastPort !== 0);
  return ctx.lastPort;
}
