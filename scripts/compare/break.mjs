// Breaks conversations as a person and a PC would, with the whole engine (`src/host/main.ts`) and the fake CLIs: Faber killed at
// every moment of an answer, a CLI that dies, hangs or speaks rubbish, a full disk, a queue cut by Stop. After each it opens the
// folder again and asks the same of all: no message was given to an AI twice, none is lost without a word, no process is left,
// and the Rust program still opens the folder and reads the same.
//
//   node scripts/compare/break.mjs [--cases <texts, with semicolons>] [--workers 2] [--shard 1/4] [--no-rust] [--keep] [--report <file>]
//
// Needs the reference program (`FABER_REFERENCE`), or `--no-rust`. Exit 1 when something broke.
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, watch, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { calls, Engine, ROOT } from './engine.mjs';

const beside = path.resolve(ROOT, '../ts-tmp');
const WORLDS = path.join(process.env.FABER_COMPARE_DIR ?? path.join(existsSync(beside) ? beside : os.tmpdir(), 'compare'), 'break');
const FAULTS = `--import=${pathToFileURL(path.join(ROOT, 'scripts/compare/fault.mjs')).href}`;
export const recorded = (name) => readFileSync(path.join(ROOT, 'tests/fixtures', name), 'utf8').trim().split('\n');
export const CHAT = { claude: recorded('claude/chat.jsonl'), codex: recorded('codex/chat.jsonl') };
const WORDS = { claude: 'text_delta', codex: 'agentMessage/delta' };
const out = (msg) => JSON.stringify({ dir: 'out', msg });
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

