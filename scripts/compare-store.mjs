// Whether the TypeScript store and the Rust engine can take turns on one data folder and lose nothing: Rust writes it, the
// store opens, edits and saves it, and Rust opens it again. Then a very long conversation, for time and memory.
//
//   node scripts/compare-store.mjs [--big <megabytes, 100>] [--only interchange|export|big]
//        [--show: the lines the two exports write another way]
//
// `FABER_REFERENCE` names the Rust program; without it, `../ts-refbin/reference.exe`. Everything is written under
// `FABER_COMPARE_DIR` (default `../ts-tmp/store`) and removed at the end. Skipped, with a word, when the program is absent.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { Marked } from 'marked';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REFERENCE = process.env.FABER_REFERENCE ?? path.resolve(ROOT, '../ts-refbin/reference.exe');
const BASE = process.env.FABER_COMPARE_DIR ?? path.resolve(ROOT, '../ts-tmp/store');
const option = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined);

const { openArchive } = await import('../src/store/archive.ts');
const { openStore } = await import('../src/store/store.ts');
const { editable } = await import('../src/store/messages.ts');
const { sanitizeLedger } = await import('../src/store/ledger.ts');
const { markdown, Paths } = await import('../src/store/export.ts');

// ---- The Rust engine, one command per line ----

/** Nothing of the person's is reachable from the child: its home, its data and its network are inside `world`. */
const environment = (world) => {
  const windows = process.env.SystemRoot ?? 'C:\\Windows';
  const home = path.join(world, 'home');
  const temporary = path.join(world, 'tmp');
  for (const folder of [home, temporary]) mkdirSync(folder, { recursive: true });
  return {
    SystemRoot: windows, windir: windows, SystemDrive: process.env.SystemDrive, ComSpec: path.join(windows, 'System32/cmd.exe'), PATHEXT: '.COM;.EXE',
    PATH: path.join(windows, 'System32'), HOME: home, USERPROFILE: home, CODEX_HOME: path.join(home, '.codex'),
    APPDATA: path.join(home, 'AppData/Roaming'), LOCALAPPDATA: path.join(home, 'AppData/Local'), TEMP: temporary, TMP: temporary,
    FABER_DATA_DIR: path.join(world, 'data'), FABER_HIDDEN: '1', FABER_CLI_CLAUDE: '', FABER_CLI_CODEX: '', FABER_CLI_GEMINI: '',
    FABER_SETUP_SOURCE: 'http://127.0.0.1:1', HTTP_PROXY: 'http://127.0.0.1:1', HTTPS_PROXY: 'http://127.0.0.1:1', ALL_PROXY: 'http://127.0.0.1:1',
  };
};

