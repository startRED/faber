// Throwaway: the simulated hour with a record of every movement of the side list, and of where each press landed.
import { writeFileSync } from 'node:fs';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function inPage() {
  const log = (window.__moves = []);
  const now = () => Math.round(performance.now());
  const own = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function (...a) { if (!window.__mine) log.push({ t: now(), kind: 'intoView', of: this.textContent.trim().slice(0, 30), by: new Error().stack.split('\n').slice(2, 5).map((s) => s.trim().slice(-70)) }); return own.apply(this, a); };
  for (const type of ['pointerdown', 'click']) addEventListener(type, (e) => log.push({ t: now(), kind: type, on: (e.target.closest?.('.crow, .area, .prow, button')?.textContent ?? e.target.tagName).trim().slice(0, 30) }), true);
  const read = () => {
    const box = document.querySelector('.side-scroll');
    if (!box) return null;
    const rows = new Map();
    for (const it of box.querySelectorAll('.crow, .prow, .group-h, .group-l, h2, h3')) rows.set(it.textContent.trim().slice(0, 30), Math.round(it.getBoundingClientRect().y));
    return { box, rows, top: Math.round(box.scrollTop), height: box.clientHeight, y: Math.round(box.getBoundingClientRect().y), area: document.querySelector('.area[data-tour=projects]')?.getAttribute('aria-pressed') === 'true' ? 'projects' : 'chat' };
  };
  let last = read();
  const look = () => {
    const seen = read();
    if (seen && last) {
      const added = [...seen.rows.keys()].filter((k) => !last.rows.has(k)), gone = [...last.rows.keys()].filter((k) => !seen.rows.has(k));
      const by = {}; let example;
      for (const [k, y] of seen.rows) if (last.rows.has(k) && last.rows.get(k) !== y) { const d = y - last.rows.get(k); by[d] = (by[d] ?? 0) + 1; example ??= k; }
      const order = [...seen.rows.keys()].filter((k) => last.rows.has(k)).join('|') !== [...last.rows.keys()].filter((k) => seen.rows.has(k)).join('|');
      if (added.length || gone.length || Object.keys(by).length || seen.height !== last.height || seen.y !== last.y) log.push({ t: now(), kind: 'list', area: seen.area, newBox: seen.box !== last.box || undefined, added: added.length, first: added.slice(0, 3), gone: gone.length, firstGone: gone.slice(0, 3), by, example, order: order || undefined, first5: order ? [...seen.rows.keys()].slice(0, 5) : undefined, top: [last.top, seen.top], height: [last.height, seen.height], y: [last.y, seen.y],
        moving: [...new Set(seen.box.getAnimations({ subtree: true }).filter((a) => a.playState === 'running').map((a) => a.animationName ?? a.transitionProperty ?? 'script'))].slice(0, 6) });
    }
    last = seen;
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}
export async function moves({ page, rounds, seeds, send, area, ROW, SHOWS, file, label }) {
  const { SHORT, WORK, USED } = seeds;
  await page.run(`(${inPage})()`);
  const own = (words) => page.run(`(window.__moves.push({ t: Math.round(performance.now()), kind: 'plan', words: ${JSON.stringify(words)} }), true)`);
  const missed = [];
  let presses = 0;
  const press = async (target, name, wait = 60) => {
    const at = await page.run(`(() => { const it = ${target}; if (!it) return null; window.__mine = true; it.scrollIntoView({ block: 'nearest' }); window.__mine = false; const r = it.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (!at) { missed.push([name, 'not there']); return; }
    await page.call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at });
    await own(`go to ${name}`);
    await sleep(wait);
    const from = await page.run('window.__moves.length');
    for (const type of ['mousePressed', 'mouseReleased']) await page.call('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
    await sleep(120);
    presses += 1;
    const said = await page.run(`window.__moves.slice(${from}).filter((x) => x.kind === 'click').map((x) => x.on)`);
    if (!said.length || !said[0].includes(name)) missed.push([name, said[0] ?? 'no click at all']);
  };
  const until = (what) => page.run(`new Promise((done) => { const end = Date.now() + 4000; const look = () => (${what}) ? done(true) : Date.now() > end ? done(false) : setTimeout(look, 16); look(); })`);
  await press(ROW(USED.title), USED.title); await until(SHOWS(USED.marker));
  for (let i = 0; i < rounds; i += 1) {
    const open = SHORT[(i * 7) % SHORT.length];
    await press(ROW(open.title), open.title); await until(SHOWS(open.marker));
    if (i % 2) {
      const work = WORK[i % 20];
      await press(area('projects'), 'Projects'); await until(`${area('projects')}.getAttribute('aria-pressed') === 'true'`); await sleep(20);
      await press(ROW(work.title), work.title); await until(SHOWS(work.marker));
      if (i % 4 === 1) await sleep(1200);
      await press(area('chat'), 'Chat'); await until(`${area('chat')}.getAttribute('aria-pressed') === 'true'`); await sleep(20);
    }
    await press(ROW(USED.title), USED.title); await sleep(400);
    await send(`Message number ${i} of this hour.`).catch((e) => console.log('send', e.message));
    await until(`!document.querySelector('.composer .send.stop')`);
  }
  const log = await page.run('window.__moves');
  writeFileSync(file, JSON.stringify({ label, presses, missed, log }));
  console.log(`== ${label}: ${presses} presses, ${missed.length} not on their row: ${JSON.stringify(missed.slice(0, 12))}`);
  // After each switch to Projects: every movement of rows that were already drawn.
  const switches = log.filter((x) => x.kind === 'click' && x.on.startsWith('Projects'));
  const late = switches.map(({ t }) => log.filter((x) => x.kind === 'list' && x.area === 'projects' && x.t > t && x.t < t + 1000).map((x) => ({ at: x.t - t, added: x.added, gone: x.gone, by: x.by, top: x.top, height: x.height, y: x.y, order: x.order, first: x.first, moving: x.moving })));
  console.log(`${label}: list changes in the first second after Projects, per switch: ${late.map((x) => x.length).join(' ')}`);
  for (const one of late.slice(0, 4)) { for (const x of one.slice(0, 14)) console.log('   ', JSON.stringify(x).slice(0, 420)); console.log('   --'); }
  const kinds = {}; for (const x of log.filter((x) => x.kind === 'intoView')) kinds[x.by.join(' < ')] = (kinds[x.by.join(' < ')] ?? 0) + 1;
  console.log(`${label}: the app's own scrolls into view: ${JSON.stringify(kinds).slice(0, 700)}`);
}
