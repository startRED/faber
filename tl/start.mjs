// node start.mjs <exe> <runs> <label>: times and the timeline of a start on the seeded data.
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, rmSync, existsSync, mkdirSync, cpSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
setTimeout(() => { console.log('stuck'); spawnSync('taskkill.exe', ['/PID', String(globalThis.kid), '/T', '/F']); process.exit(1); }, 90000).unref();
const [root, exe, runs = '3'] = process.argv.slice(2);
const { environment, openPage, sleep } = await import(pathToFileURL(path.join(root, 'scripts/measure/lib.mjs')).href);
const { seed } = await import(pathToFileURL(path.join(root, 'scripts/measure/feel-seed.mjs')).href);
const work = path.resolve(process.env.START_WORLD ?? 'F:/wt/ts-tmp/start/world');
const env = environment(work); env.FABER_CDP_PORT = '9377';
if (!existsSync(path.join(env.FABER_DATA_DIR, 'settings.json'))) seed(env.FABER_DATA_DIR, path.join(work, 'site'));
const real = process.argv.includes('--real');
if (real) { for (const k of Object.keys(env)) delete env[k]; Object.assign(env, process.env); }
else { delete env.FABER_CLI_CLAUDE; env.PATH = `${path.dirname(process.execPath)}${path.delimiter}${env.PATH}`; }
{ const { standIn } = await import(pathToFileURL(path.join(root, 'scripts/package-run.mjs')).href); standIn(path.join(env.APPDATA, 'npm'), path.join(work, 'fake-world')); }
if (real && !existsSync(path.join(env.APPDATA, 'Faber/settings.json'))) seed(path.join(env.APPDATA, 'Faber'), path.join(work, 'site'));
const PORT = 9377; const marks = path.join(work, 'marks.txt'); env.FABER_MARKS = marks;
for (let i = 0; i < Number(runs); i++) {
  rmSync(marks, { force: true });
  const begun = Date.now();
  const child = spawn(exe, [`--remote-debugging-port=${PORT}`, '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-background-timer-throttling'], { env, cwd: work, stdio: ['ignore', 'ignore', 'pipe'] });
  globalThis.kid = child.pid; let words = ''; child.stderr.on('data', (t) => { words += t; });
  const page = await openPage(PORT, begun + 60000, () => child.exitCode !== null).catch((e) => { console.log(words.slice(-2000)); child.kill(); throw e; });
  await page.call('Emulation.setFocusEmulationEnabled', { enabled: true });
  const ready = () => page.run(`new Promise((done) => { const look = () => { const box = document.querySelector('.app .composer textarea');
    if (box && !box.disabled) setTimeout(() => done(Date.now())); else setTimeout(look, 5); }; look(); })`);
  let usable; while (usable === undefined) usable = await ready().catch(() => undefined);
  const more = JSON.parse(await page.run(`JSON.stringify({ paint: performance.timeOrigin + (performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? NaN), origin: performance.timeOrigin, marks: performance.getEntriesByType('mark').map((m) => [performance.timeOrigin + m.startTime, 'screen', m.name]), res: performance.getEntriesByType('resource').filter((r) => /js|css/.test(r.name)).map((r) => [performance.timeOrigin + r.responseEnd, 'screen', 'got ' + r.name.split('/').pop()]) })`));
  await sleep(6500);
  const all = existsSync(marks) ? readFileSync(marks, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
  all.push([more.origin, 'screen', 'page begins'], [more.paint, 'screen', 'FIRST PAINT'], [usable, 'screen', 'BOX READY'], ...more.marks, ...more.res);
  all.sort((a, b) => a[0] - b[0]);
  console.log(`run ${i}: paint ${Math.round(more.paint - begun)} ready ${usable - begun}`);
  if (i === Number(runs) - 1) for (const [t, who, l] of all) console.log(String(Math.round(t - begun)).padStart(6), who.padEnd(7), l);
  page.close(); spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
  await sleep(1000);
}
