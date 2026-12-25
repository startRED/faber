// From pressing send to the CLI having the message, two checkouts by turns. node send-cost.mjs <before> <after>
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

const [before, after] = process.argv.slice(2).map((p) => path.resolve(p));
const ROUNDS = 10;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const { environment } = await import(pathToFileURL(path.join(after, 'scripts/compare/engine.mjs')));
const base = path.join(process.env.RUNNER_TEMP ?? os.tmpdir(), 'send-cost');
rmSync(base, { recursive: true, force: true });
mkdirSync(base, { recursive: true });
const stamp = path.join(base, 'stamp.mjs');
writeFileSync(stamp, `import { appendFileSync } from 'node:fs';
const emit = process.stdin.emit;
process.stdin.emit = function (event, chunk, ...rest) {
  if (event === 'data') for (const found of String(chunk).match(/ping-\\d+/g) ?? []) appendFileSync(process.env.STAMPS ?? ${JSON.stringify(path.join(base, 'stamps'))}, found + ' ' + Date.now() + '\\n');
  return emit.call(this, event, chunk, ...rest);
};
`);

async function start(name, checkout) {
  const world = path.join(base, name);
  const project = path.join(world, 'site');
  for (const dir of ['home/AppData/Local', 'home/AppData/Roaming', 'home/.codex', 'tmp', 'data', 'fake', 'site/node_modules/dep']) mkdirSync(path.join(world, dir), { recursive: true });
  for (let i = 0; i < 2000; i++) {
    const folder = path.join(project, 'src', `part${i % 40}`);
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, `file${i}.js`), `export const n = ${i};\n`);
  }
  for (let i = 0; i < 300; i++) writeFileSync(path.join(project, 'node_modules/dep', `m${i}.js`), '1\n');
  writeFileSync(path.join(project, '.gitignore'), 'node_modules/\n');
  writeFileSync(path.join(world, 'data/projects.json'), JSON.stringify([{ id: 'bakery', name: 'Bakery', path: project, separateCopies: false }]));
  writeFileSync(path.join(world, 'fake/use.json'), JSON.stringify({ claude: { file: 'claude/chat.jsonl', any: true } }));
  for (const args of [['init', '-q'], ['add', '-A'], ['-c', 'user.name=a', '-c', 'user.email=a@example.com', 'commit', '-q', '-m', 'first']]) execFileSync('git', args, { cwd: project, stdio: 'ignore' });
  const env = environment(world, ['claude']);
  const fake = JSON.parse(env.FABER_CLI_CLAUDE);
  fake.prefix.unshift('--import', pathToFileURL(stamp).href);
  env.FABER_CLI_CLAUDE = JSON.stringify(fake);
  const child = spawn(process.execPath, [path.join(checkout, 'src/host/main.ts')], { env, cwd: world, windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] });
  const engine = { name, child, next: 1, waiting: new Map(), running: [], ready: false, last: Date.now() };
  createInterface({ input: child.stdout }).on('line', (line) => {
    let said;
    try { said = JSON.parse(line); } catch { return; }
    if ('id' in said) return engine.waiting.get(said.id)?.(said);
    if (said.ready) engine.ready = true;
    engine.last = Date.now();
    if (said.event?.type === 'running') engine.running = said.event.items;
  });
  engine.call = (command, args = {}) => new Promise((done) => {
    const id = engine.next++;
    engine.waiting.set(id, done);
    child.stdin.write(`${JSON.stringify({ id, command, args })}\n`);
  });
  engine.idle = async () => {
    for (let i = 0; i < 3000; i++) {
      if (Date.now() - engine.last > 1000 && !engine.running.some((item) => item.state === 'working')) return;
      await sleep(20);
    }
    throw new Error(`${name} never rested`);
  };
  while (!engine.ready) await sleep(20);
  await engine.call('set_clock', { utcOffset: 0 });
  await engine.idle();
  return engine;
}

let messages = 0;
async function send(engine) {
  const text = `ping-${++messages}`;
  const at = Date.now();
  const answer = await engine.call('send', { req: { area: 'project', projectId: 'bakery', text, choice: { vendor: 'claude' }, ...(engine.conversation ? { conversationId: engine.conversation } : {}) } });
  if (answer.error) throw new Error(`send: ${JSON.stringify(answer.error)}`);
  engine.conversation = answer.ok;
  const stamps = path.join(base, 'stamps');
  for (let i = 0; i < 30_000; i++) {
    const found = existsSync(stamps) && new RegExp(`^${text} (\\d+)$`, 'm').exec(readFileSync(stamps, 'utf8'));
    if (found) {
      await engine.idle();
      return Number(found[1]) - at;
    }
    await sleep(2);
  }
  throw new Error(`${text} never reached the CLI`);
}

const engines = [await start('before', before), await start('after', after)];
// The first message of each starts the CLI and the history: not counted.
for (const engine of engines) await send(engine);
const taken = { before: [], after: [] };
for (let round = 0; round < ROUNDS; round++) {
  for (const engine of round % 2 ? [...engines].reverse() : engines) taken[engine.name].push(await send(engine));
}
for (const engine of engines) engine.child.kill();
const median = (list) => { const s = [...list].sort((a, b) => a - b); return (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
const lines = Object.entries(taken).map(([name, list]) => `${name}: median ${median(list)} ms, all ${list.join(' ')}`);
lines.push(`gain: ${median(taken.before) - median(taken.after)} ms`);
console.log(lines.join('\n'));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
process.exit(0);
