// From send to the stand-in CLI having the message, in the installed 2.0.0 and in this tree, on a thrown-away hosted Windows.
//   node scripts/measure/send-speed.mjs <2.0.0 faber.exe> <traced checkout>
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [installed, traced, before] = process.argv.slice(2).map((p) => path.resolve(p));
const HERE = path.resolve('.');
const load = (file) => import(pathToFileURL(path.join(HERE, file)).href);
const { openPage, sleep } = await load('scripts/measure/lib.mjs');
const { standIn } = await load('scripts/package-run.mjs');
const PORT = 9333;
const ROUNDS = 10;
const work = path.join(process.env.RUNNER_TEMP, 'speed');
const project = path.join(work, 'site');
const fake = path.join(work, 'fake-world');
const data = path.join(process.env.APPDATA, 'Faber');
const profile = path.join(process.env.LOCALAPPDATA, 'io.github.startred.faber');
const trace = path.join(work, 'trace.log');

mkdirSync(work, { recursive: true });
for (let i = 0; i < 2000; i++) {
  const folder = path.join(project, 'src', `part${i % 40}`);
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, `file${i}.js`), `export const n = ${i};\n`);
}
mkdirSync(path.join(project, 'node_modules/dep'), { recursive: true });
for (let i = 0; i < 300; i++) writeFileSync(path.join(project, 'node_modules/dep', `m${i}.js`), '1\n');
writeFileSync(path.join(project, '.gitignore'), 'node_modules/\n');
for (const args of [['init', '-q'], ['add', '-A'], ['-c', 'user.name=a', '-c', 'user.email=a@example.com', 'commit', '-q', '-m', 'first']]) execFileSync('git', args, { cwd: project, stdio: 'ignore' });
standIn(path.join(process.env.APPDATA, 'npm'), fake);

const APPS = {
  '2.0.0': [installed, [], {}],
  new: [path.join(HERE, 'node_modules/electron/dist/electron.exe'), [path.join(HERE, 'src/desktop/main.ts')], { FABER_CDP_PORT: String(PORT) }],
  before: [path.join(before, 'node_modules/electron/dist/electron.exe'), [path.join(before, 'src/desktop/main.ts')], { FABER_CDP_PORT: String(PORT) }],
  traced: [path.join(traced, 'node_modules/electron/dist/electron.exe'), [path.join(traced, 'src/desktop/main.ts')], { FABER_CDP_PORT: String(PORT) }],
};

// The page's own door to the engine, whichever app it is.
const DOOR = `window.__send ??= new Promise((ready) => {
  if (window.__TAURI_INTERNALS__) return ready((command, args) => window.__TAURI_INTERNALS__.invoke(command, args));
  const waiting = new Map(); let next = 0;
  addEventListener('message', ({ data, ports }) => {
    if (data !== 'faber:port' || !ports[0]) return;
    ports[0].addEventListener('message', ({ data: said }) => { waiting.get(said.id)?.(said); waiting.delete(said.id); });
    ports[0].start();
    ready((command, args) => new Promise((done, fail) => { const id = 'speed-' + next++; waiting.set(id, (said) => said.error ? fail(new Error(JSON.stringify(said.error))) : done(said.ok)); ports[0].postMessage({ id, command, args }); }));
  });
  window.faberShell.connect();
}); true`;

const calls = path.join(fake, 'fake/calls');
/** When the CLI read the line that holds `word`, and whether its turn is over since. */
function received(word) {
  if (!existsSync(calls)) return null;
  for (const name of readdirSync(calls)) {
    const lines = readFileSync(path.join(calls, name), 'utf8').split('\n');
    const at = lines.findIndex((line) => line.includes('"type":"user"') && new RegExp(`${word}\\b`).test(line));
    if (at >= 0) return { at: JSON.parse(lines[at]).at, over: lines.slice(at + 1).some((line) => line.includes('"rests"')) };
  }
  return null;
}

