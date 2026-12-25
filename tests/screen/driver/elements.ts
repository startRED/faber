// What a few scenarios ask of the page and of the data folder beyond page.ts (testkit/src/page.rs, screen/*.rs).
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { type Ctx, fixtures } from './app.ts';
import { eventually } from './helpers.ts';
import type { Loc, Page } from './page.ts';
import type { Launch } from './sandbox.ts';

export const isDisabled = async (page: Page, loc: Loc): Promise<boolean> =>
  (await page.on<{ value: boolean }>(loc, 'attached', 'return { value: !!el.disabled };')).value;

/** Whether any match is on screen now, without waiting. */
export async function isVisible(page: Page, loc: Loc): Promise<boolean> {
  if (!(await page.count(loc))) return false;
  return (await page.on<{ value: boolean }>(loc, 'attached', 'return { value: window.__tk.shown(el) };')).value;
}

export async function resize(page: Page, width: number, height: number): Promise<void> {
  await page.cdp.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await page.waitFor('the window to follow', `window.innerWidth === ${width}`);
}

/** `settings.json` as it is on disk now; an empty object when it is missing or half written. */
export function settingsFile(ctx: Ctx): Record<string, unknown> {
  try {
    return JSON.parse(readFileSync(path.join(ctx.sandbox.data, 'settings.json'), 'utf8')) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** Saves go through the engine and reach the disk a moment later. */
export async function saved(ctx: Ctx, what: string, check: (settings: Record<string, unknown>) => boolean): Promise<void> {
  try {
    await eventually(what, 15_000, () => check(settingsFile(ctx)));
  } catch (error) {
    throw new Error(`${(error as Error).message}; settings.json holds ${JSON.stringify(settingsFile(ctx))}`);
  }
}

export async function openSettings(page: Page): Promise<void> {
  await page.click((await page.named('button', 'settings.open')).exact());
  await page.waitVisible(await page.named('heading', 'set.general'));
}

/** Opens a section from the list on the left and waits for its heading. */
export async function openSection(page: Page, key: string): Promise<void> {
  await page.click(await page.named('button', key));
  await page.waitVisible(await page.named('heading', key));
}

/** The recorded chat with its quota windows moved into the future. */
export function chatWithFutureResets(ctx: Ctx): Launch {
  const now = Math.floor(Date.now() / 1000);
  const text = readFileSync(path.join(fixtures, 'claude/chat.jsonl'), 'utf8')
    .replaceAll('1791627000', String(now + 3 * 3600)).replaceAll('1791878400', String(now + 3 * 86400));
  const copy = path.join(ctx.sandbox.data, 'chat-future.jsonl');
  writeFileSync(copy, text);
  return { claude: 'fake', codex: 'off', recording: copy };
}

/** The same chat, run by a Claude CLI that says it is signed in or, with `signedIn` false, is installed and says nobody is. */
export function chatWithCli(ctx: Ctx, signedIn: boolean): Launch {
  const launch = chatWithFutureResets(ctx);
  const setup = path.join(ctx.sandbox.data, 'claude.setup.json');
  writeFileSync(setup, JSON.stringify({ vendor: 'claude', version: '2.1.296', chat: 'chat-future.jsonl' }));
  if (signedIn) writeFileSync(path.join(ctx.sandbox.state, 'claude.signed-in'), 'true');
  return { ...launch, recording: setup };
}

export const BASE = 'document.documentElement.dataset.base';
export const QUOTA_SHOWN = "/^(up to )?53%$/.test(document.querySelector('.usage .share')?.textContent ?? '')";
/** Opens every account card: its usage and notes sit behind View account. */
export const OPEN_ACCOUNTS = "document.querySelectorAll('.acct-head button[aria-expanded=false]').forEach((b) => b.click())";
