// Ported from testkit/src/screen/terminal.rs: the Terminal tab with a real shell. It starts in the project's folder,
// answers a typed command, survives leaving the tab, and closing it leaves no process of its tree behind. The sum is
// computed by the shell, so the typed line never holds the answer read back from the emulator. No CLI runs.
import type { Ctx, Opened } from '../driver/app.ts';
import { ensure, eventually, noCli, pause, type Scenario, seedConversation, seedProject, startSettings } from '../driver/helpers.ts';
import { css, type Page } from '../driver/page.ts';
import { processes, tree } from '../driver/processes.ts';

const CONVERSATION = '7e2a0000-0000-4000-8000-0000000000c1';
const SCREEN = "(document.querySelector('.xterm-rows')?.textContent || '')";
/** Chromium hands freed pages back to Windows for the first time a minute after its process started, and later readings
 * still swing, so one reading of the tree closes the proof, after that minute and all the closes. */
const FREED_PAGES_RETURN = 70_000;
/** What every close leaves behind adds up in the last reading. */
const CLOSES = 10;
/** The emulator's code cannot be unloaded, and the tree swings: leaving 3 MB behind with every close goes over it. */
const RETURNED_WITHIN_MB = 30;
/** What the page may hold after any close beyond what it held before the first open: never an emulator. */
const LEFT_NODES = 50;
const LEFT_LISTENERS = 5;
/** What the page's live memory may grow by with the first close (the emulator's code), and from there to any later one. */
const LIVE_FIRST_MB = 4;
const LIVE_GROWTH_MB = 2;

const treeOf = async (pid: number) => tree(await processes(), pid);

async function shells(pid: number): Promise<string[]> {
  return (await treeOf(pid)).filter((p) => /^(powershell|pwsh|cmd)\.exe$/i.test(p.name)).map((p) => `${p.name} (${p.pid})`);
}

/** The app's tree by program: each name with the private megabytes of all its processes. */
async function byProgram(pid: number): Promise<string> {
  const sums = new Map<string, number>();
  for (const p of await treeOf(pid)) sums.set(p.name.toLowerCase(), (sums.get(p.name.toLowerCase()) ?? 0) + p.privateMb);
  return [...sums].map(([name, mb]) => `${name} ${mb.toFixed(0)}`).join(', ');
}

/** What the page still holds after a collection, detached nodes included. */
type Held = { nodes: number; listeners: number; liveMb: number };

async function held(page: Page): Promise<Held> {
  await page.cdp.call('HeapProfiler.collectGarbage');
  const counts = await page.cdp.call('Memory.getDOMCounters') as { nodes: number; jsEventListeners: number };
  const heap = await page.cdp.call('Runtime.getHeapUsage') as { usedSize: number; embedderHeapUsedSize: number; backingStorageSize: number };
  const live = heap.usedSize + heap.embedderHeapUsedSize + heap.backingStorageSize;
  ensure([counts.nodes, counts.jsEventListeners, live].every(Number.isFinite), 'the page reports no memory counters');
  return { nodes: counts.nodes, listeners: counts.jsEventListeners, liveMb: live / 1_048_576 };
}

/** Fills the scrollback, closes the terminal and waits until its shell is gone and the page holds nothing of it. */
async function fillAndClose(app: Opened, cycle: number, before: Held, liveLimit: number): Promise<Held> {
  const { page, pid } = app;
  await page.cdp.insertText(`1..400 | ForEach-Object { 'cycle ${cycle} line ' + $_ }`);
  await page.press('Enter');
  await page.waitFor('the shell to print its lines', `${SCREEN}.includes('cycle ${cycle} line 400')`);
  await page.click(await page.named('button', 'terminal.close'));
  await page.waitGone(css('.xterm'));
  await eventually('the shell and its tree to be gone', 10_000, async () => (await shells(pid)).length === 0);
  // Work queued by the last paint can hold the emulator for a moment, so the collection is asked for again.
  let left: Held | undefined;
  await eventually('the page to let go of the closed terminal', 10_000, async () => {
    left = await held(page);
    return left.nodes <= before.nodes + LEFT_NODES && left.listeners <= before.listeners + LEFT_LISTENERS && left.liveMb <= liveLimit;
  }).catch((error: Error) => {
    throw new Error(`${error.message}: ${JSON.stringify(before)} before the first open, ${JSON.stringify(left)} after close ${cycle}, live limit ${liveLimit.toFixed(1)} MB`);
  });
  console.log(`terminal close ${cycle}: ${JSON.stringify(left)}; tree ${await byProgram(pid)}`);
  return left!;
}

