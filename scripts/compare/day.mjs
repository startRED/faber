// An ordinary day in fast forward, with the whole engine (`src/host/main.ts`) and the fake CLIs: one engine stays open from the
// morning to past midnight while the person works in three projects and the Chat, the same round of work again and again, then
// Faber is closed and opened five times. A leak shows as a round that ends with more than the one before it.
//
//   node scripts/compare/day.mjs [--rounds 4] [--only <words of steps, with semicolons>] [--keep] [--report <file>]
//
// At the end: no message lost, doubled or without a reply; the disk says what memory said; no process, no temporary file and no
// handle left; and nothing in the log that is not expected. Exit 1 when something is not so.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CHAT, heldAt, recorded, slowly, World } from './break.mjs';
import { ROOT } from './engine.mjs';

const CLOCK = `--import=${pathToFileURL(path.join(ROOT, 'scripts/compare/day-clock.mjs')).href}`;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const opts = { rounds: 4, only: '', keep: false, report: '' };
for (let i = 2; i < process.argv.length; i += 1) {
  const arg = process.argv[i];
  if (arg === '--keep') opts.keep = true;
  else if (['--rounds', '--only', '--report'].includes(arg)) opts[arg.slice(2)] = process.argv[++i];
  else throw new Error(`unknown argument ${arg}`);
}
const ROUNDS = Number(opts.rounds);
const powershell = (script) => spawnSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8', windowsHide: true }).stdout ?? '';
/** The recording with two cards, and a plain turn for what Faber asks by itself once a piece of work ended. */
const cards = (vendor) => [...recorded(`${vendor}/tools.jsonl`), ...CHAT[vendor].slice(CHAT[vendor].findIndex((line) => line.startsWith('{"dir":"in"') && /"type":"user"|"turn\/start"/.test(line)))];
/** The person says yes to both cards of the recording, which holds a yes and a no. */
const allowed = cards('claude').map((line) => (line.startsWith('{"dir":"in"') ? line.replace('"behavior":"deny"', '"behavior":"allow"') : line));
const agy = (name) => recorded(`agy/${name}.jsonl`);

class Day extends World {
  constructor() {
    super('day', ['claude', 'codex']);
    // Antigravity answers only its own recordings.
    this.clis.push('gemini');
    this.ahead = 0;
    this.log = '';
    this.count = 0;
    this.measures = 0;
    this.projects = [];
    this.mine = [];
    this.gone = [];
    this.copied = new Set();
  }

  /** A Codex of today: the older ones of the recordings keep their server for good. */
  use(vendor, lines = CHAT[vendor], more) { super.use(vendor, vendor === 'codex' ? lines.map((line) => typeof line !== 'string' ? line : line.replace(/faber\/0\.\d+\.\d+ /, 'faber/0.166.0 ')) : lines, more); }

  async start() {
    // It is eight in the morning for this engine, so that midnight comes within the day.
    const ahead = ((8 - new Date().getUTCHours()) % 24 + 24) % 24;
    this.offset ??= ahead > 14 ? ahead - 24 : ahead;
    // `Etc/GMT` counts the other way round.
    const engine = await super.start({ more: { NODE_OPTIONS: CLOCK, TZ: `Etc/GMT${this.offset > 0 ? '-' : '+'}${Math.abs(this.offset)}` } });
    this.log += engine.stderr;
    engine.child.stderr.on('data', (text) => { this.log += text; });
    await this.does('set_clock', { utcOffset: this.offset * 3600 });
    return engine;
  }

  /** A command that has to work. */
  async does(command, args, by) {
    const { ok, error } = await this.engine.call(command, args, by);
    this.ok(error === undefined, `${this.at}: ${command} is refused: ${JSON.stringify(error)}`);
    return ok;
  }
  /** The clock goes on by this much, with every timer on the way. */
  async later(ms) {
    this.ahead += ms;
    this.write('fake/clock', String(this.ahead));
    const until = Date.now() + 60_000;
    while (this.clock() < this.ahead && Date.now() < until) await sleep(20);
    this.ok(this.clock() >= this.ahead, `${this.at}: the clock stands still`);
    await sleep(100);
    await this.engine.idle();
  }
  clock() { try { return Number(readFileSync(path.join(this.folder, 'fake/clock-at'), 'utf8')); } catch { return 0; } }