/** Runs `work` with a started engine and waits for it to end well, so its last saves are on the disk. */
const withRust = async (world, work) => {
  const child = spawn(REFERENCE, [], { env: environment(world), cwd: world, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const waiting = new Map();
  let stderr = '';
  let ready;
  let fail;
  const started = new Promise((done, broken) => { ready = done; fail = broken; });
  child.stderr.on('data', (text) => { stderr = (stderr + text).slice(-4000); });
  child.stdin.on('error', () => {});
  const ended = new Promise((done) => child.once('close', done));
  void ended.then((code) => {
    const error = new Error(`the reference ended (${code}): ${stderr}`);
    fail(error);
    for (const { broken } of waiting.values()) broken(error);
  });
  createInterface({ input: child.stdout }).on('line', (line) => {
    const said = JSON.parse(line);
    if (said.ready) ready();
    if (!('id' in said)) return;
    const { done, broken, command } = waiting.get(said.id);
    waiting.delete(said.id);
    if ('error' in said) broken(new Error(`${command}: ${JSON.stringify(said.error)}`));
    else done(said.ok);
  });
  let next = 1;
  const call = (command, args = {}) => new Promise((done, broken) => {
    waiting.set(next, { done, broken, command });
    child.stdin.write(`${JSON.stringify({ id: next++, command, args })}\n`);
  });
  try {
    await started;
    return await work(call);
  } finally {
    child.stdin.end();
    const late = setTimeout(() => child.kill(), 30_000);
    await ended;
    clearTimeout(late);
  }
};

// ---- The files, read by neither engine ----

/** A conversation's JSON as its files say, joined here so no code under test vouches for itself. */
const raw = (data, id) => {
  const main = JSON.parse(readFileSync(path.join(data, 'conversations', `${id}.json`), 'utf8'));
  if (!main.earlierMessages) return main;
  const { earlierMessages, newestMessages, ...fields } = main;
  const folder = path.join(data, 'conversations', `${id}.parts`);
  const earlier = earlierMessages.parts.flatMap(({ file, count, bytes }) => {
    const text = readFileSync(path.join(folder, file));
    const messages = JSON.parse(text.toString('utf8'));
    assert.equal(text.length, bytes, `${file} is as long as the main file says`);
    assert.equal(messages.length, count);
    return messages;
  });
  assert.deepEqual(readdirSync(folder).sort(), earlierMessages.parts.map((p) => p.file).sort(), 'no part is left over');
  return { ...fields, messages: [...earlier, ...newestMessages] };
};
const bytesOf = (data, id) => readFileSync(path.join(data, 'conversations', `${id}.json`), 'utf8');

// ---- What is compared ----

const fixture = (name) => JSON.parse(readFileSync(path.join(ROOT, 'tests/fixtures', name), 'utf8'));
/** Numbers JavaScript would write another way, for the input of a step: the word stands for them until the file is made. */
const NUMBERS = '"@numbers"';
const SPELLED = '[5.0,-0.0,1e16,1.5e300,12345678901234567890,-9007199254740993,0.1,1e-7]';
const fileText = (c) => JSON.stringify(c).replaceAll(NUMBERS, SPELLED);
const LINE = 'test result: ok. 42 passed; 0 failed; finished in 0.31s\n';
const text = (chars) => LINE.repeat(Math.ceil(chars / LINE.length)).slice(0, chars);
/** Replies with many steps and tool outputs, until about `bytes` of them (`big_conversation` of the Rust tests). */
const long = (id, bytes) => {
  const c = { ...fixture('conversation-export.json'), id, title: 'Long', messages: [] };
  delete c.pieceValues;
  delete c.browser;
  let size = 0;
  for (let record = 0; size < bytes; ) {
    const n = c.messages.length;
    c.messages.push({ id: `u${n}`, role: 'user', text: text(300), at: 1_700_000_000_000 + n * 1000 });
    const tools = Array.from({ length: 52 }, (_, i) => {
      record++;
      const writes = record % 50 === 0;
      const input = writes ? { content: text(20_000), file_path: `src/part${record}.rs` } : { command: `cargo test --filter case${record}`, description: text(200), ...(i < 2 ? { numbers: '@numbers' } : {}) };
      const output = text(((record * 997) % 4000) + 1);
      size += JSON.stringify(input).length + output.length + 200;
      return {
        id: `call-${record}`, name: writes ? 'Write' : 'Bash', input, ok: true, output,
        ...(i % 10 < 7 ? { parent: `agent-${n}` } : {}), started: 1_700_000_000_000 + record, ended: 1_700_000_000_100 + record,
      };
    });
    c.messages.push({ id: `a${n}`, role: 'assistant', text: `${text(800)} "çã🌎\\`, at: 1_700_000_000_500 + n * 1000, tools, status: 'done', costUsd: 1, inputTokens: 5 });
    size += 1100;
  }
  return c;
};

const interchange = async (world) => {
  const data = path.join(world, 'data');
  mkdirSync(path.join(data, 'conversations'), { recursive: true });
  const seeds = [{ ...fixture('conversation-export.json'), id: 'short' }, { ...fixture('conversation-changes.json').conversation, id: 'project', startedBy: 'short' }, long('long', 11 << 20)];
  const ids = seeds.map((c) => c.id);
  seeds[1].messages[1].tools[0].input.numbers = '@numbers';
  for (const c of seeds) writeFileSync(path.join(data, 'conversations', `${c.id}.json`), fileText(c));

  // Rust opens each and writes it its own way.
  await withRust(world, async (call) => {
    for (const id of ids) {
      await call('open', { id });
      await call('rename', { id, title: `Rust ${id}` });
    }
  });
  assert.ok(existsSync(path.join(data, 'conversations/long.parts')), 'Rust wrote the long one in parts');
  const spelled = /"numbers":(\[[^\]]*\])/.exec(bytesOf(data, 'project'))[1];
  assert.notEqual(spelled, JSON.stringify(JSON.parse(SPELLED)), 'Rust keeps what JavaScript would write another way');
  const byRust = Object.fromEntries(ids.map((id) => [id, raw(data, id)]));

  // The store reads the same and, with nothing changed, writes the same bytes.
  let store = openArchive(data);
  for (const id of ids) {
    const before = bytesOf(data, id);
    const c = await store.get(id);
    assert.ok(c, `the store opens ${id}`);
    await store.saveChecked(c);
    assert.equal(bytesOf(data, id), before, `${id} is written byte for byte as Rust wrote it`);
    assert.deepEqual(raw(data, id), byRust[id]);
  }

  // The store edits; every other word stays.
  store = openArchive(data);
  const parts = readdirSync(path.join(data, 'conversations/long.parts'));
  const expected = {};
  for (const id of ids) {
    const c = await store.get(id);
    editable(c, 0).text = 'edited by the store "çã🌎\\';
    c.messages.push({ id: 'new', role: 'user', text: 'added by the store', at: 1_900_000_000_000 });
    await store.saveChecked(c);
    expected[id] = { ...byRust[id], messages: [{ ...byRust[id].messages[0], text: 'edited by the store "çã🌎\\' }, ...byRust[id].messages.slice(1), { id: 'new', role: 'user', text: 'added by the store', at: 1_900_000_000_000 }] };
    assert.deepEqual(raw(data, id), expected[id]);
  }
  const files = readdirSync(path.join(data, 'conversations/long.parts')).map((f) => readFileSync(path.join(data, 'conversations/long.parts', f), 'utf8'));
  for (const text of [bytesOf(data, 'project'), files.join('')]) {
    const found = [...text.matchAll(/"numbers":(\[[^\]]*\])/g)].map((m) => m[1]);
    assert.ok(found.length && found.every((n) => n === spelled), 'every number is spelled as Rust spelled it');
  }
  const kept = readdirSync(path.join(data, 'conversations/long.parts')).filter((p) => parts.includes(p)).length;
  assert.equal(kept, parts.length - 1, 'only the part that changed was written again');

  // Rust lists, opens and saves what the store wrote.
  await withRust(world, async (call) => {
    await call('conversations');
    for (const id of ids) {
      const opened = await call('open', { id });
      const window = opened.conversation ?? opened;
      assert.deepEqual(window.messages.map((m) => m.id), expected[id].messages.slice(-40).map((m) => m.id), `Rust opens ${id} at its end`);
      await call('rename', { id, title: `Again ${id}` });
    }
  });
  for (const id of ids) {
    const again = raw(data, id);
    assert.deepEqual({ ...again, title: '', updatedAt: 0 }, { ...expected[id], title: '', updatedAt: 0 }, `Rust kept all of ${id}`);
    assert.equal((await openArchive(data).get(id)).title, `Again ${id}`);
  }
  // The rows Rust kept of these files, against the ones the store makes of them.
  const rowsOnDisk = () => new Map(JSON.parse(readFileSync(path.join(data, 'conversation-list.json'), 'utf8')).rows.map(({ file, ...row }) => [file, row]));
  const theirs = rowsOnDisk();
  store = openArchive(data);
  await store.list();
  await store.keepList(true);
  const ours = rowsOnDisk();
  assert.equal(ours.size, ids.length);
  for (const [file, row] of ours) assert.deepEqual(row, theirs.get(file), `the row of ${file}`);
  console.log(`interchange: ${ids.length} conversations went Rust, TypeScript, Rust, TypeScript with nothing lost; an unchanged save is byte for byte the same`);
};