let words = 0;
async function measure(name, rounds = ROUNDS) {
  const [command, args, more] = APPS[name];
  for (const folder of [data, `${data}-chat-work`, profile, calls]) rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  mkdirSync(data, { recursive: true });
  writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ setup: 'done', language: 'en' }));
  writeFileSync(path.join(data, 'projects.json'), JSON.stringify([{ id: 'bakery', name: 'Bakery', path: project, separateCopies: false }]));
  const child = spawn(command, args, { env: { ...process.env, ...more }, cwd: work, stdio: 'ignore' });
  const page = await openPage(PORT, Date.now() + 90_000, () => child.exitCode !== null);
  // The page may still be on its way in when the port first lists it: its first context is thrown away with it.
  for (const late = Date.now() + 60_000; ;) {
    try {
      await page.run(`new Promise((done) => { const look = () => document.querySelector('.app .composer textarea') ? done(true) : setTimeout(look, 50); look(); })`);
      break;
    } catch (error) {
      if (Date.now() > late) throw error;
      await sleep(100);
    }
  }
  await page.run(DOOR);
  await sleep(8000);
  const taken = [];
  const steps = [];
  let conversation;
  // The person types first: the screen says so to the engine, as onWarm does.
  await page.run(`(async () => { const send = await window.__send; await send('warm', { req: { area: 'project', projectId: 'bakery', choice: { vendor: 'claude' } } }); })()`);
  await sleep(1500);
  for (let i = 0; i <= rounds; i++) {
    const word = `ping-${++words}`;
    if (name === 'traced') writeFileSync(trace, '');
    const req = { area: 'project', projectId: 'bakery', text: word, images: [], files: [], choice: { vendor: 'claude' }, ...(conversation ? { conversationId: conversation } : {}) };
    const sent = JSON.parse(await page.run(`(async () => { const send = await window.__send; const at = performance.timeOrigin + performance.now(); const id = await send('send', { req: ${JSON.stringify(req)} }); return JSON.stringify({ at, id }); })()`));
    conversation = sent.id;
    let got;
    for (let tries = 0; tries < 6000 && !(got = received(word))?.over; tries++) await sleep(10);
    if (!got?.over) throw new Error(`${name}: ${word} never had its turn`);
    taken.push(Math.round(got.at - sent.at));
    await sleep(1500);
    if (name === 'traced' && existsSync(trace)) {
      const marks = readFileSync(trace, 'utf8').trim().split('\n').map((line) => [Number(line.slice(0, line.indexOf(' '))), line.slice(line.indexOf(' ') + 1)]).sort((a, b) => a[0] - b[0]);
      steps.push([['send', sent.at], ...marks.map(([at, label]) => [label, at]), ['CLI has it', got.at]].sort((a, b) => a[1] - b[1]).map(([label, at]) => `${Math.round(at - sent.at)} ${label}`));
    }
  }
  page.close();
  spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
  await sleep(3000);
  return { first: taken[0], warm: taken.slice(1), steps };
}

const say = (text) => {
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
};
const median = (list) => { const s = [...list].sort((a, b) => a - b); return (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2; };
// The first message of a launch, one a launch, after the person typed: eight launches of each, by turns.
const firsts = { '2.0.0': [], before: [], new: [] };
for (let round = 0; round < 8; round++) {
  const order = Object.keys(firsts);
  for (const name of round % 2 ? order.reverse() : order) firsts[name].push((await measure(name, 0)).first);
}
for (const [name, list] of Object.entries(firsts)) say(`first message, ${name}: median ${median(list)} ms, all ${list.join(' ')}`);
const warm = { '2.0.0': [], new: [] };
for (let round = 0; round < 4; round++) {
  for (const name of round % 2 ? ['new', '2.0.0'] : ['2.0.0', 'new']) {
    const got = await measure(name);
    warm[name].push(...got.warm);
    say(`warm pass ${round + 1}, ${name}: median ${median(got.warm)} ms, all ${got.warm.join(' ')}`);
  }
}
for (const [name, list] of Object.entries(warm)) say(`warm, all passes, ${name}: median ${median(list)} ms`);
const got = await measure('traced');
say(`traced: first ${got.first} ms, warm median ${median(got.warm)} ms`);
for (const i of [0, 5, 6]) say(`--- message ${i + 1}\n${got.steps[i]?.join('\n')}`);
process.exit(0);
