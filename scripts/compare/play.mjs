// Plays one case on one engine in a world folder of its own, and answers the transcript that is compared.
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import { appendFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { absent } from './differ.mjs';
import { calls, Engine, ROOT } from './engine.mjs';
import { TITLE } from './fake-cli.mjs';
import { folded, LEFT_OUT, Normal } from './normal.mjs';
import { standIn } from './stand-in.mjs';

/** Brazil's, whatever the PC's: the days money is counted in are cut by it, and Rust's answers are stored. */
const UTC_OFFSET = -3 * 3600;

const GIT = { GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_DATE: '2026-01-02T03:04:05Z', GIT_COMMITTER_DATE: '2026-01-02T03:04:05Z' };

function git(world, cwd, args) {
  const env = { ...process.env, ...GIT, HOME: path.join(world, 'home'), USERPROFILE: path.join(world, 'home') };
  return execFileSync('git', args, { cwd, env, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
}

function write(world, name, content) {
  const file = path.join(world, name);
  mkdirSync(path.dirname(file), { recursive: true });
  if (typeof content?.$base64 === 'string') return writeFileSync(file, Buffer.from(content.$base64, 'base64'));
  writeFileSync(file, typeof content === 'string' || Buffer.isBuffer(content) ? content : `${JSON.stringify(content, null, 2)}\n`);
}

/**
 * The folder a case starts from: `files` are `{path: text or JSON}`, `copy` is `{path: a folder of the checkout}`, and every
 * name in `repos` becomes a git repository with one commit of what those put there. `programs` are `{path of an .exe: the script it
 * runs}`, under `fake/`, which is not compared.
 */
function seed(world, { files = {}, copy = {}, repos = [], programs = {} }) {
  rmSync(world, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  for (const dir of ['home/AppData/Local', 'home/AppData/Roaming', 'home/.codex', 'tmp', 'data', 'fake']) mkdirSync(path.join(world, dir), { recursive: true });
  write(world, 'home/.gitconfig', '[user]\n\tname = Ana\n\temail = ana@example.com\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n[gc]\n\tauto = 0\n');
  for (const [to, from] of Object.entries(copy)) cpSync(path.join(ROOT, from), path.join(world, to), { recursive: true });
  for (const [to, script] of Object.entries(programs)) {
    standIn(path.join(world, to), path.resolve(world, '../..'));
    cpSync(path.join(ROOT, script), path.join(world, to.replace(/\.exe$/, '.mjs')));
  }
  let minute = Date.parse('2026-01-02T03:04:05Z') / 1000;
  const held = world.replaceAll('\\', '\\\\');
  for (const [name, content] of Object.entries(files)) {
    write(world, name, JSON.parse(JSON.stringify(content).replaceAll('$world', held)));
    // Lists are kept by a file's time, so each has one of its own, a minute after the one before.
    minute += 60;
    utimesSync(path.join(world, name), minute, minute);
  }
  for (const repo of repos) {
    mkdirSync(path.join(world, repo), { recursive: true });
    git(world, path.join(world, repo), ['init', '-q']);
    git(world, path.join(world, repo), ['add', '-A']);
    git(world, path.join(world, repo), ['commit', '-q', '--allow-empty', '-m', 'first']);
  }
}

/** What a case's `site(origin)` holds, by path, on a loopback address: where both engines download from (`FABER_SETUP_SOURCE`). */
async function served(site) {
  if (!site) return undefined;
  let pages = {};
  const server = http.createServer((request, answer) => {
    const page = pages[request.url.split('?')[0]];
    const body = Buffer.isBuffer(page) || typeof page === 'string' ? Buffer.from(page) : Buffer.from(JSON.stringify(page ?? ''));
    const from = Number(/^bytes=(\d+)-/.exec(request.headers.range ?? '')?.[1] ?? 0);
    answer.writeHead(page === undefined ? 404 : from ? 206 : 200, { 'content-length': body.length - from, ...(from ? { 'content-range': `bytes ${from}-${body.length - 1}/${body.length}` } : {}) });
    answer.end(body.subarray(from));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const origin = `http://127.0.0.1:${server.address().port}`;
  pages = site(origin);
  return { origin, close: () => { server.closeAllConnections(); server.close(); } };
}

/** `$name` alone is the saved value itself; inside a longer text it is written there. */
function filled(value, saved) {
  if (typeof value === 'function') return value(saved);
  if (typeof value === 'string') {
    const whole = /^\$(\w+)$/.exec(value);
    if (whole && whole[1] in saved) return saved[whole[1]];
    return value.replace(/\$(\w+)/g, (all, name) => (name in saved ? String(saved[name]) : all));
  }
  if (Array.isArray(value)) return value.map((item) => filled(item, saved));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, filled(item, saved)]));
  return value;
}

const at = (value, where) => where.split('.').filter(Boolean).reduce((held, name) => (Array.isArray(held) ? held.at(Number(name)) : held?.[name]), value);

/** Every compared file, in an order both runs share before any generated id is known. */
function listed(world) {
  const found = [];
  const walk = (dir) => {
    for (const entry of readdirSync(path.join(world, dir), { withFileTypes: true })) {
      const name = dir ? `${dir}/${entry.name}` : entry.name;
      if (LEFT_OUT.some(([rule]) => rule.test(name))) continue;
      if (entry.isDirectory()) walk(name);
      else found.push(name);
    }
  };
  walk('');
  // By name with its generated parts hidden, then by size: the same order in both runs before any id is known.
  const hidden = (name) => name.replace(/[0-9a-f]{8}-[0-9a-f-]{27}|[0-9a-f]{40,64}/gi, '*');
  const size = (name) => statSync(path.join(world, name), { throwIfNoEntry: false })?.size ?? 0;
  found.sort((a, b) => hidden(a).localeCompare(hidden(b)) || size(a) - size(b));
  return found.flatMap((name) => { try { return [[name, readFileSync(path.join(world, name))]]; } catch { return []; } });
}

function files(found, normal) {
  const out = {};
  // The folders of saved points are named by a digest of this run's path: told apart by the points they hold.
  const groups = new Map();
  for (const [name] of found) {
    const [, digest, rest] = /^data\/rewind\/([0-9a-f]{64})\/(.+)$/.exec(name) ?? [];
    if (digest) groups.set(digest, [...(groups.get(digest) ?? []), normal.text(rest)].sort());
  }
  for (const [digest] of [...groups].sort(([, a], [, b]) => a.join().localeCompare(b.join(), 'en', { numeric: true }))) normal.text(digest);

  for (const [name, bytes] of found) {
    const text = bytes.toString('utf8');
    out[normal.text(name)] = bytes.includes(0) || !Buffer.from(text).equals(bytes) ? `bytes ${bytes.length} ${createHash('sha256').update(bytes).digest('hex')}` : normal.file(name, text);
  }
  return out;
}

function repository(world, repo, normal) {
  const ask = (...args) => { try { return normal.text(git(world, path.join(world, repo), args)).trim().split('\n').sort(); } catch (error) { return [`failed: ${normal.text(String(error.stderr)).trim()}`]; } };
  return {
    branches: ask('for-each-ref', '--format=%(refname) %(subject)'),
    commits: ask('log', '--all', '--format=%s | %an | %D'),
    worktrees: ask('worktree', 'list', '--porcelain').filter((line) => /^(worktree|branch) /.test(line)),
    status: ask('status', '--porcelain'),
  };
}

/** What a session's process was given and sent; which of two starts first is a matter of time, so they are sorted. */
function started(world, normal, stops) {
  // An engine that ends says goodbye to its processes and ends them: whether one still reads that is a race.
  const ending = (at) => stops.some(([from, to]) => at >= from && at <= to);
  return calls(world).map(({ vendor, args, cwd, env, sent: lines, mismatches: wrong }) => {
    const sent = lines.filter((line) => !ending(line.at)).map((line) => line.in);
    const mismatches = wrong.filter((line) => !ending(line.at)).map((line) => line.mismatch);
    const kept = Object.fromEntries(Object.entries(env).filter(([name]) => !/^FABER_(CLI|DATA_DIR|HIDDEN|SETUP_SOURCE)/.test(name) && name !== 'CODEX_HOME'));
    // Settings travel as JSON inside an argument.
    const words = args.map((arg) => (/^[[{]/.test(arg) ? (() => { try { return normal.value(JSON.parse(arg)); } catch { return normal.text(arg); } })() : normal.text(arg)));
    return { vendor, args: words, cwd: normal.text(cwd), env: normal.value(kept), sent: normal.value(sent), ...(mismatches.length ? { mismatches: normal.value(mismatches) } : {}) };
  }).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
    // What a CLI can do and who is signed in is asked again when an answer grew old: how many times is a matter of time.
    .filter((call, i, all) => !/^(--help|--version|auth|login)$/.test(call.args[0]) || i === 0 || JSON.stringify(call) !== JSON.stringify(all[i - 1]));
}

/**
 * Plays `test` on `kind` in `world`. `{transcript, problems}`: the problems are the case's own (a command that should have
 * worked did not), whatever the other engine says.
 */
export async function play(test, kind, world, { keep = false } = {}) {
  const begun = Date.now();
  seed(world, test.seed ?? {});
  const clis = test.clis ?? [];
  const saved = { world, data: path.join(world, 'data'), home: path.join(world, 'home'), site: path.join(world, 'site'), missing: '00000000-0000-4000-8000-00000000dead', ...test.vars };
  // A CLI that ends a turn may start a small job, which takes a moment to be seen.
  const quiet = test.quiet ?? (clis.length ? 400 : 250);
  const steps = [];
  const problems = [];
  const said = [];
  const site = await served(test.site);
  const more = filled(test.env ?? {}, saved);
  let engine = new Engine(kind, world, clis, site?.origin, more);
  let from = 0;
  // As the screen does with every engine it finds (ui/main.tsx): the billing stays unknown until then. No step, so none moves.
  const open = async () => {
    await engine.started();
    const { error } = await engine.call('set_clock', { utcOffset: UTC_OFFSET });
    if (error) problems.push(`set_clock answered ${JSON.stringify(error)}`);
    await engine.idle(quiet);
  };
  const trace = [];
  const stops = [];
  const end = async () => {
    const at = Date.now();
    const code = await engine.stop();
    stops.push([at, Date.now()]);
    if (code !== 0) problems.push(`the engine ended with ${code}: ${engine.stderr.slice(-300)}`);
    said.push(...engine.said);
  };
  try {
    await open();
    for (const step of (typeof test.steps === 'function' ? test.steps(saved) : test.steps).flat()) {
      const label = step.cmd ?? Object.keys(step)[0];
      const t = Date.now();
      if (step.cmd) {
        from = engine.said.length;
        const args = filled(step.args ?? {}, saved);
        const by = filled(step.by, saved);
        let answer = await engine.call(step.cmd, args, by);
        // Asked again until it says what the step waits for: work that ends in the background.
        const met = () => { try { return !step.until || step.until(answer.ok, saved); } catch { return false; } };
        for (const deadline = Date.now() + 45_000; !absent(answer) && !met() && Date.now() < deadline;) {
          await new Promise((done) => setTimeout(done, 60));
          answer = await engine.call(step.cmd, args, by);
        }
        if (!met()) problems.push(`${step.cmd} never answered what the step waits for: ${JSON.stringify(answer).slice(0, 300)}`);
        if (!step.either && 'error' in answer !== Boolean(step.bad)) problems.push(`${step.cmd} ${JSON.stringify(args).slice(0, 200)} answered ${JSON.stringify(answer).slice(0, 300)}`);
        for (const [name, where] of Object.entries(step.save ?? {})) {
          saved[name] = typeof where === 'function' ? where(answer.ok) : at(answer.ok, where);
          if (saved[name] === undefined) problems.push(`${step.cmd} has no ${where} to save as ${name}: ${JSON.stringify(answer).slice(0, 300)}`);
        }
        steps.push({ command: step.cmd, ...(step.by ? { by } : {}), ...(step.skip && 'ok' in answer ? { ok: `<${step.skip}>` } : answer) });
      } else if ('idle' in step) await engine.idle(typeof step.idle === 'number' ? step.idle : quiet);
      else if (step.titled) {
        // The small job that names a chat may still be starting, which looks like rest, so the name itself is waited for.
        await engine.idle(quiet);
        const id = filled(step.titled, saved);
        for (const deadline = Date.now() + 45_000; ;) {
          const { ok } = await engine.call('open', { id });
          if (ok?.title === TITLE) break;
          if (Date.now() > deadline) { problems.push(`the title of ${step.titled} never came: ${JSON.stringify(ok?.title)}`); break; }
          await new Promise((done) => setTimeout(done, 60));
        }
        await engine.idle(quiet);
      }
      else if (step.wait) {
        const heard = await engine.heard(filled(step.wait, saved), step.fromStart ? 0 : from);
        for (const [name, where] of Object.entries(step.save ?? {})) saved[name] = at(heard, where);
      } else if (step.asked) {
        // The turn waits for the person: its ids are saved as `turn` and `request`.
        const id = filled(step.asked, saved);
        const item = await engine.when(() => engine.running.find((one) => one.conversationId === id && one.permissions?.length && one.permissions[0].requestId !== saved.request), 'a question to the person');
        Object.assign(saved, { turn: item.turnId, request: item.permissions[0].requestId });
      } else if (step.held) {
        // A recording stops at its `faber_hold`, and the engine has said all that came before it.
        await engine.when(() => existsSync(path.join(world, 'fake/held')) && Date.now() - engine.last > 300, 'the CLI to be held');
      }
      else if (step.use) {
        const file = path.join(world, 'fake', 'use.json');
        writeFileSync(file, JSON.stringify({ ...(existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}), ...step.use }));
      } else if (step.release) writeFileSync(path.join(world, 'fake', 'release'), '');
      else if (step.write) for (const [name, content] of Object.entries(filled(step.write, saved))) write(world, name, content);
      else if (step.append) for (const [name, content] of Object.entries(filled(step.append, saved))) appendFileSync(path.join(world, name), content);
      else if (step.remove) rmSync(path.join(world, filled(step.remove, saved)), { recursive: true, force: true });
      // A copy is taken apart in the background.
      else if (step.gone) await engine.when(() => !existsSync(path.join(world, filled(step.gone, saved))), `${step.gone} to be gone`);
      else if (step.git) git(world, path.join(world, step.in ?? 'site'), filled(step.git, saved));
      else if (step.read) steps.push({ file: step.read, text: readFileSync(path.join(world, filled(step.read, saved)), 'utf8') });
      else if (step.kill) {
        writeFileSync(path.join(world, 'fake', `die-${step.kill}`), '');
        await new Promise((done) => setTimeout(done, 150));
      } else if (step.restart) {
        await end();
        const next = step.engine === 'other' ? (engine.kind === 'rust' ? 'ts' : 'rust') : engine.kind;
        engine = new Engine(test.alone ? kind : next, world, clis, site?.origin, more);
        from = 0;
        await open();
      } else throw new Error(`unknown step ${JSON.stringify(step)}`);
      if (Date.now() - t > (process.env.FABER_COMPARE_SLOW ?? 1500)) trace.push(`${label} ${Date.now() - t} ms`);
    }
    await engine.idle(quiet);
  } catch (error) {
    problems.push(error.message);
  }
  await end();
  site?.close();
  const normal = new Normal(world, begun);
  const found = listed(world);
  normal.learn(found.map(([name, bytes]) => [name, bytes.toString('utf8')]));
  let says;
  try { says = folded(said); } catch (error) { problems.push(error.message); }
  const answers = steps.map((step) => normal.value(step));
  const speech = {};
  for (const name of Object.keys(says ?? {}).sort((a, b) => normal.text(a).localeCompare(normal.text(b), 'en', { numeric: true }))) speech[normal.text(name)] = normal.value(says[name]);
  const transcript = { steps: answers, says: speech, calls: started(world, normal, stops), files: files(found, normal) };
  if (test.seed?.repos?.length) transcript.repos = Object.fromEntries(test.seed.repos.map((repo) => [repo, repository(world, repo, normal)]));
  // A CLI that is still ending may hold the folder; the run clears what is left.
  if (!keep) try { rmSync(world, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* cleared with the run */ }
  return { transcript: JSON.parse(JSON.stringify(transcript)), problems, ms: Date.now() - begun, trace };
}
