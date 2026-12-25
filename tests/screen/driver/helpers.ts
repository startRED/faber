// What the scenarios share (testkit/src/screen/mod.rs).
import { setTimeout as sleep } from 'node:timers/promises';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { type Ctx, fixtures } from './app.ts';
import { css, type Page } from './page.ts';
import type { Launch } from './sandbox.ts';

export type Scenario = { name: string; run: (ctx: Ctx) => Promise<void> };

export const QUESTION = 'In one sentence: why is the sky blue?';

/** A launch with the recorded Claude conversation `chat.jsonl` and no Codex. */
export const claudeChat = (): Launch => ({ claude: 'fake', codex: 'off', recording: path.join(fixtures, 'claude/chat.jsonl') });
/** A launch with no CLI at all. */
export const noCli = (): Launch => ({});

/** This language, and the first run already done, with the default look and the tutorial. */
export function startSettings(ctx: Ctx, language: string, more: object = {}): void {
  ctx.writeSettings({ language, setup: 'done', appearance: { base: 'sala' }, tutorialDone: true, ...more });
}

export function ensure(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

export function equal<T>(actual: T, expected: T, what: string): void {
  if (!Object.is(actual, expected)) throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

export const pause = (seconds: number) => sleep(seconds * 1000);

export async function eventually(what: string, wait: number, check: () => boolean | Promise<boolean>): Promise<void> {
  for (const deadline = Date.now() + wait; !(await check()); await sleep(20)) {
    if (Date.now() >= deadline) throw new Error(`timed out after ${wait / 1000} s waiting for ${what}`);
  }
}

/** A command of the app, asked as the screen asks it. The Rust reference has only Tauri's own bridge. */
export const invoke = <T>(page: Page, command: string, args: object = {}): Promise<T> =>
  page.eval<T>(`(window.__faberInvoke ?? window.__TAURI_INTERNALS__.invoke)(${JSON.stringify(command)}, ${JSON.stringify(args)})`);

export async function ask(page: Page, question: string): Promise<void> {
  const composer = await page.labelled('composer.message');
  await page.fill(composer, question);
  // Send turns enabled once the app has found a CLI and the message can go.
  await page.waitEnabled(await page.named('button', 'composer.send'));
  // A native click establishes input focus; DOM focus alone can precede the window's input frame.
  await page.click(composer);
  await page.pressOn(composer, 'Enter');
  await page.waitFor('the composer to empty', "document.querySelector('.composer textarea')?.value === ''");
}

export async function systemMotion(page: Page, reduce: boolean): Promise<void> {
  await page.cdp.call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduce ? 'reduce' : 'no-preference' }] });
}

/** The hidden window never takes the focus; a scenario that depends on it says which it is. */
export async function focus(page: Page, on: boolean): Promise<void> {
  await page.eval(`(() => { document.hasFocus = () => ${on}; window.dispatchEvent(new Event('${on ? 'focus' : 'blur'}')); })()`);
}

export async function openAppearance(page: Page): Promise<void> {
  // The sidebar footer's gear: the first-run receipt on the home has a Settings button too.
  await page.click(css('.side-foot').role('button', await page.textOf('settings.open')).exact());
  await page.click(await page.named('button', 'set.appearance'));
  await page.waitVisible(await page.named('heading', 'set.appearance'));
}

export const useLook = async (page: Page): Promise<void> => page.click(await page.named('button', 'set.use'));

export async function pickLook(page: Page, id: string): Promise<void> {
  await page.click(await page.named('button', `look.${id}.name`));
  if ((await page.eval('document.documentElement.dataset.base')) !== id) await useLook(page);
  await page.waitFor(`the ${id} look`, `document.documentElement.dataset.base === '${id}'`);
}

export async function selectModel(page: Page, model: string): Promise<void> {
  await page.click(css('.composer .model-chip'));
  await page.fill(css('.model-menu .model-search'), model);
  await page.click(css('.model-content .model-option').hasText(model));
}

/** The screen follows `resize`, which comes a moment after the override. */
export async function setSize(page: Page, width: number, height: number): Promise<void> {
  await page.cdp.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await page.waitFor('the screen to follow the new width', `(document.querySelector('.side-toggle')?.getAttribute('aria-haspopup') === 'dialog') === ${width < 900}`);
}

export const TWO_WRITES = "Create a.txt containing 'one'. Then create b.txt containing 'two'. Use the Write tool for each, one at a time.";

/** A project named `name`, its folder inside the sandbox. */
export function seedProject(ctx: Ctx, name: string): string {
  const folder = path.join(ctx.sandbox.dir, 'demo');
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(ctx.sandbox.data, 'projects.json'), JSON.stringify([{ id: 'demo', name, path: folder }]));
  return folder;
}

/** A saved conversation with one question and its answer. */
export function seedConversation(ctx: Ctx, id: string, title: string, project: string | undefined, at: number): void {
  const folder = path.join(ctx.sandbox.data, 'conversations');
  mkdirSync(folder, { recursive: true });
  const messages = [
    { id: `${id}-u`, role: 'user', text: `${title}: the question`, at },
    { id: `${id}-a`, role: 'assistant', text: `${title}: the answer`, at: at + 1, vendor: 'claude', model: 'claude-haiku-5-5', status: 'done' },
  ];
  writeFileSync(path.join(folder, `${id}.json`), JSON.stringify({
    id, title, area: project ? 'project' : 'chat', ...(project ? { projectId: project } : {}), sessions: {}, createdAt: at, updatedAt: at, messages,
  }));
}