const commandOf = (pid) => {
  const [program, ...args] = process.platform === 'win32'
    ? ['powershell', '-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine`]
    : ['ps', '-o', 'command=', '-p', String(pid)];
  return spawnSync(program, args, { encoding: 'utf8', windowsHide: true }).stdout ?? '';
};

const opts = { cases: '', workers: 2, rust: true, keep: false, report: '' };
for (let i = 2; import.meta.main && i < process.argv.length; i += 1) {
  const arg = process.argv[i];
  if (arg === '--no-rust') opts.rust = false;
  else if (arg === '--keep') opts.keep = true;
  else if (['--cases', '--workers', '--shard', '--report'].includes(arg)) opts[arg.slice(2)] = process.argv[++i];
  else throw new Error(`unknown argument ${arg}`);
}

/** One data folder, the engines that open it one after another, and every message the person sent. */
export class World {
  constructor(name, clis) {
    this.folder = path.join(WORLDS, name.replace(/[^a-z0-9]+/gi, '-'));
    this.clis = clis;
    this.sent = [];
    this.broken = [];
    this.pids = new Set();
    rmSync(this.folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    for (const dir of ['home/AppData/Local', 'home/AppData/Roaming', 'home/.codex', 'tmp', 'data', 'fake']) mkdirSync(path.join(this.folder, dir), { recursive: true });
    // Work that was cut goes on by itself twenty seconds after a start, which a case of its own looks at.
    this.write('data/settings.json', { language: 'en', resumeInterrupted: false });
    for (const vendor of clis) this.use(vendor);
  }

  write(name, value) { writeFileSync(path.join(this.folder, name), typeof value === 'string' ? value : JSON.stringify(value)); }
  read(name) { return JSON.parse(readFileSync(path.join(this.folder, name), 'utf8')); }
  /** With `BREAK_TIMES`, how long each step took. */
  step(what) { if (process.env.BREAK_TIMES) console.log(`        ${((Date.now() - (this.last ?? Date.now())) / 1000).toFixed(1)}s ${what}`); this.last = Date.now(); }
  ok(held, what) { if (!held) this.broken.push(what); return Boolean(held); }

  /** What the CLI answers from its next process on: lines of a recording, any words asked. */
  use(vendor, lines = CHAT[vendor], more = {}) {
    const file = path.join(this.folder, `fake/${vendor}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.jsonl`);
    writeFileSync(file, lines.map((line) => (typeof line === 'string' ? line : out(line))).join('\n'));
    this.used = { ...this.used, [vendor]: { file, any: true, ...more } };
    this.write('fake/use.json', this.used);
  }

  async start({ kind = 'ts', faults = false, more = {} } = {}) {
    const engine = new Engine(kind, this.folder, this.clis, undefined, faults ? { NODE_OPTIONS: FAULTS } : more);
    this.engine = engine;
    await engine.started();
    return engine;
  }

  async stop() {
    this.note();
    const code = await this.engine.stop();
    this.ok(code === 0, `closing ended with ${code}: ${this.engine.stderr.slice(-300)}`);
  }

  async kill() {
    this.note();
    this.engine.child.kill('SIGKILL');
    await this.engine.exited;
  }

  /** From here on the conversations are of a project: a folder with a commit, open in Faber. `copies`: each works in a copy of its own. */
  async inProject(copies = false) {
    this.site = path.join(this.folder, 'site');
    rmSync(this.site, { recursive: true, force: true });
    mkdirSync(this.site);
    for (const [name, text] of Object.entries(SITE)) writeFileSync(path.join(this.site, name), text);
    const git = (...args) => execFileSync('git', ['-c', 'user.name=Ana', '-c', 'user.email=ana@example.com', '-c', 'core.autocrlf=false', ...args], { cwd: this.site, windowsHide: true, stdio: 'ignore' });
    for (const args of [['init', '-q'], ['add', '-A'], ['commit', '-q', '-m', 'first']]) git(...args);
    const { ok, error } = await this.engine.call('open_folders', { paths: [this.site] });
    if (!ok?.[0]) throw new Error(`the project does not open: ${JSON.stringify(error)}`);
    this.project = ok[0].id;
    const { error: why } = await this.engine.call('project_copies', { projectId: this.project, on: copies });
    if (why) throw new Error(`the copies cannot be set: ${JSON.stringify(why)}`);
  }

  /** Ends Faber by force at the change number `count` that the disk tells of under `folder`; false when there were fewer. */
  killedAt(count, folder, only = '') {
    let seen = 0;
    const eyes = watch(folder, { recursive: true }, (_, name) => {
      if (!String(name).replaceAll('\\', '/').startsWith(only)) return;
      seen += 1;
      if (seen === count) this.engine.child.kill('SIGKILL');
    });
    return () => { eyes.close(); return seen >= count; };
  }

  note() { for (const { pid } of calls(this.folder)) this.pids.add(pid); }

  /** The words are the person's, once in the whole case. `id` of the answer, or undefined when nobody answered any more. */
  async send(text, id, vendor = this.clis[0], { choice = { vendor }, ...more } = {}) {
    const one = { text, vendor, id, answered: false };
    this.sent.push(one);
    try {
      const { ok, error } = await this.engine.call('send', { req: { ...(id && { conversationId: id }), ...(this.project ? { area: 'project', projectId: this.project } : { area: 'chat' }), text, images: [], files: [], choice }, ...more });
      Object.assign(one, { answered: error === undefined, refused: error, id: ok ?? id });
      return ok;
    } catch {
      return undefined;
    }
  }

  open(id) { return this.engine.call('open', { id }).then(({ ok, error }) => (error === undefined ? ok : Promise.reject(new Error(`open: ${JSON.stringify(error)}`)))); }
  /** The reply on the screen has words, and more are to come. */
  streaming(id) { return this.engine.when(() => this.engine.said.find(({ event }) => event?.type === 'message' && event.conversationId === id && event.message.role === 'assistant' && event.message.text !== ''), 'the first words', 20_000); }
  card(id) { return this.engine.when(() => this.engine.running.find((item) => item.conversationId === id && item.permissions?.length), 'a card', 20_000); }

  /** What each AI was asked as new, without what goes along of the conversation. */
  asked() {
    const words = (content) => (typeof content === 'string' ? content : (content ?? []).map((part) => part.text ?? '').join('\n'));
    return calls(this.folder).flatMap(({ sent }) => sent.map(({ in: msg }) => (msg.type === 'user' ? words(msg.message?.content) : /^turn\/(start|steer)$/.test(msg.method ?? '') ? words(msg.params.input) : '')))
      .filter((text) => text && !text.startsWith('Settings language:')).map((text) => text.split('\nNow the user says:\n').at(-1));
  }

  /** Every conversation, the ones put away too, as the open engine shows it. */
  async shown() {
    const { ok: rows = [], error } = await this.engine.call('conversations', { archived: false });
    this.ok(error === undefined, `the list does not open: ${JSON.stringify(error)}`);
    const views = [];
    for (const { id } of rows) {
      const { ok, error: why } = await this.engine.call('open', { id });
      if (this.ok(ok, `${id} does not open: ${JSON.stringify(why)}`)) views.push(ok);
    }
    return views;
  }

  /** The same questions after whatever was done. `gone`: words whose conversation the person deleted. */
  async check({ gone = [], twice = [] } = {}) {
    const views = await this.shown();
    const asked = this.asked();
    for (const { text, answered } of this.sent) {
      const times = asked.filter((one) => one.includes(text)).length;
      this.ok(times <= 1 || twice.includes(text), `"${text}" was given to an AI ${times} times`);
      const places = views.flatMap((view) => [...view.messages.filter((m) => m.role === 'user'), ...(view.queued ?? [])]).filter((m) => m.text === text).length;
      this.ok(places <= 1, `"${text}" stands ${places} times in the record`);
      if (gone.includes(text)) this.ok(places === 0, `"${text}" came back after its conversation was deleted`);
      else this.ok(places === 1 || (!answered && times === 0), `"${text}" is lost: ${answered ? 'it was accepted' : 'no answer came'}, given to an AI ${times} times`);
    }
    for (const { id, messages } of views) {
      for (const [at, m] of messages.entries()) {
        if (m.role !== 'assistant') { this.ok(messages[at + 1]?.role === 'assistant' || (await this.engine.call('open', { id })).ok?.queued?.length, `"${m.text.slice(0, 40)}" has no reply, and nothing says why`); continue; }
        this.ok(m.status !== 'streaming', `a reply still streams with nobody at work`);
        this.ok(m.status === 'done' || m.error || m.closed || m.stoppedByYou || m.status === 'stopped', `a reply ended as ${m.status} without a word`);
        this.ok(m.status !== 'done' || m.text !== '' || m.permissions?.length || m.tools?.length || m.error || m.note || messages[at + 1]?.wake?.why === 'wake.approvedPlan', 'a reply is done and empty, and says nothing of it');
      }
    }
    return views;
  }

  /** The Rust program on a copy of the folder as it lies now: it opens every conversation and shows the same words. */
  async rust(views, when) {
    // What a rewind left half done is put right in the project's real folder: only one program may do that.
    if (!opts.rust || (this.site && this.saved)) return;
    const copy = Object.assign(Object.create(World.prototype), { folder: `${this.folder}-rust`, clis: [], broken: this.broken, pids: this.pids });
    rmSync(copy.folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    for (const dir of ['home', 'tmp', 'fake']) mkdirSync(path.join(copy.folder, dir), { recursive: true });
    cpSync(this.saved ?? path.join(this.folder, 'data'), path.join(copy.folder, 'data'), { recursive: true });
    // It names the disk's own number of the folder the chats work in, which a copy does not have.
    rmSync(path.join(copy.folder, 'data/chat-workspace.json'), { force: true });
    try {
      await copy.start({ kind: 'rust' });
      const theirs = await copy.shown();
      const line = ({ id, title, messages, queued }) => JSON.stringify([id, title, messages.map((m) => [m.id, m.role, m.text, m.status, m.error]), (queued ?? []).map((q) => q.text)]);
      const [a, b] = [views, theirs].map((all) => all.map(line).sort());
      this.ok(JSON.stringify(a) === JSON.stringify(b), `${when}: Rust reads something else\n      ours   ${a.filter((one) => !b.includes(one)).join('\n             ').slice(0, 900)}\n      Rust's ${b.filter((one) => !a.includes(one)).join('\n             ').slice(0, 900)}`);
      await copy.engine.stop();
    } catch (error) {
      this.broken.push(`${when}: Rust does not open it: ${error.message.slice(0, 400)}`);
      copy.engine?.child.kill();
    }
    rmSync(copy.folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }

  /** The folder as an end by force left it, before anybody opens it again. */
  keep() {
    this.saved = `${this.folder}-cut`;
    rmSync(this.saved, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    cpSync(path.join(this.folder, 'data'), this.saved, { recursive: true });
  }

  /** No CLI of this folder outlives its engine. */
  async nobody(when) {
    this.note();
    for (let left = 100; left > 0 && [...this.pids].some(alive); left -= 1) await sleep(50);
    // Windows gives the number of one that ended to another program soon after.
    const left = [...this.pids].filter((pid) => alive(pid) && commandOf(pid).includes('fake-cli'));
    this.ok(left.length === 0, `${when}: a process is left: ${left.join(', ')}`);
    this.pids.clear();
  }

  /** After an end by force: opened again, checked, and it still answers. */
  async again({ on = true, ...rules } = {}) {
    this.step('until the end');
    await this.nobody('after the end by force');
    this.step('nobody left');
    this.keep();
    rmSync(path.join(this.folder, 'fake/fault.json'), { force: true });
    await this.start();
    this.step('started again');
    const views = await this.check(rules);
    this.step('checked');
    await this.rust(views, 'right after the end by force');
    this.step('Rust');
    this.saved = undefined;
    rmSync(`${this.folder}-cut`, { recursive: true, force: true });
    if (on) await this.goesOn(views[0]?.id);
    this.step('went on');
    await this.end(rules);
    this.step('closed');
  }

  /** The person writes once more, and it is answered. */
  async goesOn(id, vendor = this.clis[0]) {
    this.write('fake/release', '');
    this.use(vendor);
    const text = `And now, after it all (${this.sent.length})?`;
    const its = await this.send(text, id, vendor);
    if (!this.ok(its, `nothing can be sent afterwards: ${JSON.stringify(this.sent.at(-1).refused)}`)) return;
    await this.engine.idle();
    const { messages } = await this.open(its);
    const at = messages.findIndex((m) => m.text === text);
    this.ok(messages[at + 1]?.status === 'done', `the next message is not answered: ${JSON.stringify(messages[at + 1] ?? 'no reply').slice(0, 400)}`);
  }

  /** Closed in peace, looked at once more by both programs. */
  async end(rules) {
    const views = await this.check(rules);
    await this.stop();
    await this.nobody('after closing');
    await this.rust(views, 'after closing');
  }
}

const SITE = { 'price.js': 'export const price = () => 2;\n', 'about.txt': 'About us\n', 'gone.txt': 'Here from the start\n', 'mine.txt': 'Of the person\n' };

/** The recorded reply, one word every `ms`. */
export const slowly = (vendor, ms) => CHAT[vendor].flatMap((line) => (line.includes(WORDS[vendor]) ? [line, { faber_pause: ms }] : [line]));
/** The recorded reply with something else after its first words. */
const after = (vendor, ...rest) => { const at = CHAT[vendor].findIndex((line) => line.includes(WORDS[vendor])) + 1; return [...CHAT[vendor].slice(0, at), ...rest]; };
export const heldAt = (vendor) => { const lines = after(vendor); return [...lines, { faber_hold: true }, ...CHAT[vendor].slice(lines.length)]; };

const all = [];
const add = (name, run, clis = ['claude']) => all.push({ name, run, clis });

// ---- Faber ended by force at each moment of an answer ----

for (const vendor of ['claude', 'codex']) {
  for (const ms of [0, 3, 8, 15, 30, 60, 100, 160, 250, 400, 700, 1100]) {
    add(`killed/${vendor}/${ms} ms after the message is sent`, async (w) => {
      w.use(vendor, slowly(vendor, 40));
      await w.start();
      void w.send('Why is the sky blue?', undefined, vendor);
      await sleep(ms);
      await w.kill();
      await w.again();
    }, [vendor]);
  }
  for (const ms of [0, 20, 60, 150, 400]) {
    add(`killed/${vendor}/${ms} ms after a second message`, async (w) => {
      await w.start();
      const id = await w.send('Why is the sky blue?', undefined, vendor);
      await w.engine.idle();
      w.use(vendor, slowly(vendor, 40));
      void w.send('And at sunset?', id, vendor);
      await sleep(ms);
      await w.kill();
      await w.again();
    }, [vendor]);
  }
  add(`killed/${vendor}/half a word`, async (w) => {
    w.use(vendor, heldAt(vendor));
    await w.start();
    await w.streaming(await w.send('Why is the sky blue?', undefined, vendor));
    await w.kill();
    await w.again();
  }, [vendor]);
  add(`killed/${vendor}/a card open`, async (w) => {
    w.use(vendor, recorded(`${vendor}/tools.jsonl`));
    await w.start();
    const id = await w.send('Create a.txt and b.txt.', undefined, vendor, { access: 'ask' });
    await w.card(id);
    await w.kill();
    await w.again();
  }, [vendor]);
  add(`killed/${vendor}/the moment a card is answered`, async (w) => {
    w.use(vendor, recorded(`${vendor}/tools.jsonl`));
    await w.start();
    const id = await w.send('Create a.txt and b.txt.', undefined, vendor, { access: 'ask' });
    const { turnId, permissions: [{ requestId }] } = await w.card(id);
    void w.engine.call('answer', { id, turnId, requestId, allow: true, always: false }).catch(() => {});
    await sleep(5);
    await w.kill();
    await w.again();
  }, [vendor]);
}

// ---- A save half done ----

// Each with how many saves come before the one that breaks. What the files of a project were is written by the native part, which
// no fault here reaches: the cases of a project below end Faber at a change of the disk instead.
const SAVES = { 'its conversation': '/data/conversations/[^/]+$', 'the list': '/data/conversation-list', 'the ledger': '/data/budget', 'the texts it was given': '/data/sent/' };
const SKIPS = { 'its conversation': [0, 1, 2, 4], 'the ledger': [0, 2] };
for (const [what, at] of Object.entries(SAVES)) {
  for (const how of ['half', 'beforeMove', 'afterMove']) {
    for (const skip of SKIPS[what] ?? [0]) {
      add(`saving/${what}, ${how}, save ${skip + 1}`, async (w) => {
        w.use('claude', slowly('claude', 40));
        await w.start({ faults: true });
        w.write('fake/fault.json', { at, how, skip });
        const id = await w.send('Why is the sky blue?');
        await w.engine.idle().catch(() => {});
        // Some are written only as Faber closes.
        w.note();
        if (w.engine.ended === undefined) await w.engine.stop();
        w.ok(existsSync(path.join(w.folder, 'fake/hits.txt')), 'no such save: the case proves nothing');
        if (id === undefined) w.told = 'it was gone before it answered';
        await w.again();
      });
    }
  }
}

// ---- The files of a project: what they were before the turn, and a rewind ----

/** A turn in which the AI changes, adds and removes files. */
const edited = async (w) => {
  w.use('claude', heldAt('claude'));
  await w.start();
  await w.inProject();
  const id = await w.send('Raise the price.');
  await w.streaming(id);
  const at = (name) => path.join(w.site, name);
  writeFileSync(at('price.js'), 'export const price = () => 3;\n');
  writeFileSync(at('new.txt'), 'Made by the AI\n');
  rmSync(at('gone.txt'));
  return id;
};
const files = (w) => Object.fromEntries(readdirSync(w.site).filter((name) => !name.startsWith('.')).map((name) => [name, readFileSync(path.join(w.site, name), 'utf8')]));
const { 'gone.txt': _, ...LEFT } = { ...SITE, 'price.js': 'export const price = () => 3;\n', 'new.txt': 'Made by the AI\n' };
const same = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
/** Back to before the turn, as the person asks for it: looked at first, then done. */
const rewound = async (w, id) => {
  const messageId = (await w.open(id)).messages.find((m) => m.role === 'user').id;
  const request = { conversationId: id, messageId, mode: 'files', savedVersions: [] };
  const seen = await w.engine.call('rewind_preview', { request });
  if (process.env.BREAK_TIMES) console.log(JSON.stringify([seen, (await w.engine.call('rewind_points', { id })).ok]));
  if (seen.error) return seen;
  return w.engine.call('rewind_restore', { request });
};
for (const count of [1, 3, 6, 10, 15, 25]) {
  add(`project/killed as the files before the turn are kept, change ${count}`, async (w) => {
    await w.start();
    await w.inProject();
    w.use('claude', slowly('claude', 40));
    const over = w.killedAt(count, path.join(w.folder, 'data'), 'rewind');
    void w.send('Raise the price.');
    await Promise.race([w.engine.exited, sleep(6000)]);
    if (!over()) { w.told = 'fewer changes'; await w.kill(); }
    w.ok(same(files(w), SITE), `the project's files changed: ${JSON.stringify(files(w))}`);
    await w.again();
  });
  add(`project/killed as the turn's files are recorded, change ${count}`, async (w) => {
    await edited(w);
    const over = w.killedAt(count, path.join(w.folder, 'data'), 'rewind');
    w.write('fake/release', '');
    await Promise.race([w.engine.exited, sleep(6000)]);
    if (!over()) { w.told = 'fewer changes'; await w.kill(); }
    w.ok(same(files(w), LEFT), `the project's files changed: ${JSON.stringify(files(w))}`);
    await w.again();
  });
}
for (const count of [1, 5, 15, 40]) {
  add(`project/killed as its copy is made, change ${count}`, async (w) => {
    await w.start();
    await w.inProject(true);
    const over = w.killedAt(count, path.join(w.folder, 'data'), 'copies');
    void w.send('Raise the price.');
    await Promise.race([w.engine.exited, sleep(8000)]);
    if (!over()) { w.told = 'fewer changes'; await w.kill(); }
    w.ok(same(files(w), SITE), `the project's own files changed: ${JSON.stringify(files(w))}`);
    await w.again();
  });
}
for (const [what, folder] of Object.entries({ 'its record': 'data', 'the project': 'site' })) {
  for (const count of [1, 2, 4, 7, 11]) {
    add(`project/killed in the middle of a rewind, change ${count} of ${what}`, async (w) => {
      const id = await edited(w);
      w.write('fake/release', '');
      await w.engine.idle();
      // Until what the turn left is recorded nobody can tell whose a change is, and a rewind keeps every file.
      for (let left = 100; left > 0 && !(await w.engine.call('rewind_points', { id })).ok?.every(({ sealed }) => sealed); left -= 1) await sleep(100);
      const over = w.killedAt(count, path.join(w.folder, folder), folder === 'data' ? 'rewind' : '');
      await Promise.race([rewound(w, id).catch(() => {}), w.engine.exited]);
      await Promise.race([w.engine.exited, sleep(500)]);
      if (!over()) { w.told = 'fewer changes'; await w.kill(); }
      // Whole texts only, each the old one or the AI's, and what nobody touched as it was.
      const now = files(w);
      w.note();
      await w.nobody('after the end by force');
      await w.start();
      // Looked at as Faber starts, before anything else may be done in the conversation. A rewind that was half done stays so
      // and is told: each file is the whole old one or the whole one of the AI, and all can go back or be undone.
      const { rewindNotice } = await w.open(id);
      const after = files(w);
      const whole = Object.keys({ ...SITE, ...LEFT }).every((name) => [SITE[name], LEFT[name]].includes(after[name]));
      w.ok(whole && Object.keys(after).every((name) => name in SITE || name in LEFT), `a file is neither of before nor of after: ${JSON.stringify(after)}; when Faber ended: ${JSON.stringify(now)}`);
      const half = !same(after, SITE) && !same(after, LEFT);
      w.ok(!half || rewindNotice === 'note.rewind.half', `half of the files went back, and nobody says so: ${rewindNotice}`);
      if (half) w.told = 'half done, and said';
      if (!same(after, SITE)) {
        const again = await rewound(w, id);
        w.ok(again.error === undefined && same(files(w), SITE), `it cannot be asked again: ${JSON.stringify(again).slice(0, 400)}, ${JSON.stringify(files(w))}`);
      }
      await w.check();
      await w.goesOn(id);
      w.site = undefined;
      await w.end();
    });
  }
}

// ---- A disk that is full ----

const STORES = { ...SAVES, 'the settings': '/data/settings', 'every file': '/data/' };
for (const [what, at] of Object.entries(STORES)) {
  add(`full disk/${what}, from the start`, async (w) => {
    await w.start({ faults: true });
    w.write('fake/fault.json', { at, how: 'full' });
    const id = await w.send('Why is the sky blue?');
    await w.engine.idle();
    rmSync(path.join(w.folder, 'fake/fault.json'));
    await w.check();
    await w.goesOn(id);
    await w.end();
  });
  add(`full disk/${what}, in the middle of the reply, and Faber killed`, async (w) => {
    w.use('claude', heldAt('claude'));
    await w.start({ faults: true });
    const id = await w.send('Why is the sky blue?');
    await w.streaming(id);
    w.write('fake/fault.json', { at, how: 'full' });
    w.write('fake/release', '');
    await w.engine.idle();
    const { messages } = await w.open(id);
    w.ok(messages.at(-1).status === 'done', `the reply ended as ${messages.at(-1).status}: ${messages.at(-1).error}`);
    await w.kill();
    await w.again();
  });
  add(`full disk/${what}, while Faber closes`, async (w) => {
    await w.start({ faults: true });
    const id = await w.send('Why is the sky blue?');
    await w.streaming(id);
    w.write('fake/fault.json', { at, how: 'full' });
    await w.engine.idle();
    w.note();
    await w.engine.stop();
    await w.again();
  });
}

// ---- A CLI that breaks ----

const RUBBISH = {
  'no JSON': ['%%% this is no JSON {', 'Segmentation fault', '\u0000\u0001\uFFFD'],
  'JSON of no shape': [null, 7, [], 'text', {}, { type: 5 }, { type: 'assistant' }, { type: 'assistant', message: null }, { type: 'stream_event' }, { type: 'stream_event', event: { delta: 3 } }, { type: 'user', message: { content: [{ type: 'tool_result' }] } }, { type: 'control_request' }, { method: 'item/completed' }, { method: 'item/completed', params: { item: null } }, { method: 7, params: [] }, { id: 'nobody', result: 1 }],
  'a line of 20 MB': [{ type: 'system', subtype: 'noise', text: 'x'.repeat(20_000_000) }],
  'the end of a turn that is not its own': [{ type: 'result', subtype: 'success', result: 7, usage: 'none', total_cost_usd: 'free' }],
};
for (const vendor of ['claude', 'codex']) {
  for (const [what, lines] of Object.entries(RUBBISH)) {
    add(`${vendor} speaks rubbish/${what}`, async (w) => {
      const at = after(vendor).length;
      // A text goes out as it is, without quotes.
      w.use(vendor, [...CHAT[vendor].slice(0, at), ...lines.map((msg) => ({ dir: 'out', msg })).map((entry) => JSON.stringify(entry)), ...CHAT[vendor].slice(at)]);
      await w.start();
      const id = await w.send('Why is the sky blue?', undefined, vendor);
      await w.engine.idle();
      const { messages } = await w.open(id);
      w.ok(['done', 'error'].includes(messages.at(-1).status), `the reply ended as ${messages.at(-1).status}`);
      await w.check();
      await w.goesOn(id, vendor);
      await w.end();
    }, [vendor]);
  }
  add(`${vendor} dies/before a word`, async (w) => {
    w.use(vendor, [...CHAT[vendor].slice(0, after(vendor).findIndex((line) => line.includes('"dir":"out"'))), { faber_die: 'It went away.' }]);
    await w.start();
    const id = await w.send('Why is the sky blue?', undefined, vendor);
    await w.engine.idle();
    await w.check();
    await w.goesOn(id, vendor);
    await w.end();
  }, [vendor]);
  add(`${vendor} dies/after its first words`, async (w) => {
    w.use(vendor, after(vendor, { faber_die: 'It went away.' }));
    await w.start();
    const id = await w.send('Why is the sky blue?', undefined, vendor);
    await w.engine.idle();
    const { messages } = await w.open(id);
    w.ok(messages.at(-1).status === 'error' && messages.at(-1).error && messages.at(-1).text !== '', `its words or its reason are gone: ${JSON.stringify(messages.at(-1)).slice(0, 300)}`);
    await w.goesOn(id, vendor);
    await w.end();
  }, [vendor]);
  add(`${vendor} hangs/and the person stops it`, async (w) => {
    w.use(vendor, heldAt(vendor));
    await w.start();
    const id = await w.send('Why is the sky blue?', undefined, vendor);
    await w.streaming(id);
    await w.engine.call('interrupt', { id });
    await w.engine.when(() => !w.engine.running.some((item) => item.conversationId === id && item.state === 'working'), 'the end of a stopped reply', 30_000);
    const { messages } = await w.open(id);
    const last = messages.at(-1);
    // The server all Codex conversations share answers neither the Stop nor a question about its health: Faber closes it and
    // says so, as Rust does.
    const ended = last.status === 'stopped' || (vendor === 'codex' && last.status === 'error' && last.error === 'reason.sharedServiceStopped');
    w.ok(ended && last.text !== '', `the stopped reply is ${JSON.stringify(last).slice(0, 300)}`);
    await w.goesOn(id, vendor);
    await w.end();
  }, [vendor]);
  add(`${vendor} hangs/and Faber closes`, async (w) => {
    w.use(vendor, heldAt(vendor));
    await w.start();
    await w.streaming(await w.send('Why is the sky blue?', undefined, vendor));
    await w.stop();
    await w.again();
  }, [vendor]);
}

// ---- More than one thing at once ----

add('two at once/two CLIs, one dies and Faber is killed', async (w) => {
  w.use('claude', heldAt('claude'));
  w.use('codex', heldAt('codex'));
  await w.start();
  const ids = await Promise.all([w.send('Why is the sky blue?', undefined, 'claude'), w.send('Why is grass green?', undefined, 'codex'), w.send('Why is snow white?', undefined, 'claude')]);
  await Promise.all(ids.map((id) => w.streaming(id)));
  w.write('fake/die-codex', '');
  await w.engine.when(() => !w.engine.running.some((item) => item.conversationId === ids[1] && item.state === 'working'), 'the end of the broken one');
  w.ok(w.engine.running.filter((item) => item.state === 'working').length === 2, 'the end of one took another along');
  await w.kill();
  await w.again();
}, ['claude', 'codex']);
add('two at once/six conversations, all answered', async (w) => {
  for (const vendor of w.clis) w.use(vendor, slowly(vendor, 10));
  await w.start();
  const ids = await Promise.all(Array.from({ length: 6 }, (_, i) => w.send(`Question ${i} of six?`, undefined, w.clis[i % 2])));
  await w.engine.idle();
  for (const id of ids) w.ok((await w.open(id)).messages.at(-1).status === 'done', `${id} was not answered`);
  await w.end();
}, ['claude', 'codex']);

for (const [name, cut] of Object.entries({ 'stopped, then sent on': 'stop', 'Faber killed': 'kill', 'Faber closed': 'close', 'the CLI dies': 'die' })) {
  add(`queue/${name}`, async (w) => {
    w.use('claude', heldAt('claude'));
    await w.start();
    const id = await w.send('Why is the sky blue?');
    await w.streaming(id);
    for (const text of ['Second', 'Third', 'Fourth']) await w.send(`${text} in the queue`, id);
    const waiting = (await w.open(id)).queued?.length;
    w.ok(waiting === 3, `${waiting} of three wait`);
    if (cut === 'stop') await w.engine.call('interrupt', { id });
    if (cut === 'die') w.write('fake/die-claude', '');
    if (cut === 'kill') await w.kill();
    if (cut === 'close') await w.stop();
    if (cut === 'kill' || cut === 'close') {
      await w.nobody('after the end');
      await w.start();
    }
    w.write('fake/release', '');
    w.use('claude');
    await w.engine.idle(600);
    await w.check();
    // Whatever still waits goes when the person sends it.
    for (let left = 6; left > 0; left -= 1) {
      const [next] = (await w.open(id)).queued ?? [];
      if (!next) break;
      const { error } = await w.engine.call('send_queued', { id, turnId: next.id });
      if (!w.ok(error === undefined, `what waits cannot be sent: ${JSON.stringify(error)}`)) break;
      await w.engine.idle(600);
    }
    const asked = w.asked();
    for (const text of ['Second', 'Third', 'Fourth']) w.ok(asked.filter((one) => one.includes(`${text} in the queue`)).length === 1, `"${text}" was given ${asked.filter((one) => one.includes(`${text} in the queue`)).length} times`);
    await w.goesOn(id);
    await w.end();
  });
}

for (const mode of ['dontAsk', 'plan', 'acceptEdits']) {
  add(`mode/${mode} picked with a card open`, async (w) => {
    w.use('claude', recorded('claude/tools.jsonl'));
    await w.start();
    const id = await w.send('Create a.txt and b.txt.', undefined, 'claude', { access: 'ask' });
    const { turnId, permissions: [{ requestId }] } = await w.card(id);
    const { error } = await w.engine.call('set_access', { id, level: mode });
    w.ok(error === undefined, `the mode cannot be changed: ${JSON.stringify(error)}`);
    const now = w.engine.running.find((item) => item.conversationId === id);
    w.told = `${now?.permissions?.length ?? 0} card`;
    if (now?.permissions?.some((one) => one.requestId === requestId)) await w.engine.call('answer', { id, turnId, requestId, allow: false, always: false });
    await sleep(300);
    await w.engine.call('interrupt', { id });
    await w.engine.when(() => !w.engine.running.some((item) => item.conversationId === id && item.state === 'working'), 'the end of the reply', 30_000);
    await w.check();
    await w.goesOn(id);
    await w.end();
  });
}

for (const vendor of ['claude', 'codex']) {
  add(`deleted/${vendor}, while it answers`, async (w) => {
    w.use(vendor, slowly(vendor, 60));
    await w.start();
    const id = await w.send('Why is the sky blue?', undefined, vendor);
    await w.streaming(id);
    const { error } = await w.engine.call('remove', { id });
    w.ok(error === undefined, `it cannot be deleted: ${JSON.stringify(error)}`);
    await w.engine.idle(800);
    w.ok(!existsSync(path.join(w.folder, 'data/conversations', `${id}.json`)), 'its file came back');
    const gone = ['Why is the sky blue?'];
    await w.check({ gone });
    await w.goesOn(undefined, vendor);
    await w.end({ gone });
    const left = readdirSync(path.join(w.folder, 'data'), { recursive: true }).filter((name) => String(name).includes(id));
    w.ok(left.length === 0, `files of it are left: ${left.join(', ')}`);
  }, [vendor]);
}

add('long/5,000 messages', async (w) => {
  const id = '5f1d0000-0000-4000-8000-000000005000';
  const at = Date.parse('2026-12-01T00:00:00Z');
  const messages = Array.from({ length: 5000 }, (_, i) => ({ id: `m${i}`, role: i % 2 ? 'assistant' : 'user', text: i % 2 ? `Answer ${i}. ${'Some words of an answer. '.repeat(40)}` : `Old question ${i}`, at: at + i * 1000, ...(i % 2 ? { vendor: 'claude', model: 'claude-haiku-5-5', status: 'done', finishedAt: at + i * 1000 + 500 } : {}) }));
  mkdirSync(path.join(w.folder, 'data/conversations'), { recursive: true });
  w.write(`data/conversations/${id}.json`, { id, title: 'A long one', area: 'chat', choice: { vendor: 'claude' }, messages, sessions: {}, createdAt: at, updatedAt: at + 5_000_000 });
  await w.start();
  const began = performance.now();
  await w.open(id);
  const opened = performance.now() - began;
  w.use('claude', heldAt('claude'));
  const asked = performance.now();
  await w.send('Why is the sky blue?', id);
  await w.streaming(id);
  const first = performance.now() - asked;
  await sleep(300);
  await w.kill();
  await w.nobody('after the end by force');
  await w.start();
  const again = await w.open(id);
  w.ok(again.messages.some((m) => m.text === 'Why is the sky blue?'), 'the message is not there after the end by force');
  await w.goesOn(id);
  const size = statSync(path.join(w.folder, `data/conversations/${id}.json`)).size;
  w.told = `opened in ${Math.round(opened)} ms, first words after ${Math.round(first)} ms, ${(size / 1e6).toFixed(1)} MB on the disk`;
  await w.stop();
  await w.nobody('after closing');
  const held = w.read(`data/conversations/${id}.json`).messages;
  w.ok(held.filter((m) => /^Old question/.test(m.text)).length === 2500, 'old messages are gone');
});

/** Every case asked for. day.mjs lives in the same `World`, and runs none of them. */
async function walk() {
  const wanted = opts.cases ? opts.cases.split(';') : [''];
  const [part, parts] = (opts.shard ?? '1/1').split('/').map(Number);
  const waiting = all.filter(({ name }) => wanted.some((text) => name.includes(text))).filter((_, at) => at % parts === part - 1);
  if (waiting.length === 0) throw new Error('no such case');
  const results = [];
  const began = Date.now();
  await Promise.all(Array.from({ length: Number(opts.workers) }, async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      const world = new World(next.name, next.clis);
      const at = Date.now();
      try {
        await next.run(world);
      } catch (error) {
        world.broken.push(`${error.message.slice(0, 900)} (the engine: ${world.engine?.ended ?? 'open'})${world.engine?.stderr ? `\n      it said: ${world.engine.stderr.slice(-600)}` : ''}`);
        world.note();
        world.engine?.child.kill();
      }
      results.push({ name: next.name, broken: world.broken, told: world.told });
      console.log(`${world.broken.length ? 'BROKE' : 'held '} ${next.name}  ${((Date.now() - at) / 1000).toFixed(1)}s${world.told ? `  (${world.told})` : ''}`);
      for (const what of new Set(world.broken)) console.log(`    - ${what}`);
      if (!opts.keep && !world.broken.length) rmSync(world.folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  }));
  if (opts.report) writeFileSync(opts.report, JSON.stringify(results, null, 2));
  const broke = results.filter(({ broken }) => broken.length).length;
  console.log(`${results.length - broke} of ${results.length} held, in ${Math.round((Date.now() - began) / 1000)} s`);
  process.exit(broke ? 1 : 0);
}
if (import.meta.main) await walk();