  async project(name, copies) {
    const site = path.join(this.folder, name);
    mkdirSync(site);
    for (const [file, text] of Object.entries({ 'price.js': 'export const price = () => 2;\n', 'about.txt': `About ${name}\n`, '.gitignore': 'node_modules/\n' })) writeFileSync(path.join(site, file), text);
    const git = (...args) => execFileSync('git', ['-c', 'user.name=Ana', '-c', 'user.email=ana@example.com', '-c', 'core.autocrlf=false', ...args], { cwd: site, windowsHide: true, stdio: 'ignore' });
    for (const args of [['init', '-q'], ['add', '-A'], ['commit', '-q', '-m', 'first']]) git(...args);
    const [{ id }] = await this.does('open_folders', { paths: [site] });
    await this.does('project_copies', { projectId: id, on: copies });
    this.projects.push({ id, site });
  }
  /** Where the next conversation works: the Chat, or one of the projects. */
  in(at) { this.project = this.projects[at]?.id; }

  /** The person's words, once in the whole day. The id of the conversation. */
  async ask(id, vendor, more) {
    this.count += 1;
    const its = await this.send(`Question ${this.count} (${this.at})`, id, vendor, more);
    const { refused } = this.sent.at(-1);
    this.ok(refused === undefined, `${this.at}: a message is refused: ${JSON.stringify(refused)}`);
    if (id === undefined && its) this.mine.push(its);
    return its ?? id;
  }
  async rests(id, status = 'done') {
    await this.engine.idle();
    let { messages } = await this.open(id);
    // A turn whose card was just answered is not at work again yet.
    for (let left = 100; left > 0 && messages.at(-1).status === 'streaming'; left -= 1) {
      await sleep(100);
      await this.engine.idle();
      ({ messages } = await this.open(id));
    }
    this.ok(messages.at(-1).status === status, `${this.at}: the reply ended as ${messages.at(-1).status} (${JSON.stringify(messages.at(-1).error ?? null)})`);
  }
  /** Answers the card of a conversation, and waits until it is off the reply. */
  async answers(id, command, args) {
    const { turnId, permissions: [card] } = await this.card(id);
    await this.does(command, { id, turnId, requestId: card.requestId, ...args });
    await this.engine.when(() => !this.engine.running.some((item) => item.conversationId === id && item.permissions?.some((one) => one.requestId === card.requestId)), 'the card to go', 20_000);
    return card;
  }
  remember(id) {
    const texts = this.sent.filter((one) => one.id === id).map(({ text }) => text);
    this.gone.push(...texts);
    this.mine = this.mine.filter((one) => one !== id);
  }

  /** What the engine holds now, a while after the last piece of work. */
  async measure(name) {
    await this.later(HOUR);
    const number = (this.measures += 1);
    this.write('fake/measure', String(number));
    const file = path.join(this.folder, `fake/measured-${number}.json`);
    await this.engine.when(() => existsSync(file) && readFileSync(file, 'utf8').endsWith('}'), 'the measure', 20_000);
    const { heapUsed, external, rss, late, holds } = JSON.parse(readFileSync(file, 'utf8'));
    const pid = this.engine.child.pid;
    const said = process.platform === 'win32' ? powershell(`(Get-Process -Id ${pid}).HandleCount; $all = Get-CimInstance Win32_Process; $on = @(${pid}); while ($on) { $on = @($all | Where-Object { $_.ParentProcessId -in $on -and $_.CreationDate -ge (Get-Process -Id ${pid}).StartTime }); $on | ForEach-Object { "$($_.Name) $($_.CommandLine)" }; $on = @($on.ProcessId) }`) : '';
    const [handles = '0', ...children] = said.trim().split(/\r?\n/);
    const mb = (bytes) => Number((bytes / 2 ** 20).toFixed(1));
    const one = { name, heap: mb(heapUsed), external: mb(external), rss: mb(rss), timers: late, handles: Number(handles), holds, children: children.filter((line) => !/^conhost/i.test(line)) };
    console.log(`      ${name}: ${one.heap} MB used, ${one.external} outside the heap, ${one.rss} in all; ${one.handles} handles, ${late} long timers, ${JSON.stringify(holds)}, ${one.children.length} processes`);
    for (const child of one.children) console.log(`        ${child.slice(0, 200)}`);
    return one;
  }