async function terminal(ctx: Ctx): Promise<void> {
  startSettings(ctx, 'en');
  seedProject(ctx, 'Terminal proof');
  seedConversation(ctx, CONVERSATION, 'Terminal proof', 'demo', 1_790_000_000_000);
  const app = await ctx.launch(noCli());
  const launched = Date.now();
  const { page, pid } = app;
  await page.click((await page.named('button', 'area.projects')).exact());
  await page.click(css('.prow .item').hasText('Terminal proof'));
  await page.click(css('.proj-chats .item').hasText('Terminal proof'));
  await page.waitVisible(css('article').hasText('Terminal proof: the answer'));
  await held(page);
  const base = await ctx.memoryMb(app);
  ensure((await shells(pid)).length === 0, 'a shell is running before anyone opened one');

  // The tab is part of the column; nothing of the emulator exists, and no shell, until the person opens the terminal.
  await page.click(css('.run-btn'));
  await page.click(css('#dock-tab-terminal'));
  await page.waitVisible(css('.terminal-view'));
  ensure((await page.count(css('.xterm'))) === 0, 'the emulator is on screen before the person opened the terminal');
  ensure((await shells(pid)).length === 0, 'opening the tab started a shell');
  const tab = await ctx.memoryMb(app);
  console.log(`terminal tree with the tab open and no shell: ${tab.toFixed(1)} MB (${await byProgram(pid)})`);
  await ctx.shot(app, 'terminal-tab-list');
  const before = await held(page);

  // Open the real shell, type a command whose answer the typed line does not contain, and read it back.
  await page.click(css('.term-open'));
  await page.waitVisible(css('.xterm-helper-textarea'));
  await page.waitFor('the shell to show its prompt', `${SCREEN}.includes('PS ')`);
  await page.cdp.insertText("'faber-' + (6 * 7); 'folder-' + (Split-Path -Leaf $PWD)");
  await page.press('Enter');
  await page.waitFor('the shell to answer the typed command', `${SCREEN}.includes('faber-42')`);
  await page.waitFor("the shell to start in the project's folder", `${SCREEN}.includes('folder-demo')`);
  const running = await shells(pid);
  ensure(running.length === 1, `one terminal should hold one shell, found ${running.join(', ')}`);
  ensure((await page.count(css('#dock-tab-terminal .term-dot'))) === 1, 'the Terminal tab shows no mark while a terminal is open');
  await ctx.shot(app, 'terminal-tab-shell');
  // The cost of one idle terminal: its memory, and the processor it used over a few quiet seconds.
  const open = await ctx.memoryMb(app);
  console.log(`terminal tree with one shell open: ${open.toFixed(1)} MB (${await byProgram(pid)})`);
  const cpuBefore = await ctx.cpuMs(app);
  await pause(3);
  const idleCpu = (await ctx.cpuMs(app) - cpuBefore) / 1000;

  // Leaving the tab drops the emulator and keeps the shell; coming back repaints what it printed.
  await page.click(css('#dock-tab-running'));
  await page.waitGone(css('.xterm'));
  ensure((await shells(pid)).length === 1, "leaving the tab ended the person's shell");
  await page.click(css('#dock-tab-terminal'));
  await page.click(css('.term-list .term-run').last());
  await page.waitFor('the emulator to repaint what the shell printed before', `${SCREEN}.includes('faber-42')`);

  // Closing ends the whole tree, takes the emulator away and gives the memory back, every time.
  const first = await fillAndClose(app, 1, before, before.liveMb + LIVE_FIRST_MB);
  for (let cycle = 2; cycle <= CLOSES; cycle++) {
    await page.click(css('.term-open'));
    await page.waitVisible(css('.xterm-helper-textarea'));
    await page.waitFor('the next shell to show its prompt', `${SCREEN}.includes('PS ')`);
    await fillAndClose(app, cycle, before, first.liveMb + LIVE_GROWTH_MB);
  }
  const closesTook = Date.now() - launched;
  await pause(Math.max(0, FREED_PAGES_RETURN - closesTook) / 1000);
  let closed = Number.POSITIVE_INFINITY;
  await eventually('the memory to come back after closing', 20_000, async () => {
    closed = Math.min(closed, await ctx.memoryMb(app));
    return closed <= base + RETURNED_WITHIN_MB;
  }).catch((error: Error) => {
    throw new Error(`${error.message}: tree ${base.toFixed(1)} MB before, ${open.toFixed(1)} MB with a terminal open, lowest ${closed.toFixed(1)} MB after ${CLOSES} closes`);
  });
  console.log(`terminal cost: tree ${base.toFixed(1)} MB with no terminal, ${open.toFixed(1)} MB with one open (+${(open - base).toFixed(1)}), ${closed.toFixed(1)} MB after ${CLOSES} closes done ${Math.round(closesTook / 1000)} s after the start; ${idleCpu.toFixed(2)} s of processor in 3 s idle with it open`);
  ensure(ctx.records().length === 0, 'the terminal proof started a CLI');
  await ctx.close(app);
}

export const scenarios: Scenario[] = [
  { name: 'terminal tab: a real shell opens in the project folder, answers a typed command, and closing it returns the memory and leaves no process', run: terminal },
];
