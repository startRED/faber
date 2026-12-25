// The two-writes conversation whose permission cards several scenarios wait on (testkit/src/screen/shell.rs).
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { type Ctx, fixtures } from './app.ts';
import { ask, selectModel, TWO_WRITES } from './helpers.ts';
import { css, type Page } from './page.ts';

/** Chat asks before it writes: the recording with the two writes, and the setting that shows their cards. */
export function twoWrites(ctx: Ctx) {
  const file = path.join(ctx.sandbox.data, 'settings.json');
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), permissions: 'ask' }));
  return { claude: 'fake' as const, recording: path.join(fixtures, 'claude/tools.jsonl') };
}

/** Sends the request and returns once the first question has been asked. */
export async function askTwoWrites(page: Page): Promise<void> {
  // Auto would send the request to a router process first, which would replay this recording instead of the chat.
  await selectModel(page, 'Claude Haiku');
  await ask(page, TWO_WRITES);
  await page.waitVisible(css('article .ask').hasText('a.txt'));
}
