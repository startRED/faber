// Proves the test edition (docs/dev/dev-edition.md) beside a real Faber 2.0: installed next to it, both open at once, the copy
// of its conversations by the button, a newer edition over an older one, the refusal to open its data, and the uninstall. After each step 2.0's data, program,
// registry and shortcuts are compared with what they were, byte by byte.
//
//   node scripts/release/prove-edition.mjs   only on a fresh GitHub-hosted Windows, after `node scripts/dev-edition.mjs package`
//                                    and an older edition in dist-older (.github/workflows/edition-proof.yml), with the public Faber_2.0.0_x64-setup.exe in %RUNNER_TEMP%\faber-proof
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { eventually, faber, powershell, standIn } from './package-run.mjs';

assert.ok(process.platform === 'win32' && process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted', 'Only on a fresh GitHub-hosted Windows');
const root = path.resolve(import.meta.dirname, '../..');
const { APPDATA, LOCALAPPDATA, RUNNER_TEMP, USERPROFILE } = process.env;
const NAME = 'FaberTest';
const TWO_SHA = '5e80e47bdea8e55f14f8cd7f5c8ddea22d6a195d8970f9f406f0639fa1dc8142';
const work = path.join(RUNNER_TEMP, 'faber-proof');
const words = JSON.parse(readFileSync(path.join(root, 'ui/locales/test-edition.json'), 'utf8')).en;

const report = [];
const said = (step, detail = null) => {
  report.push({ step, detail, minutes: Math.round(performance.now() / 6000) / 10 });
  writeFileSync(path.join(work, 'edition.json'), JSON.stringify(report, null, 2));
  console.log(`ok  ${step}${detail === null ? '' : `  ${JSON.stringify(detail)}`}`);
};
const run = (file, args, options = {}) => spawnSync(file, args, { windowsHide: true, encoding: 'utf8', timeout: 180_000, ...options });
const lives = (pid) => { try { return process.kill(pid, 0); } catch { return false; } };

const [data2, data3] = [path.join(APPDATA, 'Faber'), path.join(APPDATA, NAME, 'data')];
const [place2, place3] = [path.join(LOCALAPPDATA, 'Faber'), path.join(LOCALAPPDATA, NAME)];
const two = faber({ folder: place2, env: process.env, data: data2 });
const three = faber({ folder: place3, env: process.env, data: data3 });
const START = path.join(APPDATA, 'Microsoft/Windows/Start Menu/Programs');
const linksOf = (name) => [path.join(START, `${name}.lnk`), path.join(USERPROFILE, 'Desktop', `${name}.lnk`)];

/** Every file under `folders`, by what is in it, its size and its time. A link counts by where it is, not by what it leads to. */
function contents(...folders) {
  const all = {};
  const walk = (at) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const next = path.join(at, entry.name);
      if (entry.isDirectory()) walk(next);
      else if (entry.isFile()) all[next] = `${createHash('sha256').update(readFileSync(next)).digest('hex')} ${statSync(next).mtimeMs}`;
      else all[next] = 'a link';
    }
  };
  for (const folder of folders) if (existsSync(folder)) walk(folder);
  return all;
}
const everything = () => contents(data2, `${data2}-chat-work`, path.join(LOCALAPPDATA, 'io.github.startred.faber'));
const KEYS = ['Software\\github', 'Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Faber', 'Software\\Microsoft\\Windows\\CurrentVersion\\Run'];
const registry = () => KEYS.map((key) => run('reg.exe', ['query', `HKCU\\${key}`, '/s']).stdout);
/** What is installed of 2.0: its program, its registry and its shortcuts. */
const installed = () => ({ files: contents(place2), registry: registry(), links: linksOf('Faber').map((link) => existsSync(link) && createHash('sha256').update(readFileSync(link)).digest('hex')) });
const reg = (key) => run('reg.exe', ['query', `HKCU\\${key}`]).status === 0;

/** What the windows of a process say, buttons too. */
const AUTOMATION = (pid) => `Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes; $a = [Windows.Automation.AutomationElement];
  $mine = New-Object Windows.Automation.PropertyCondition($a::ProcessIdProperty, ${pid});
  $all = @($a::RootElement.FindAll('Children', $mine) | ForEach-Object { $_; $_.FindAll('Descendants', [Windows.Automation.Condition]::TrueCondition) });`;