// ---- The small files ----

const PARTS = { sanitizeLedger };
const smallFiles = async (world) => {
  const data = path.join(world, 'data');
  const folders = ['one', 'two'].map((name) => path.join(world, name));
  for (const folder of [data, ...folders]) mkdirSync(folder, { recursive: true });
  const file = (name) => readFileSync(path.join(data, name), 'utf8');
  const [group, moving, staying] = await withRust(world, async (call) => {
    const made = await call('create_chat_group', { name: 'Work "çã"' });
    const chats = [await call('new_group_chat', { groupId: made.id }), await call('new_group_chat', { groupId: made.id })];
    await call('save_settings', { patch: { language: 'de', userName: 'Somebody' } });
    await call('open_folders', { paths: folders });
    await call('save_environment', { name: 'Both', folders });
    return [made, ...chats];
  });
  const names = { settings: 'settings.json', groups: 'chat-groups.json', projects: 'projects.json', recents: 'recents.json', ledger: 'budget.json' };
  let store = await openStore(data, { parts: PARTS });
  const copy = (value) => (Array.isArray(value) ? [...value] : { ...value });
  const checked = [];
  for (const [kept, name] of Object.entries(names)) {
    if (!existsSync(path.join(data, name))) continue;
    const before = file(name);
    await store[kept].change(copy);
    assert.equal(file(name), before, `${name} is written byte for byte as Rust wrote it`);
    checked.push(name);
  }
  assert.ok(['settings.json', 'chat-groups.json', 'projects.json', 'recents.json'].every((n) => checked.includes(n)), `Rust wrote ${checked}`);

  const { conversation } = await store.conversations.read(moving.id);
  const [project] = store.projects.now();
  assert.ok(await store.moveChatToProject({ ...conversation, area: 'project', projectId: project.id }, store.archive.nextGeneration(moving.id)));
  await store.settings.change((s) => ({ ...s, userName: 'Somebody else' }));
  await store.close();
  await withRust(world, async (call) => {
    const state = await call('state');
    assert.deepEqual(state.groups.map((g) => [g.id, g.conversationIds]), [[group.id, [staying.id]]]);
    assert.deepEqual([state.settings.language, state.settings.userName], ['de', 'Somebody else']);
    assert.equal(state.projects.length, folders.length);
    assert.equal((await call('recents')).environments[0].name, 'Both');
    await call('move_chat_to_group', { conversationId: staying.id, groupId: null });
  });
  store = await openStore(data, { parts: PARTS });
  assert.deepEqual(store.groups.now()[0].conversationIds, []);
  assert.equal((await store.conversations.read(moving.id)).conversation.area, 'project');
  await store.close();
  console.log(`small files: ${checked.join(', ')} are written byte for byte alike; a chat moved to a project by the store is there for Rust`);
};