  /** One look at all processes: a day starts hundreds of CLIs, and Windows gives their numbers to other programs. */
  async nobody(when) {
    let left = [];
    for (let looks = 5; looks > 0; looks -= 1) {
      left = powershell(`Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*fake-cli*' -and $_.CommandLine.Contains('${this.folder}') } | ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }`).trim().split(/\r?\n/).filter(Boolean);
      if (left.length === 0) return;
      await sleep(1_000);
    }
    this.ok(false, `${when}: ${left.length} processes are left: ${left.join(' | ').slice(0, 600)}`);
  }

  /** What is on the disk is what the person sees. */
  async disk() {
    // A title may still come, and a change is written a moment later.
    await this.engine.idle(1_000);
    const views = await this.shown();
    const line = ({ title, messages, queued, archivedAt, pinnedAt }) => JSON.stringify([title, archivedAt ?? null, pinnedAt ?? null, messages.map((m) => [m.id, m.role, m.text, m.status ?? null, m.error ?? null]), (queued ?? []).map((q) => [q.id, q.text])]);
    for (const view of views) {
      const file = path.join(this.folder, `data/conversations/${view.id}.json`);
      if (!this.ok(existsSync(file), `${view.id} (${view.title}) is not on the disk`)) continue;
      const [shown, kept] = [line(view), line(JSON.parse(readFileSync(file, 'utf8')))];
      const at = [...shown].findIndex((char, i) => char !== kept[i]);
      this.ok(shown === kept, `${view.id}: the disk says something else: ${shown.slice(Math.max(0, at - 60), at + 160)} | ${kept.slice(Math.max(0, at - 60), at + 160)}`);
    }
    const files = readdirSync(path.join(this.folder, 'data/conversations')).filter((name) => name.endsWith('.json'));
    this.ok(files.length === views.length, `${files.length} conversations on the disk, ${views.length} shown`);
    return views.map((view) => [view.id, line(view)]);
  }
}
const STEPS = {
  async 'two AIs in one chat, with a change of model'(w) {
    const id = await w.ask(undefined, 'claude');
    await w.rests(id);
    await w.does('set_choice', { id, choice: { vendor: 'claude', model: 'haiku', effort: 'low' } });
    await w.ask(id, 'claude', { choice: { vendor: 'claude', model: 'haiku', effort: 'low' } });
    await w.rests(id);
    await w.does('set_choice', { id, choice: { vendor: 'codex' } });
    await w.ask(id, 'codex');
    await w.rests(id);
    await w.does('rename', { id, title: `Renamed ${w.count}` });
    await w.does('pin', { id, on: true });
    await w.does('pin', { id, on: false });
  },
  async 'a yes and a no'(w) {
    // In a project a plan comes before anything but an edit of its own files, so the commands of Codex are asked in the Chat.
    const folder = /"file_path":"(.*?)\\\\a\.txt"/.exec(recorded('claude/tools.jsonl').join('\n'))[1];
    for (const vendor of ['claude', 'codex']) {
      w.in(vendor === 'claude' ? 0 : undefined);
      w.use(vendor, cards(vendor).map((line) => line.replaceAll(folder, JSON.stringify(w.projects[0].site).slice(1, -1))));
      const id = await w.ask(undefined, vendor, { access: 'ask' });
      await w.answers(id, 'answer', { allow: true, always: false });
      await w.answers(id, 'answer', { allow: false, always: false });
      await w.rests(id);
    }
  },
  async 'an Always, taken back'(w) {
    w.use('claude', allowed);
    const id = await w.ask(undefined, 'claude', { access: 'ask' });
    const { tool } = await w.answers(id, 'answer', { allow: true, always: true });
    await w.rests(id);
    await w.does('forget_grant', { id, tool });
  },
  async 'a card that waits for two hours, then a stricter level'(w) {
    w.use('claude', cards('claude'));
    const id = await w.ask(undefined, 'claude', { access: 'ask' });
    await w.card(id);
    await w.later(2 * HOUR);
    await w.does('set_access', { id, level: 'plan' });
    await sleep(300);
    await w.does('interrupt', { id });
    await w.engine.when(() => !w.engine.running.some((item) => item.conversationId === id), 'the end of the reply', 30_000);
    w.use('claude');
    await w.ask(id, 'claude');
    await w.rests(id);
  },
  async 'a plan approved'(w) {
    w.use('claude', recorded('claude/approve-plan.jsonl'));
    const id = await w.ask(undefined, 'claude', { access: 'plan' });
    await w.card(id);
    w.use('claude', recorded('claude/approve-plan-run.jsonl'));
    await w.answers(id, 'approve_plan', { mode: 'acceptEdits' });
    await w.rests(id);
  },
  async 'a question answered'(w) {
    w.use('codex', recorded('codex/question.jsonl'), { any: false });
    // This recording answers its own words only.
    w.count += 1;
    const text = JSON.parse(recorded('codex/question.jsonl').find((line) => line.includes('"turn/start"'))).msg.params.input[0].text;
    const { ok: id, error } = await w.engine.call('send', { req: { area: 'project', projectId: w.project, text, choice: { vendor: 'codex' } } });
    if (!w.ok(error === undefined, `the question is refused: ${JSON.stringify(error)}`)) return;
    w.mine.push(id);
    const { permissions: [{ input }] } = await w.card(id);
    await w.answers(id, 'answer_question', { answers: { [input.questions[0].question]: 'Português' } });
    await w.rests(id);
  },
  async 'Antigravity asks, and answers'(w) {
    w.use('gemini', agy('acp-approval-allow'));
    const id = await w.ask(undefined, 'gemini', { access: 'ask' });
    await w.answers(id, 'answer', { allow: true, always: false });
    await w.rests(id);
    w.use('gemini', agy('acp-plain'));
    await w.rests(await w.ask(undefined, 'gemini'));
  },
  async 'stopped in the middle'(w) {
    for (const vendor of ['claude', 'codex']) {
      w.use(vendor, slowly(vendor, 60));
      const id = await w.ask(undefined, vendor);
      await w.streaming(id);
      await w.does('interrupt', { id });
      await w.engine.when(() => !w.engine.running.some((item) => item.conversationId === id && item.state === 'working'), 'the end of a stopped reply', 30_000);
      w.use(vendor);
      await w.ask(id, vendor);
      await w.rests(id);
    }
  },
  async 'a queue, moved, changed and sent'(w) {
    rmSync(path.join(w.folder, 'fake/release'), { force: true });
    w.use('claude', heldAt('claude'));
    const id = await w.ask(undefined, 'claude');
    await w.streaming(id);
    for (let i = 0; i < 4; i += 1) await w.ask(id, 'claude');
    const waits = (await w.open(id)).queued ?? [];
    if (!w.ok(waits.length === 4, `${waits.length} of four messages wait`)) return;
    await w.does('move_queued', { id, turnId: waits[2].id, up: true });
    await w.does('remove_queued', { id, turnId: waits[1].id });
    w.gone.push(waits[1].text);
    const other = `${waits[3].text}, said again`;
    await w.does('edit_queued', { id, turnId: waits[3].id, text: other });
    w.sent.find(({ text }) => text === waits[3].text).text = other;
    w.use('claude');
    w.write('fake/release', '');
    await w.rests(id);
    for (let left = 6; left > 0; left -= 1) {
      const [next] = (await w.open(id)).queued ?? [];
      if (!next) break;
      await w.does('send_queued', { id, turnId: next.id });
      await w.engine.idle(600);
    }
    await w.rests(id);
  },
  async 'a helper told more, and one stopped'(w) {
    const helper = (view) => view.messages.flatMap((message) => message.tools ?? []).find((tool) => /helper/i.test(tool.name))?.id;
    for (const what of ['tell', 'stop']) {
      rmSync(path.join(w.folder, 'fake/release'), { force: true });
      rmSync(path.join(w.folder, 'fake/held'), { force: true });
      w.use('claude', recorded('claude/helper-call.jsonl'));
      w.use('codex', recorded('codex/helper-told.jsonl'), { hold: true });
      const id = await w.ask(undefined, 'claude');
      await w.engine.when(() => existsSync(path.join(w.folder, 'fake/held')), 'the helper at work', 60_000);
      const callId = helper(await w.open(id));
      if (w.ok(callId, 'no helper is shown')) await w.engine.call(`${what}_helper`, { id, callId, ...(what === 'tell' && { text: 'Also say whether retries above 5 would be risky.' }) });
      w.write('fake/release', '');
      await w.engine.idle(600);
    }
    for (const vendor of ['claude', 'codex']) w.use(vendor);
  },
  async 'an AI starts a conversation'(w) {
    const id = await w.ask(undefined, 'claude');
    await w.rests(id);
    const { ok, error } = await w.engine.call('start_conversation', { title: `Prices ${w.count}`, brief: `Say what one loaf costs (${w.count}).` }, id);
    w.ok(error === undefined, `no conversation is started: ${JSON.stringify(error)}`);
    await w.engine.idle(600);
    if (ok) w.mine.push(ok.id ?? ok);
  },
  async 'a command left running'(w) {
    rmSync(path.join(w.folder, 'fake/release'), { force: true });
    w.use('claude', recorded('claude/background-command-own-turn.jsonl'));
    const id = await w.ask(undefined, 'claude');
    await w.engine.when(() => w.engine.said.some(({ event }) => event?.type === 'message' && event.conversationId === id && event.message.role === 'assistant' && event.message.status === 'done'), 'the reply', 30_000).catch(() => {});
    w.write('fake/release', '');
    await w.engine.idle(600);
    w.use('claude');
  },
  async 'a branch'(w) {
    const id = await w.ask(undefined, 'claude');
    await w.rests(id);
    const answer = (await w.open(id)).messages.at(-1).id;
    const branch = await w.does('branch_here', { conversationId: id, messageId: answer });
    w.copied.add(branch);
    w.mine.push(branch);
    await w.ask(branch, 'codex');
    await w.rests(branch);
  },
  async 'a private chat'(w) {
    const id = await w.does('start_temporary_chat', {});
    await w.ask(id, 'claude');
    await w.rests(id);
    await w.does('close_chat', { id });
    w.remember(id);
  },
  async 'put away, brought back and deleted'(w) {
    const chats = [];
    for (const id of w.mine) if ((await w.open(id)).area === 'chat') chats.push(id);
    const [first, second, third] = chats;
    for (const id of [first, second]) await w.does('archive', { id, on: true });
    await w.does('archive', { id: second, on: false });
    await w.engine.idle();
    await w.does('remove', { id: third, discard: true });
    w.remember(third);
    const group = await w.does('create_chat_group', { name: `Recipes ${w.count}` });
    await w.does('move_chat_to_group', { conversationId: second, groupId: group.id });
    await w.does('remove_chat_group', { id: group.id });
    for (const [visible, focused] of [[false, false], [true, true]]) await w.does('quota_attention', { visible, focused });
  },
};
/** Which project each step works in; without one, the Chat. */
const PLACE = { 'a plan approved': 2, 'a question answered': 1, 'Antigravity asks, and answers': 1, 'stopped in the middle': 2, 'a helper told more, and one stopped': 0, 'an AI starts a conversation': 1, 'a command left running': 0 };