const textOf = (pid) => powershell(`${AUTOMATION(pid)} $all | ForEach-Object { $_.Current.Name }`);
const says = (pid, text, ms = 60_000) => eventually(`It did not say "${text}"`, () => textOf(pid).includes(text), ms).catch((error) => { throw new Error(`${error.message}; it says: ${textOf(pid)}`); });
const USER32 = `Add-Type -Namespace Own -Name User -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint what, uint x, uint y, uint data, UIntPtr more); [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);';`;
/** Clicks a button with the mouse, as a person does: what Windows then lets come in front depends on it. */
const press = (pid, name) => powershell(`${AUTOMATION(pid)} ${USER32}
  $button = $all | Where-Object { $_.Current.Name -eq '${name}' -and -not $_.Current.BoundingRectangle.IsEmpty } | Select-Object -Last 1;
  if (-not $button) { throw ('No such button among: ' + (($all | ForEach-Object { $_.Current.ControlType.ProgrammaticName + ' [' + $_.Current.Name + ']' }) -join '; ')) }
  $r = $button.Current.BoundingRectangle; [void][Own.User]::SetCursorPos([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2)); Start-Sleep -Milliseconds 200;
  [Own.User]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); [Own.User]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)`);
/** Whether the window the person has in front is one of process `pid`. */
const inFront = (pid) => powershell(`${USER32} $by = [uint32]0; [void][Own.User]::GetWindowThreadProcessId([Own.User]::GetForegroundWindow(), [ref]$by); $by`) === String(pid);
const picture = (name) => powershell(`Add-Type -AssemblyName System.Windows.Forms, System.Drawing; $b = [Windows.Forms.SystemInformation]::VirtualScreen;
  $p = New-Object Drawing.Bitmap $b.Width, $b.Height; $g = [Drawing.Graphics]::FromImage($p); $g.CopyFromScreen($b.Location, [Drawing.Point]::Empty, $b.Size); $p.Save('${path.join(work, `${name}.png`)}')`);