// ---- The export ----

/** What replies are made of, with the places where a second writer of Markdown could go another way. */
const written = (home) => [
  'Hi &amp; \\& a  \nb \n c `x  y` https://a.b/c_d <https://q.w/e> [r][1] ~~s~~ <b>k</b>\n\n[1]: https://r.s "ti"',
  '- [x] a\n- b\n  1. z\n  2. y\n- c\n\n  more\n\n1. one\n2. two\n\n   three\n\n* other\n+ third',
  '> quote *one*\n> two\n\n> > deep\n\n---\n\n- a\n  > in a list\n- b\n\n  ```js\n  let x = 1;\n\n  y();\n  ```\n- c',
  '| a\\|b | `c\\|d` | n |\n|:-:|--|--:|\n| 1 | **2** | _x_ |\n| | e | f\n\nAfter.',
  '    indented\n      more\n\n~~~js a&amp;b\nnever ended',
  '# One\n\nTwo\nlines\n===\n\n## #3 `c` a_b _c_\n\n***both*** **a *b* c** *a **b** c* *a **b*** a**b**c snake_case_name __init__ 2 * 3 * 4 <- x -> y',
  '- not\n\n+ x\n\n1986\\. A year\n\n\\- dash\n\n\\# no\n\n=\n\n5) five\n\na | b ^c 2^3 ~x~ $5 {y} "q" [z] (w) !',
  `See ${home}\\notes.txt, \`${home.replaceAll('\\', '/').toLowerCase()}/x\` and [file](<${home}/my file.md>) or [web](https://x.y/${home.replaceAll('\\', '/')}/z).`,
  '![alt](data:image/jpeg;base64,AAAA) ![b](https://x.y/p_(1).png "t") [bad](javascript:alert(1)) [mail](mailto:a@b.c) [rel](docs/a(b.md) [title](https://a.b "it\'s \\"q\\"")',
  '<details><summary>More</summary>\n\ninside\n\n</details>\n\ntext <img src="data:image/png;base64,AAAA"> <a href="x.html" title=\'a&amp;b\'>l</a> <!-- note --> <br/>',
  '- a\n- \n- c\n\n10. ten\n11. eleven\n    - deep\n      - deeper\n\n        para\n\n- - x\n  - y\n- # h\n- ***',
  'emoji 🧩 _a_🧩 *“q”* **note:**text “*a*”b\n\n**bold**\ntext\\\nhard',
  '```faber-piece\n{"type":"calculation","title":"Cost","label":"Hours","min":0,"max":10,"step":1,"value":5,"expression":"x*2+100"}\n```\n\n```faber-piece\n{"type":"checklist","title":"L","items":["a","b"]}\n```',
];
/** The same words, marks and links, whatever the spacing. */
const meaning = (text) => new Marked({ gfm: true, tokenizer: { url: () => undefined } }).parse(text).replace(/\s+/g, ' ');
const documents = (folder) => readdirSync(folder, { withFileTypes: true, recursive: true })
  .filter((f) => f.isFile() && f.name.endsWith('.md')).map((f) => readFileSync(path.join(f.parentPath, f.name), 'utf8')).filter((t) => t.length < 60_000);