const w = new Day();
const began = Date.now();
const marks = [];
try {
  w.at = 'the morning';
  w.write('fake/release', '');
  await w.start();
  for (const vendor of ['claude', 'codex', 'antigravity']) await w.engine.call('setup_check', { vendor });
  for (const [name, copies] of [['bakery', false], ['shop', false], ['garden', true]]) await w.project(name, copies);
  marks.push(await w.measure('opened'));
  const wanted = opts.only.split(';');
  for (let round = 1; round <= ROUNDS; round += 1) {
    for (const [name, run] of Object.entries(STEPS).filter(([name]) => wanted.some((text) => name.includes(text)))) {
      const at = Date.now();
      const before = w.broken.length;
      w.at = `${name}, ${round}`;
      w.in(PLACE[name]);
      for (const vendor of ['claude', 'codex']) w.use(vendor);
      try {
        await run(w);
      } catch (error) {
        if (w.engine.ended !== undefined) throw error;
        w.broken.push(`${w.at}: ${error.message.slice(0, 600)}`);
        for (const { conversationId } of w.engine.running) await w.engine.call('interrupt', { id: conversationId });
        w.write('fake/release', '');
        await w.engine.idle().catch(() => {});
      }
      console.log(`${w.broken.length > before ? 'BROKE' : 'held '} ${w.at}  ${((Date.now() - at) / 1000).toFixed(1)}s`);
      for (const what of w.broken.slice(before)) console.log(`    - ${what}`);
      w.write('fake/release', '');
      await w.later(5 * MINUTE);
    }
    marks.push(await w.measure(`round ${round}`));
  }

  w.at = 'the evening';
  console.log(`      ${w.mine.length} conversations, ${w.count} messages, the clock ${(w.ahead / HOUR).toFixed(1)} hours ahead`);
  const looks = async () => {
    // What a branch took along stands in both conversations.
    const shown = w.shown;
    w.shown = async () => (await shown.call(w)).map((view) => (w.copied.has(view.id) ? { ...view, messages: view.messages.slice(-2) } : view));
    await w.check({ gone: w.gone });
    w.shown = shown;
    return w.disk();
  };
  let kept = await looks();
  for (let time = 1; time <= 5; time += 1) {
    w.at = `opened again, ${time}`;
    await w.stop();
    await w.nobody(`closed, ${time}`);
    await w.start();
    const now = await looks();
    for (const [id, line] of kept) w.ok(now.some(([one, other]) => one === id && other === line), `${w.at}: ${id} is not as it was closed: ${line.slice(0, 200)} | ${now.find(([one]) => one === id)?.[1].slice(0, 200)}`);
    w.in(time % 2 ? 0 : undefined);
    for (const vendor of ['claude', 'codex']) w.use(vendor);
    // Closed in the middle of an answer the third time.
    const id = await w.ask(undefined, time % 2 ? 'claude' : 'codex');
    await w.rests(id);
    if (time === 3) {
      w.use('claude', slowly('claude', 80));
      await w.streaming(await w.ask(undefined, 'claude'));
      await w.stop();
      await w.nobody('closed in the middle');
      await w.start();
    }
    kept = await looks();
    console.log(`      ${w.at}: ${kept.length} conversations`);
  }
  // The same conversations in an engine that did none of the work: what is above this one keeps for itself.
  await w.measure('opened with all of them');
  await w.stop();
  await w.nobody('the last close');

  const left = (dir, odd) => (existsSync(path.join(w.folder, dir)) ? readdirSync(path.join(w.folder, dir), { recursive: true }).map(String).filter(odd) : []);
  const temporary = [...left('tmp', () => true), ...left('data', (name) => /\.tmp$|\.new$|\.part$|[\\/]\.faber-/i.test(name)), ...w.projects.flatMap(({ site }) => left(path.basename(site), (name) => /\.tmp$|^\.faber[\\/]tmp/i.test(name)))];
  w.ok(temporary.length === 0, `temporary files are left: ${temporary.slice(0, 20).join(', ')}`);

  // The first round loads what the engine keeps for good.
  const [first, last] = [marks[1], marks.at(-1)];
  if (first && last !== first) {
    const rounds = marks.length - 2;
    w.ok(last.heap - first.heap <= 2 * rounds, `the heap grew from ${first.heap} to ${last.heap} MB in ${rounds} rounds`);
    w.ok(last.handles - first.handles <= 10 * rounds, `the handles grew from ${first.handles} to ${last.handles} in ${rounds} rounds`);
    w.ok(last.timers - first.timers <= 2, `the long timers grew from ${first.timers} to ${last.timers}`);
  }
  for (const mark of marks) w.ok(mark.children.length === 0, `${mark.name}: ${mark.children.length} processes an hour after the last work: ${mark.children[0]?.slice(0, 200)}`);
} catch (error) {
  w.broken.push(`${w.at}: ${error.stack.slice(0, 900)}`);
  w.note();
  w.engine?.child.kill();
}
const lines = [...new Set(w.log.split(/\r?\n/).filter(Boolean))];
const EXPECTED = [/^faber: copy sweep retired \d+, kept 0 without a confirmed merge, kept \d+ busy$/];
const odd = lines.filter((line) => !EXPECTED.some((known) => known.test(line)));
w.ok(odd.length === 0, `the log holds ${odd.length} lines nobody expects:\n        ${odd.slice(0, 30).map((line) => line.slice(0, 300)).join('\n        ')}`);
const slow = existsSync(path.join(w.folder, 'data/engine-slow.log')) ? readFileSync(path.join(w.folder, 'data/engine-slow.log'), 'utf8').split('\n').filter(Boolean) : [];
if (slow.length) console.log(`      slow: ${slow.length} lines\n        ${slow.slice(0, 20).join('\n        ')}`);

for (const what of new Set(w.broken)) console.log(`  - ${what}`);
if (opts.report) writeFileSync(opts.report, JSON.stringify({ broken: w.broken, marks, slow, log: lines }, null, 2));
console.log(`${w.broken.length === 0 ? 'the day held' : `${new Set(w.broken).size} things broke`}, in ${Math.round((Date.now() - began) / 1000)} s`);
if (!opts.keep && !w.broken.length) rmSync(w.folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
process.exit(w.broken.length ? 1 : 0);
