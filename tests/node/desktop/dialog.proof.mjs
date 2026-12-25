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
  const script = `
    Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
    $is = { param($p, $v) New-Object System.Windows.Automation.PropertyCondition($p, $v) }
    $E = [System.Windows.Automation.AutomationElement]
    $dialog = New-Object System.Windows.Automation.AndCondition((& $is $E::ClassNameProperty '#32770'), (& $is $E::ProcessIdProperty ${child.pid}))
    $all = [System.Windows.Automation.TreeScope]::Descendants
    $found = $null
    for ($i = 0; $i -lt 100 -and -not $found; $i++) { $found = $E::RootElement.FindFirst($all, $dialog); Start-Sleep -Milliseconds 200 }
    if (-not $found) { throw 'no dialog came' }
    Start-Sleep -Milliseconds 800
    ${folder === null ? '' : `$edit = New-Object System.Windows.Automation.AndCondition((& $is $E::ControlTypeProperty ([System.Windows.Automation.ControlType]::Edit)), (& $is $E::AutomationIdProperty '1152'))
    if (-not $found.FindFirst($all, $edit)) { throw 'the dialog has no field for the folder' }
    $found.FindFirst($all, $edit).GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue('${folder}')`}
    $button = New-Object System.Windows.Automation.AndCondition((& $is $E::IsInvokePatternAvailableProperty $true), (& $is $E::AutomationIdProperty '${folder === null ? 2 : 1}'))
    if (-not $found.FindFirst($all, $button)) { $found.FindAll($all, [System.Windows.Automation.Condition]::TrueCondition) | ForEach-Object { $_.Current.ClassName + '|' + $_.Current.AutomationId + '|' + $_.Current.Name + '|' + $_.Current.ControlType.ProgrammaticName }; throw 'the dialog has no such button' }
    $found.FindFirst($all, $button).GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()`;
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
