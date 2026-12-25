// What the fake CLI did not expect to be told, for the scenarios whose recording is the exact input.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Ctx, Opened } from './app.ts';
import { ensure } from './helpers.ts';

/** Call after the app was closed: its words and the fake's own trace must hold no difference. */
export function sameInput(ctx: Ctx, app: Opened, what: string): void {
  const log = path.join(ctx.sandbox.state, 'cli.log');
  const mismatches = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter((line) => line.includes(' MISMATCH ')) : [];
  const said = `${app.output()}\n${mismatches.join('\n')}`;
  ensure(!said.includes('sent user') && !said.includes('recorded user'), `${what}: ${said}`);
}
