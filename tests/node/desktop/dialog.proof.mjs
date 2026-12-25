// The folder dialog of Windows, opened by the commands that need one and answered as a person answers it: the drive for new
// files, and an extension of the person's. Faber stands on the screen on its own folders, so it only goes on a hosted machine
// that has no Faber: `node tests/node/desktop/dialog.proof.mjs`.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { freePort, page, root } from './window.proof.mjs';

const { SystemRoot, SystemDrive, APPDATA, LOCALAPPDATA, USERPROFILE, TEMP, TMP } = process.env;
const data = path.join(APPDATA ?? '', 'Faber');
if (process.env.GITHUB_ACTIONS !== 'true' || existsSync(data)) throw new Error('only on a hosted machine with no Faber');
const port = await freePort();
const child = spawn(path.join(root, 'node_modules/electron/dist/electron.exe'), [root], { stdio: 'inherit', env: {
  SystemRoot, windir: SystemRoot, SystemDrive, ComSpec: `${SystemRoot}\\System32\\cmd.exe`, APPDATA, LOCALAPPDATA, USERPROFILE, TEMP, TMP, PATH: `${SystemRoot}\\System32;${SystemRoot}`,
  FABER_CDP_PORT: String(port), FABER_TEST_DIST: path.join(root, 'tests/node/desktop/fixture-screen'),
} });

/** Writes the folder in the dialog of this Faber and presses its button, or its Cancel. */
const answer = (folder) => {
  // WM_SETTEXT and BM_CLICK: its field and its buttons are plain Windows controls, which PowerShell's automation cannot press.
  const script = `
    $ErrorActionPreference = 'Stop'
    Add-Type -Namespace Faber -Name Win -MemberDefinition '
      [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string kind, string title);
      [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
      [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr window);
      [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr dialog, int id);
      [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr window, uint message, IntPtr wide, string text);
      [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, uint message, IntPtr wide, IntPtr text);'
    $none = [IntPtr]::Zero
    $dialog = $none
    for ($i = 0; $i -lt 100 -and $dialog -eq $none; $i++) {
      Start-Sleep -Milliseconds 200
      for ($one = [Faber.Win]::FindWindowEx($none, $none, '#32770', [NullString]::Value); $one -ne $none; $one = [Faber.Win]::FindWindowEx($none, $one, '#32770', [NullString]::Value)) {
        [uint32]$process = 0
        [void][Faber.Win]::GetWindowThreadProcessId($one, [ref]$process)
        if ($process -eq ${child.pid} -and [Faber.Win]::IsWindowVisible($one)) { $dialog = $one; break }
      }
    }
    if ($dialog -eq $none) { throw 'no dialog came' }
    Start-Sleep -Milliseconds 800
    ${folder === null ? '' : `$field = [Faber.Win]::GetDlgItem($dialog, 1152)
    if ($field -eq $none) { throw 'the dialog has no field for the folder' }
    [void][Faber.Win]::SendMessage($field, 0x000C, $none, '${folder}')`}
    $button = [Faber.Win]::GetDlgItem($dialog, ${folder === null ? 2 : 1})
    if ($button -eq $none) { throw 'the dialog has no such button' }
    [void][Faber.Win]::PostMessage($button, 0x00F5, $none, $none)`;
  execFileSync(`${SystemRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`, ['-NoProfile', '-NonInteractive', '-Command', script], { stdio: 'inherit', timeout: 60_000 });
};

try {
  const screen = await page({ port, running: () => child.exitCode === null, output: () => '' }, 'faber://app/index.html');
  for (const over = performance.now() + 60_000; ; await wait(100)) {
    if (await screen.run('typeof ask === "function" && !!document.querySelector("button")').catch(() => false)) break;
    if (performance.now() < over) continue;
    const seen = await screen.run('JSON.stringify([location.href, document.readyState, typeof faberShell, typeof ask, document.documentElement.outerHTML.slice(0, 1500)])').catch(String);
    const log = path.join(data, 'startup.log');
    assert.fail(`the engine never answered: ${seen}; ${existsSync(log) ? readFileSync(log, 'utf8').slice(-2_000) : 'no startup.log'}`);
  }
  let turn = 0;
  /** Sends the command, answers its dialog and gives what the command said. */
  const chosen = async (command, args, folder) => {
    const at = `answers${turn += 1}`;
    void screen.run(`void ask(${JSON.stringify(command)}, ${JSON.stringify(args)}).then((said) => { globalThis.${at} = said; })`);
    answer(folder);
    for (const over = performance.now() + 30_000; ; await wait(100)) {
      const said = await screen.run(`JSON.stringify(globalThis.${at} ?? null)`);
      if (said !== 'null') return JSON.parse(said);
      assert.ok(performance.now() < over, `${command} never answered`);
    }
  };

  // Outside the profile and every repository, as a folder on another drive is.
  const drive = mkdtempSync(`${SystemDrive}\\faber-chosen-`);
  assert.equal((await chosen('storage_choose', { reset: false }, null)).ok, null, 'the person closed the dialog');
  const { ok: choice, ...refused } = await chosen('storage_choose', { reset: false }, drive);
  assert.deepEqual([choice?.folder, choice?.custom], [path.join(drive, 'Faber-storage'), true], JSON.stringify(refused));
  assert.equal(readFileSync(path.join(drive, 'Faber-storage/.faber-owner'), 'utf8'), data);
  console.log('storage_choose: ok');

  const folder = path.join(drive, 'extension');
  mkdirSync(folder);
  cpSync(path.join(root, 'tests/node/desktop/fixture-extension'), folder, { recursive: true });
  const saved = await screen.run('ask("save_settings", { patch: { extensionDevMode: true } })');
  assert.ok('ok' in saved, JSON.stringify(saved));
  const { ok: rows, ...other } = await chosen('site_extension_add', {}, folder);
  assert.deepEqual(rows?.map(({ folder: at, name, enabled }) => [at, name, enabled]), [[folder, 'Fixture', true]], JSON.stringify(other));
  console.log('site_extension_add: ok');
} finally {
  child.kill();
}
process.exit(0);