const exported = async (world) => {
  const data = path.join(world, 'data');
  const home = path.join(world, 'home');
  mkdirSync(path.join(data, 'conversations'), { recursive: true });
  const texts = [...written(home), ...documents(path.join(ROOT, 'docs'))];
  const c = { ...fixture('conversation-export.json'), id: 'exported', title: 'Trip <notes> & more' };
  delete c.workingFolder;
  c.messages = [...c.messages, ...texts.map((text, i) => ({ id: `t${i}`, role: 'assistant', text, at: 1_700_000_000_000 + i * 8.64e7, status: 'done', vendor: 'claude', model: 'claude-sonnet-5-5' }))];
  writeFileSync(path.join(data, 'conversations/exported.json'), JSON.stringify(c));
  const theirs = await withRust(world, async (call) => {
    await call('save_settings', { patch: { language: 'en' } });
    return (await call('conversation_markdown', { id: 'exported' })).markdown;
  });
  const words = { you: 'You', auto: 'Auto', attachments: 'Attachments', files: 'Files changed', view: 'View: {name}' };
  const saved = await openArchive(data).get('exported');
  const { answer: ours, line } = await timed(() => markdown(saved, words, new Paths('', home, process.platform === 'win32')));
  // The default of a calculation is `5.0` in one and `5` in the other: one number in JSON.
  const sections = (text) => text.split(/\n(?=## [^\n]* · \d{4}-\d\d-\d\dT)/);
  const [a, b] = [sections(theirs.replace(/^( {2}"value": -?\d+)\.0$/gm, '$1')), sections(ours)];
  assert.equal(b.length, a.length);
  const spaced = [];
  const different = [];
  a.forEach((text, i) => {
    if (text === b[i]) return;
    (meaning(text) === meaning(b[i]) ? spaced : different).push(i);
  });
  if (process.argv.includes('--show')) {
    for (const i of [...different, ...spaced]) {
      const [x, y] = [a[i].split('\n'), b[i].split('\n')];
      const at = x.findIndex((l, n) => l !== y[n]);
      console.log(`--- ${i} ${different.includes(i) ? 'DIFFERENT' : 'spaced'} line ${at}\n  rust ${JSON.stringify(x.slice(at, at + 3).join('\n').slice(0, 300))}\n  ours ${JSON.stringify(y.slice(at, at + 3).join('\n').slice(0, 300))}`);
    }
  }
  console.log(`export: of ${a.length} parts ${a.length - spaced.length - different.length} are byte for byte alike, ${spaced.length} say the same with other signs, ${different.length} differ; ${line}`);
  assert.deepEqual(different, [], 'an export that says something else (see --show)');
};

// ---- A very long conversation ----

/** The longest the loop was held while `work` ran, and how long it took. */
const timed = async (work) => {
  let held = 0;
  let last = performance.now();
  const beat = setInterval(() => {
    held = Math.max(held, performance.now() - last);
    last = performance.now();
  }, 1);
  const from = performance.now();
  const answer = await work();
  const took = performance.now() - from;
  await new Promise((done) => setTimeout(done, 5));
  clearInterval(beat);
  return { answer, line: `${took.toFixed(0)} ms, loop held at most ${held.toFixed(0)} ms` };
};
const memory = () => {
  globalThis.gc?.();
  return Math.round(process.memoryUsage().rss / 2 ** 20);
};
const CHILD = {
  async write(data, megabytes) {
    const c = long('big', megabytes << 20);
    const { line } = await timed(() => openArchive(data).saveChecked(c));
    console.log(`  first save of ${megabytes} MB, ${c.messages.length} messages: ${line}`);
  },
  async read(data) {
    const empty = memory();
    const store = openArchive(data);
    const list = await timed(() => store.list());
    console.log(`  first list, which reads all of it: ${list.line}`);
    const again = await timed(() => store.list());
    console.log(`  second list: ${again.line}`);
    const { answer: c, line } = await timed(() => store.get('big'));
    console.log(`  open: ${line}`);
    console.log(`  memory: ${empty} MB before, ${memory()} MB with it open, ${Math.round(process.resourceUsage().maxRSS / 1024)} MB at most`);
    for (const what of ['a new message', 'the same again']) {
      c.messages.push({ id: what, role: 'user', text: what, at: 1 });
      const { line: saved } = await timed(() => store.saveChecked(c));
      console.log(`  save after ${what}: ${saved}`);
    }
    editable(c, 0).text = 'edited';
    console.log(`  save after an edit of the first message: ${(await timed(() => store.saveChecked(c))).line}`);
    await store.keepList(true);
    const reopened = openArchive(data);
    console.log(`  first list of the next start: ${(await timed(() => reopened.list())).line}`);
  },
};
const big = async (world, megabytes) => {
  const data = path.join(world, 'data');
  mkdirSync(data, { recursive: true });
  console.log(`a conversation of ${megabytes} MB, in processes of their own:`);
  // Each in a fresh process, so one's memory is not counted in the other's.
  for (const part of ['write', 'read']) {
    const { status } = spawnSync(process.execPath, ['--expose-gc', fileURLToPath(import.meta.url), '--child', part, data, String(megabytes)], { stdio: 'inherit' });
    assert.equal(status, 0, `${part} failed`);
  }
  const before = raw(data, 'big');
  await withRust(world, async (call) => {
    const from = performance.now();
    await call('open', { id: 'big' });
    console.log(`  Rust opens what the store wrote: ${(performance.now() - from).toFixed(0)} ms`);
    await call('rename', { id: 'big', title: 'Big' });
  });
  assert.deepEqual(raw(data, 'big').messages, before.messages, 'Rust kept every message');
};

if (process.argv[2] === '--child') {
  await CHILD[process.argv[3]](process.argv[4], Number(process.argv[5]));
} else if (!existsSync(REFERENCE)) {
  console.log(`compare-store: skipped, there is no reference program at ${REFERENCE} (set FABER_REFERENCE)`);
} else {
  mkdirSync(BASE, { recursive: true });
  const world = mkdtempSync(path.join(BASE, 'compare-'));
  const only = option('--only');
  try {
    const wanted = (part) => only === undefined || only === part;
    if (wanted('interchange')) await interchange(path.join(world, 'interchange'));
    if (wanted('interchange')) await smallFiles(path.join(world, 'files'));
    if (wanted('export')) await exported(path.join(world, 'export'));
    if (wanted('big')) await big(path.join(world, 'big'), Number(option('--big') ?? 100));
  } finally {
    rmSync(world, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
