// Starts the app without waiting for a window, for a start that opens none or gives up (testkit/src/app.rs `spawn`).
import { type ChildProcess, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { type Ctx, root } from './app.ts';
import { Cdp } from './cdp.ts';
import { Page } from './page.ts';
import type { Launch } from './sandbox.ts';

export type Spawned = { child: ChildProcess; stderr: () => string };

export function spawnApp(ctx: Ctx, launch: Launch = {}, extra: Record<string, string> = {}): Spawned {
  const env = { ...ctx.sandbox.env(launch), ...extra };
  let program: string;
  let args = launch.args ?? [];
  if (ctx.target.kind === 'program') program = ctx.target.file;
  else {
    program = createRequire(import.meta.url)('electron') as string;
    args = [path.resolve(root, ctx.target.main), ...args];
    env.FABER_TEST_DIST = path.join(root, 'dist-test');
  }
  const child = spawn(program, args, { cwd: ctx.sandbox.dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr?.on('data', (data: Buffer) => { stderr = (stderr + data).slice(-8000); });
  child.stdout?.resume();
  return { child, stderr: () => stderr };
}

export const gone = (child: ChildProcess) => child.exitCode !== null || child.signalCode !== null;

export async function stop({ child }: Spawned): Promise<void> {
  if (gone(child)) return;
  const exited = new Promise((done) => child.once('exit', done));
  child.kill();
  await exited;
}

export const freePort = () => new Promise<number>((resolve, reject) => {
  const server = createServer().on('error', reject).listen(0, '127.0.0.1', () => {
    const { port } = server.address() as { port: number };
    server.close(() => resolve(port));
  });
});

/** The app with its window, keeping the process so a scenario can read how it ends. */
export async function openSpawned(ctx: Ctx, launch: Launch): Promise<Spawned & { page: Page; port: number }> {
  const port = await freePort();
  const app = spawnApp(ctx, launch, { FABER_CDP_PORT: String(port) });
  const deadline = Date.now() + 90_000;
  try {
    for (;;) {
      if (gone(app.child)) throw new Error(`the app exited before its window opened. ${app.stderr()}`);
      try {
        const page = new Page(await Cdp.connect(port));
        await page.cdp.loaded(deadline);
        await page.waitReady(deadline);
        return { ...app, page, port };
      } catch (error) {
        if (Date.now() >= deadline) throw error;
        await sleep(100);
      }
    }
  } catch (error) {
    await stop(app);
    throw error;
  }
}
