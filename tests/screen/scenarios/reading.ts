// Ported from testkit/src/screen/reading.rs: a real process restart keeps an old reading point; no AI is launched.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Ctx, Opened } from '../driver/app.ts';
import { css, type Page } from '../driver/page.ts';
import { ensure, equal, noCli, pause, type Scenario, seedProject, setSize } from '../driver/helpers.ts';

const OFFSET = `(() => { const e=document.querySelector('[data-message-index="7"]'); const t=document.querySelector('.thread'); return e ? e.getBoundingClientRect().top-t.getBoundingClientRect().top : null; })()`;

const atPoint = (page: Page, offset: number): Promise<void> =>
  page.waitFor('message 7 at the saved viewport offset', `Math.abs((${OFFSET})-(${offset})) < 3 && (${OFFSET}) !== null`);

async function restartArea(ctx: Ctx, project: boolean): Promise<void> {
  const shot = project ? 'project-reading' : 'reading';
  ctx.writeSettings({ language: 'en', setup: 'done', tutorialDone: true, appearance: { base: 'sala', motion: 'none', effects: { ambient: false, texture: false, glow: false } } });
  const conversation: Record<string, unknown> & { messages: Array<{ text: string }> } = {
    id: 'reading-native', title: 'Synthetic reading fixture', area: 'chat', createdAt: 1, updatedAt: 2, sessions: {}, queued: [],
    messages: Array.from({ length: 160 }, (_, i) => ({
      id: `reading-${i}`, role: i % 2 === 0 ? 'user' : 'assistant', at: i, status: 'done',
      text: `${i === 7 ? 'Albatrossanchor' : 'Reading'} Synthetic message ${i}. ${'A calm paragraph for this synthetic reading fixture. '.repeat(12)}`,
    })),
  };
  if (project) {
    seedProject(ctx, 'Reading project');
    conversation.area = 'project';
    conversation.projectId = 'demo';
  }
  const folder = path.join(ctx.sandbox.data, 'conversations');
  mkdirSync(folder, { recursive: true });
  const file = path.join(folder, 'reading-native.json');
  writeFileSync(file, JSON.stringify(conversation));

  let peak = 0;
  const memory = async (app: Opened): Promise<void> => {
    peak = Math.max(peak, await ctx.screenMemoryMb(app));
    ensure(peak <= 500, `160-message reading fixture sampled peak ${peak.toFixed(1)} MB exceeds 500 MB`);
  };

  let app = await ctx.launch(noCli());
  let { page } = app;
  await setSize(page, 1280, 800);
  const startCpu = await ctx.cpuMs(app);
  const started = Date.now();
  await memory(app);
  if (project) {
    await page.click((await page.named('button', 'area.projects')).exact());
    await page.click(css('.prow .item').hasText('Reading project'));
    await page.click(css('.proj-chats .item').hasText('Synthetic reading fixture'));
  } else {
    await page.click(css('.crow .item').hasText('Synthetic reading fixture'));
  }
  await page.waitVisible(css('[data-message-index="159"]'));
  await page.click(css('.side-search > .iconbtn'));
  await page.fill(css('.search input'), 'Albatrossanchor');
  await page.waitVisible(css('.message-hit'));
  await page.click(css('.message-hit'));
  await page.waitVisible(css('[data-message-index="7"]'));
  await page.eval(`(() => {const t=document.querySelector('.thread');t.scrollTop+=(${OFFSET})+24;t.dispatchEvent(new Event('scroll'));return true;})()`);
  await atPoint(page, -24);
  await page.waitFor('the old real message id and offset to reach browser storage', `(() => {
    const p=JSON.parse(localStorage.getItem('faber.reading')||'[]').find(([id])=>id==='reading-native')?.[1];
    return p?.id==='reading-7' && Math.abs(p.offset+24)<3;
  })()`);
  await ctx.shot(app, `${shot}-before-restart-1280`);
  await memory(app);
  const firstCpu = (await ctx.cpuMs(app)) - startCpu;
  const firstMs = Date.now() - started;
  const firstPid = app.pid;
  await ctx.close(app);
  // Include the renderer: the next launch must read the closed profile, not reuse a warm browser process.
  await ctx.gone();

  (conversation.messages[5] as { text: string }).text = 'Earlier content grew while the app was closed.\n\n'.repeat(50);
  writeFileSync(file, JSON.stringify(conversation));
  app = await ctx.launch(noCli());
  page = app.page;
  ensure(app.pid !== firstPid, 'the second launch must be a different native process');
  await setSize(page, 1280, 800);
  const secondCpu = await ctx.cpuMs(app);
  const second = Date.now();
  if (project) {
    await page.waitFor('the same project conversation to reopen in Projects',
      "(() => {const p=JSON.parse(localStorage.getItem('faber.place')||'{}');return p.area==='project'&&p.projectId==='demo'&&p.id==='reading-native';})()");
  }
  await atPoint(page, -24);
  await page.waitVisible(css('.toend'));
  await ctx.shot(app, `${shot}-after-restart-1280`);
  await memory(app);
  await setSize(page, 720, 800);
  await atPoint(page, -24);
  await ctx.shot(app, `${shot}-after-restart-720`);
  await memory(app);

  const before = await page.eval<number | null>(OFFSET);
  ensure(before !== null, 'the restored point is missing');
  await page.eval("(() => {window.readingWheelDone=false;document.querySelector('.thread').addEventListener('scrollend',()=>{window.readingWheelDone=true},{once:true});return true;})()");
  const pointer = await page.eval<{ x: number; y: number }>("(() => {const r=document.querySelector('.thread').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()");
  await page.cdp.call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: pointer.x, y: pointer.y, deltaX: 0, deltaY: 160 });
  await page.waitFor('a real wheel gesture to move the reading point', `(${OFFSET}) < (${before})-40`);
  await page.waitFor('the native wheel gesture to finish', 'window.readingWheelDone===true');
  const moved = await page.eval<number | null>(OFFSET);
  ensure(moved !== null, 'message 7 disappeared during the wheel gesture');
  await pause(0.3);
  const still = await page.eval<number | null>(OFFSET);
  ensure(still !== null && Math.abs(still - moved) < 3, 'the resize observer does not undo a manual scroll');
  await page.click(css('.toend'));
  await page.waitFor('Jump to latest to reach the actual final message', `(() => {
    const e=document.querySelector('[data-message-index="159"]'),t=document.querySelector('.thread');
    return !!e && e.getBoundingClientRect().bottom<=t.getBoundingClientRect().bottom && t.scrollHeight-t.scrollTop-t.clientHeight<4;
  })()`);
  await page.waitFor('reaching the tail to forget the old reading point', "!JSON.parse(localStorage.getItem('faber.reading')||'[]').some(([id])=>id==='reading-native')");
  await memory(app);
  const cpu = firstCpu + (await ctx.cpuMs(app)) - secondCpu;
  const wall = firstMs + Date.now() - second;
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), conversation, 'reading, relaunching and scrolling never write the seeded conversation');
  equal(ctx.records().length, 0, 'the reading scenario never launches or sends to an AI');
  ctx.notes.push(`${project ? 'Projects' : 'Chat'} reading fixture160, processes ${firstPid}/${app.pid}: sampled tree peak ${peak.toFixed(1)} MB; scripted flow ${cpu.toFixed(0)} ms CPU over ${wall} ms`);
  await ctx.close(app);
}

export const scenarios: Scenario[] = [
  { name: 'reading: a real restart preserves an old reading point within the memory budget', run: (ctx) => restartArea(ctx, false) },
  { name: 'reading: a real Projects restart preserves an old reading point within the memory budget', run: (ctx) => restartArea(ctx, true) },
];
