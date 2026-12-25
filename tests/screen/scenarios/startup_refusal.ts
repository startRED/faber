// Ported from testkit/src/screen/startup_refusal.rs: a start Faber refuses because of its folders ends by itself, says
// which folder and why, and changes nothing of the person's. The window of the refusal never opens in a hidden run.
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { open as openChatFolder } from '../../../src/store/workspace/relocation.ts';
import type { Ctx } from '../driver/app.ts';
import { ensure, equal, eventually, noCli, type Scenario, startSettings } from '../driver/helpers.ts';
import { gone, spawnApp, stop } from '../driver/spawn.ts';

/** Starts Faber and reads how it gave up: exit code 1, the reason and the folder on the error stream. */
async function refuses(ctx: Ctx, what: string, reason: string, place: string): Promise<void> {
  const app = spawnApp(ctx, noCli());
  try {
    await eventually(`${what}: Faber to give up by itself`, 90_000, () => gone(app.child));
    const said = `Faber did not start: ${reason}: ${place}`;
    // The stream can end a moment after the process.
    await eventually('the reason', 5000, () => app.stderr().includes(said)).catch(() => {});
    ensure(app.child.exitCode === 1 && app.stderr().includes(said),
      `${what}: ended with ${app.child.exitCode ?? app.child.signalCode}, without "${said}". stderr: ${app.stderr()}`);
  } finally {
    await stop(app);
  }
}

export const scenarios: Scenario[] = [
  {
    name: "a start refused over Faber's folders says which folder and why, and ends without a crash",
    async run(ctx) {
      startSettings(ctx, 'en');
      const data = ctx.sandbox.data;
      const work = path.join(path.dirname(data), 'data-chat-work');
      const aside = path.join(path.dirname(data), 'aside');
      const record = path.join(data, 'chat-workspace.json');
      (await openChatFolder(data, work)).held.close();
      writeFileSync(path.join(work, 'answer.txt'), 'kept');
      const before = readFileSync(record);

      renameSync(data, aside);
      await refuses(ctx, 'the data folder was deleted and the work folder left', 'leftover', work);
      rmSync(data, { recursive: true, force: true });
      renameSync(aside, data);

      renameSync(work, aside);
      await refuses(ctx, 'the work folder is gone', 'missing', work);
      ensure(!existsSync(work), 'a missing work folder was replaced by an empty one');

      mkdirSync(work);
      copyFileSync(path.join(aside, 'answer.txt'), path.join(work, 'answer.txt'));
      await refuses(ctx, 'the work folder is a copy', 'copied', work);
      rmSync(work, { recursive: true, force: true });
      renameSync(aside, work);

      writeFileSync(record, '');
      await refuses(ctx, 'the record is empty', 'damaged', record);
      const log = readFileSync(path.join(data, 'startup.log'), 'utf8');
      ensure(log.includes('refused damaged chat-workspace.json'), `startup.log does not say why: ${log}`);
      writeFileSync(record, before);

      renameSync(data, aside);
      symlinkSync(aside, data, 'junction');
      await refuses(ctx, 'the data folder is a link', 'link', data);
      // Removes the junction only, never what it points to.
      rmdirSync(data);
      renameSync(aside, data);

      // Nothing was lost on the way: with every folder back in its place Faber opens on the same work.
      equal(readFileSync(record).toString('base64'), before.toString('base64'), 'the record');
      await ctx.launch(noCli());
      equal(readFileSync(path.join(work, 'answer.txt'), 'utf8'), 'kept', "the chat's file");
    },
  },
];