// A run that fails says what the screen showed.
process.on('uncaughtException', (error) => {
  try { picture('failed'); } catch { /* the error itself is what matters */ }
  console.error(error);
  process.exit(1);
});
const main = (it) => it.processes().filter((row) => !row.line.includes('--type='));
const quitTwo = async () => {
  const [{ pid }] = main(two);
  const result = run(path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'scripts/release/quit-older.ps1'), '-Process', String(pid)]);
  assert.equal(result.status, 0, result.stderr);
  await eventually('2.0 did not quit', () => !lives(pid), 60_000);
  // Its browser writes a little longer.
  await eventually("2.0's browser did not end", () => powershell(`@(Get-Process msedgewebview2 -ErrorAction SilentlyContinue).Count`) === '0', 60_000);
};
/** Ends the edition by the processes under its own folder, never by name. */
const stopThree = async () => {
  for (const { pid } of main(three)) process.kill(pid);
  await eventually('The edition did not end', () => three.processes().length === 0, 60_000);
};
const changed = (before, after) => [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((name) => before[name] !== after[name]);
const same = (before, after, what) => assert.deepEqual(changed(before, after), [], what);

// ==== a 2.0 with a person's things in it, open
assert.ok(!existsSync(data2) && !existsSync(path.join(APPDATA, NAME)), 'a runner without Faber');
const setup2 = path.join(work, 'Faber_2.0.0_x64-setup.exe');
assert.equal(createHash('sha256').update(readFileSync(setup2)).digest('hex'), TWO_SHA);
standIn(path.join(APPDATA, 'npm'), path.join(work, 'world'));
assert.equal(run(setup2, ['/S']).status, 0);
const site = path.join(RUNNER_TEMP, 'my site');
mkdirSync(site);
writeFileSync(path.join(site, 'index.html'), '<h1>Hello</h1>');
mkdirSync(path.join(data2, 'conversations'), { recursive: true });
mkdirSync(path.join(data2, 'attachments', 'chat-one'), { recursive: true });
writeFileSync(path.join(data2, 'attachments', 'chat-one', 'photo.png'), Buffer.alloc(300_000, 7));
writeFileSync(path.join(data2, 'settings.json'), JSON.stringify({ language: 'pt-BR', setup: 'done', tutorialDone: true }));
writeFileSync(path.join(data2, 'projects.json'), JSON.stringify([{ id: 'site', name: 'My site', path: site }]));
const SEEDED = { 'chat-one': { area: 'chat' }, 'in-project': { area: 'project', projectId: 'site' } };
for (const [id, more] of Object.entries(SEEDED)) {
  writeFileSync(path.join(data2, 'conversations', `${id}.json`), JSON.stringify({
    id, ...more, title: `Kept ${id}`, createdAt: 1, updatedAt: 1, queued: [], messages: [{ id: `seed-${id}`, role: 'user', text: 'Keep me: ação, "aspas" 你好', at: 1 }],
  }));
}
two.open();
await two.ready(300_000);
const talk = await two.say('Said in 2.0');
const [{ pid: pid2 }] = main(two);
said('the public 2.0.0 is installed and open, and answered a message');

// ==== the edition is installed beside it
const before = installed();
const setupIn = (folder) => path.join(root, folder, readdirSync(path.join(root, folder)).find((name) => name.startsWith(`${NAME}_`) && name.endsWith('-setup.exe')));
const [older3, newer3] = [setupIn('dist-older'), setupIn('dist-installer')];
const versionOf = (setup) => path.basename(setup).split('_')[1];
assert.notEqual(versionOf(older3), versionOf(newer3));
// Even told to go where 2.0 is, it goes to its own folder.
assert.equal(run(older3, [`/S /D=${place2}`], { windowsVerbatimArguments: true }).status, 0);
assert.ok(existsSync(three.exe) && existsSync(path.join(place3, 'bin', 'fabertest.exe')) && linksOf(NAME).every((link) => existsSync(link)));
assert.ok(lives(pid2), '2.0 stays open');
const after = installed();
same(before.files, after.files, "2.0's program");
assert.deepEqual([after.registry, after.links], [before.registry, before.links]);
assert.ok(reg(`Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${NAME}`));
assert.equal(two.ask('status').version, '2.0.0');
said("installed beside the open 2.0: 2.0 stayed open, and its program, registry and shortcuts are as they were");

// ==== the button while 2.0 is open
let { pid } = three.open();
await says(pid, words.copy);
await says(pid, 'test edition of Faber');
picture('1-question');
press(pid, words.copy);
await says(pid, 'Your Faber is still open');
picture('2-still-open');
assert.ok(inFront(pid), 'the message is in front of 2.0');
assert.ok(!existsSync(path.join(data3, 'conversations')), 'nothing was copied');
assert.ok(lives(pid2));
said('while 2.0 is open the button copies nothing and says what to do');

// ==== the button after 2.0 was quit
await quitTwo();
const original = everything();
press(pid, words.copy);
await three.ready(300_000);
same(original, everything(), "2.0's data after the copy");
for (const id of [...Object.keys(SEEDED), talk]) assert.deepEqual(three.read(id), two.read(id), id);
assert.deepEqual(readFileSync(path.join(data3, 'attachments/chat-one/photo.png')), readFileSync(path.join(data2, 'attachments/chat-one/photo.png')));
assert.equal(three.ask('status').version, versionOf(older3));
await eventually('The window did not say it is the test edition', () => { const text = textOf(pid); return text.includes(NAME) && text.includes('Edição de teste'); }, 120_000)
  .catch((error) => { picture('3-no-tag'); throw new Error(`${error.message}; it says: ${textOf(pid).slice(0, 2000)}`); });
picture('3-edition');
assert.ok(inFront(pid), 'its window came in front');
said("after 2.0 was quit the button copied every conversation; not one byte or time of 2.0's data changed", { files: Object.keys(original).length });

// ==== both open
two.open();
await two.ready(300_000);
const [here, there] = [await three.say('Said in the test edition'), await two.say('Said in 2.0 again')];
await three.say('More of an old conversation', talk);
assert.ok(!existsSync(path.join(data2, 'conversations', `${here}.json`)) && !existsSync(path.join(data3, 'conversations', `${there}.json`)));
assert.equal(two.read(talk).length, 2, "2.0's own copy of it did not grow");
assert.equal(three.read(talk).length, 4);
const second = three.open();
assert.equal(await Promise.race([second.ended, pause(60_000, 'open')]), 0, 'a second start of the edition gives way to the first');
assert.ok(lives(pid) && main(three).length === 1 && main(two).length === 1);
two.ask('status');
said('both open at once: each answered, neither sees what the other was told, and a second start of the edition found the first');

// ==== a newer edition over it while both are open, then the same one again while the edition is closed
const mine = [...Object.keys(SEEDED), talk, here];
const kept = () => ({ talks: mine.map((id) => three.read(id)), names: readdirSync(path.join(data3, 'conversations')).filter((name) => name.endsWith('.json')).sort(),
  photo: createHash('sha256').update(readFileSync(path.join(data3, 'attachments/chat-one/photo.png'))).digest('hex'), language: JSON.parse(readFileSync(path.join(data3, 'settings.json'), 'utf8')).language });
const mineBefore = kept();
assert.equal(mineBefore.language, 'pt-BR');
const [{ pid: open2 }] = main(two);
const entry = () => /DisplayVersion\s+REG_SZ\s+(\S+)/.exec(run('reg.exe', ['query', `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${NAME}`, '/v', 'DisplayVersion']).stdout)?.[1];
const twoBefore = installed();
for (const [what, wasOpen] of [['newer', true], ['same', false]]) {
  if (!wasOpen) await stopThree();
  const [was] = main(three);
  assert.equal(was !== undefined, wasOpen);
  assert.equal(run(newer3, ['/S']).status, 0, what);
  assert.equal(entry(), versionOf(newer3));
  if (was) await eventually('The older edition is still open', () => !lives(was.pid), 60_000);
  assert.ok(lives(open2), '2.0 stays open');
  assert.deepEqual(kept(), mineBefore, `the edition's conversations after the ${what} one is installed`);
  // Its files were moved in one go: the first start after it asks nothing and opens them.
  if (main(three).length === 0) three.open();
  await three.ready(300_000);
  ({ pid } = main(three)[0]);
  assert.equal(three.ask('status').version, versionOf(newer3));
  await says(pid, 'Edição de teste', 120_000);
  assert.ok(!textOf(pid).includes(words.copy), 'the first question is not asked again');
  assert.deepEqual(kept(), mineBefore, `the edition's conversations once the ${what} one opened them`);
}
picture('4-newer');
await three.say('Said in the newer edition', talk);
assert.equal(three.read(talk).length, 6);
assert.equal(two.read(talk).length, 2);
const twoAfter = installed();
same(twoBefore.files, twoAfter.files, "2.0's program after the newer edition");
assert.deepEqual([twoAfter.registry, twoAfter.links], [twoBefore.registry, twoBefore.links]);
said('a newer edition over the open older one, and the same one again over a closed one: every conversation, attachment and setting stayed, nothing was asked again, an old conversation goes on, and 2.0 stayed open as it was', { from: versionOf(older3), to: versionOf(newer3) });

// ==== it refuses 2.0's data
await stopThree();
await quitTwo();
const untouched = everything();
// Somebody's data in another folder, which a 2.0 told so by the same variable would have.
const elsewhere = path.join(RUNNER_TEMP, 'elsewhere', 'data');
for (const name of ['conversations/one.json', 'attachments/one/photo.png', 'projects.json', 'settings.json', 'chat-groups.json']) {
  mkdirSync(path.dirname(path.join(elsewhere, name)), { recursive: true });
  writeFileSync(path.join(elsewhere, name), `mine: ${name}`);
}
const theirs = contents(path.dirname(elsewhere));
for (const folder of [data2, `${data2}-chat-work`, elsewhere]) {
  const told = { ...process.env, FABER_DATA_DIR: folder };
  faber({ folder: place3, env: told, data: data3 }).open();
  await three.ready(300_000);
  assert.deepEqual(kept().names.length >= mine.length && three.read(talk).length, 6, 'it opened its own data');
  const status = (...args) => run(path.join(place3, 'bin', 'fabertest.exe'), ['--json', '--no-start', ...args, 'status'], { env: told });
  assert.equal(status().status, 0, 'its command line finds it too');
  const flag = status('--data', folder);
  assert.notEqual(flag.status, 0);
  assert.match(flag.stderr, /only an empty folder or its own/);
  await stopThree();
}
same(untouched, everything(), "2.0's data after the variable named it");
same(theirs, contents(path.dirname(elsewhere)), "somebody's folder after the variable named it");
/** Opens the edition, which must say `text` and end, and nothing under `folders` may change. */
const refuses = async (text, name, ...folders) => {
  const before = contents(...folders);
  const wrong = three.open();
  await says(wrong.pid, text);
  picture(name);
  press(wrong.pid, 'OK');
  assert.equal(await Promise.race([wrong.ended, pause(60_000, 'open')]), 1);
  same(before, contents(...folders), text);
};
const home3 = path.dirname(data3);
const mark = path.join(data3, 'test-edition.json');
const whole = readFileSync(mark);
writeFileSync(mark, Buffer.alloc(whole.length));
await refuses('could not confirm that this folder is its own', '5-broken-mark', home3);
writeFileSync(mark, whole);
// Its own folder made a link to 2.0's.
renameSync(data3, `${data3}-aside`);
symlinkSync(data2, data3, 'junction');
await refuses('it would have used the data of the Faber you already have', '6-link', data2);
rmdirSync(data3);
renameSync(`${data3}-aside`, data3);
same(untouched, everything(), "2.0's data after the refusals");
said("FABER_DATA_DIR naming 2.0's data or somebody's folder changes nothing: it opened its own; with a broken mark, or its folder a link to 2.0's, it says what to do and stops, and not one file changed");

// ==== removed, with 2.0 open and a link in its data that leads to the person's files
two.open();
await two.ready(300_000);
const [{ pid: still }] = main(two);
symlinkSync(site, path.join(data3, 'link'), 'junction');
const stays = installed();
// An open 2.0 keeps its logs and its browser's files to itself; what the person has is in these.
const things = () => ({ ...contents(path.join(data2, 'conversations'), path.join(data2, 'attachments'), `${data2}-chat-work`), projects: readFileSync(path.join(data2, 'projects.json'), 'utf8') });
await pause(3000);
const talks = things();
// As a person does it: the program goes on from a copy of itself, so its window is the copy's.
const uninstaller = spawn(path.join(place3, 'uninstall.exe'), [], { stdio: 'ignore' });
const asks = Number(await eventually('The uninstaller did not open', () => powershell(`Get-CimInstance Win32_Process -Filter 'ParentProcessId=${uninstaller.pid}' | Where-Object { $_.Name -like '*.exe' -and $_.Name -ne 'conhost.exe' } | Select-Object -First 1 -ExpandProperty ProcessId`), 60_000));
await says(asks, `This removes ${NAME} with its own conversations`);
press(asks, 'Uninstall');
await says(asks, 'not brought over yet are deleted too');
picture('7-uninstall');
assert.ok(existsSync(three.exe) && existsSync(path.join(data3, 'conversations')), 'nothing goes before the answer');
press(asks, 'OK');
await eventually('The uninstall did not end', () => !existsSync(place3) && !reg(`Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${NAME}`), 120_000).catch((error) => {
  const left = (folder) => (existsSync(folder) ? readdirSync(folder, { recursive: true }).slice(0, 40) : 'gone');
  throw new Error(`${error.message}; it says: ${lives(asks) && textOf(asks)}; left: ${JSON.stringify({ data: left(home3), program: left(place3), open: three.processes() })}`);
});
await pause(1500);
if (lives(asks)) press(asks, 'Close');
assert.ok(!existsSync(path.join(APPDATA, NAME)), 'its data is gone');
assert.ok(linksOf(NAME).every((link) => !existsSync(link)) && !reg(`Software\\${NAME.toLowerCase()}`), 'its shortcuts and registry are gone');
assert.deepEqual(powershell(`Get-ChildItem '${APPDATA}', '${LOCALAPPDATA}' -Filter '*fabertest*' | ForEach-Object FullName`), '');
assert.equal(readFileSync(path.join(site, 'index.html'), 'utf8'), '<h1>Hello</h1>', 'what the link led to stays');
assert.ok(lives(still), '2.0 stays open');
const left = installed();
same(stays.files, left.files, "2.0's program after the edition is gone");
assert.deepEqual([left.registry, left.links], [stays.registry, stays.links]);
same(talks, things(), "2.0's conversations after the edition is gone");
assert.equal(two.ask('status').version, '2.0.0');
await two.say('Said after the edition is gone', there);
said("the uninstaller warned about project changes first; removed: its program, data, registry and shortcuts are gone; 2.0 stayed open with everything it had, and answers");
process.exit(0);
