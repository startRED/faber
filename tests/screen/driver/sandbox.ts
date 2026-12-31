// The folders every launched app lives in, the environment it gets and the check that nothing outside was written
// (testkit/src/sandbox.rs).
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// The app gets an environment written here, never the person's: theirs holds keys, and a CLI or a tool could read them.
const SYSTEM = ['SystemRoot', 'windir', 'SystemDrive', 'ComSpec', 'PATHEXT', 'OS', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE',
  'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'CommonProgramFiles', 'ALLUSERSPROFILE', 'PUBLIC', 'COMPUTERNAME', 'USERNAME', 'USERDOMAIN',
  'DISPLAY', 'XAUTHORITY', 'LANG'];
const DEAD_ORIGIN = 'http://127.0.0.1:1';
const FAKE_CLI = path.join(import.meta.dirname, 'fake-cli.ts');

export type CliSlot = 'off' | 'fake' | 'absent';
export type Launch = {
  claude?: CliSlot;
  codex?: CliSlot;
  gemini?: CliSlot;
  recording?: string;
  claudeRecording?: string;
  codexRecording?: string;
  args?: string[];
  /** A folder added to the app's PATH, for the scenarios that need a real git. */
  gitBin?: string;
  /** Where setup downloads from; nothing answers there unless a scenario serves it. */
  setupSource?: string;
  /** No GPU, for the frame budget benchmark. */
  softwareRendering?: boolean;
  idleProbe?: boolean;
  /** The start that asks where Faber is, with its data where Windows keeps an application's (`Sandbox.placed`). */
  place?: { pick: string };
};

export class Sandbox {
  /** Every sandbox of this run, for the check that nothing of it is left on the PC. */
  static readonly roots: string[] = [];
  readonly root: string;
  readonly scenario: string;
  readonly dir: string;
  data: string;
  readonly state: string;
  readonly profile: string;
  readonly tmp: string;
  readonly webview: string;
  readonly pathDir: string;

  constructor() {
    const base = process.env.FABER_UI_TMP ?? process.env.RUNNER_TEMP ?? (existsSync('F:/wt') ? 'F:/wt/ts-tmp/ui-tests' : tmpdir());
    mkdirSync(base, { recursive: true });
    this.root = mkdtempSync(path.join(base, 'faber-test-'));
    Sandbox.roots.push(this.root);
    this.scenario = path.join(this.root, 's');
    this.dir = path.join(this.scenario, 'sandbox');
    [this.data, this.state, this.profile, this.tmp, this.webview, this.pathDir] =
      ['data', 'fake-state', 'profile', 'tmp', 'webview', 'path'].map((name) => path.join(this.dir, name)) as [string, string, string, string, string, string];
    for (const folder of [this.data, this.state, this.tmp, this.pathDir, path.join(this.profile, 'AppData/Local'), path.join(this.profile, 'AppData/Roaming'), path.join(this.scenario, 'outside-sandbox')]) {
      mkdirSync(folder, { recursive: true });
    }
    writeFileSync(path.join(this.scenario, 'outside-sandbox', 'untouched.txt'), 'No installation or login may write here.');
  }

  /** From here on the data folder is the usual one of a PC of its own. Before anything is seeded. */
  placed(): string {
    this.data = path.join(this.dir, 'pc', 'Roaming', 'Faber');
    for (const folder of [this.data, path.join(this.dir, 'pc', 'Local')]) mkdirSync(folder, { recursive: true });
    return path.join(this.dir, 'pc', 'Roaming');
  }

  env(launch: Launch, port?: number): Record<string, string> {
    const env: Record<string, string> = {};
    for (const name of SYSTEM) {
      const value = process.env[name];
      if (value !== undefined) env[name] = value;
    }
    Object.assign(env, {
      HOME: this.profile, USERPROFILE: this.profile, APPDATA: path.join(this.profile, 'AppData/Roaming'), LOCALAPPDATA: path.join(this.profile, 'AppData/Local'),
      TEMP: this.tmp, TMP: this.tmp, PATH: this.pathDir, CODEX_HOME: path.join(this.profile, 'fake-home'),
      WEBVIEW2_USER_DATA_FOLDER: this.webview, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--disable-component-update',
      FABER_HIDDEN: '1', FABER_DATA_DIR: this.data, FABER_FAKE_STATE_DIR: this.state, FABER_SETUP_SOURCE: launch.setupSource ?? DEAD_ORIGIN, ...(port === undefined ? {} : { FABER_CDP_PORT: String(port) }),
      HTTP_PROXY: DEAD_ORIGIN, HTTPS_PROXY: DEAD_ORIGIN, ALL_PROXY: DEAD_ORIGIN, NO_PROXY: '127.0.0.1,localhost',
    });
    if (launch.softwareRendering) env.FABER_SOFTWARE_RENDERING = '1';
    if (launch.idleProbe) env.FABER_ENGINE_ENTRY = path.join(import.meta.dirname, 'idle-engine.ts');
    if (launch.place) {
      delete env.FABER_DATA_DIR;
      Object.assign(env, { FABER_PLACE_DIR: path.join(this.dir, 'pc'), FABER_PICK_FOLDER: launch.place.pick });
    }
    if (launch.gitBin) env.PATH = [this.pathDir, launch.gitBin].join(path.delimiter);
    if (launch.recording) env.FABER_FAKE_RECORDING = launch.recording;
    for (const [name, slot, recording] of [['FABER_CLI_CLAUDE', launch.claude ?? 'off', launch.claudeRecording], ['FABER_CLI_CODEX', launch.codex ?? 'off', launch.codexRecording], ['FABER_CLI_GEMINI', launch.gemini ?? 'off', undefined]] as const) {
      if (slot === 'off') env[name] = '';
      if (slot === 'fake') env[name] = JSON.stringify({ command: process.execPath, prefix: [FAKE_CLI, ...(recording ? ['--faber-recording', recording] : [])] });
    }
    return env;
  }

  /** What a scenario wrote beside its sandbox, and every folder a CLI ran in or wrote to outside it. */
  audit(): string[] {
    const problems: string[] = [];
    const canary = path.join(this.scenario, 'outside-sandbox');
    if (readdirSync(canary).join() !== 'untouched.txt' || readFileSync(path.join(canary, 'untouched.txt'), 'utf8') !== 'No installation or login may write here.') {
      problems.push(`write outside sandbox detected: the canary folder ${canary} changed`);
    }
    const stray = [...readdirSync(this.scenario).filter((name) => name !== 'sandbox' && name !== 'outside-sandbox'), ...readdirSync(this.root).filter((name) => name !== 's')];
    if (stray.length) problems.push(`write outside sandbox detected: ${stray.join(', ')}`);
    const records = path.join(this.state, 'commands.jsonl');
    const inside = (file: string) => !path.relative(this.dir, file).startsWith('..') && !path.isAbsolute(path.relative(this.dir, file));
    for (const line of existsSync(records) ? readFileSync(records, 'utf8').split('\n').filter(Boolean) : []) {
      const record = JSON.parse(line) as { cwd?: string; targets?: string[] };
      if (record.cwd && !inside(record.cwd)) problems.push(`a CLI ran from outside the sandbox: ${record.cwd}`);
      for (const target of record.targets ?? []) if (!inside(target)) problems.push(`a CLI wrote outside the sandbox: ${target}`);
    }
    return problems;
  }

  dispose(): void {
    // Windows can hold the folder of a program for a moment after it ended, and Node does not try again for every such refusal.
    for (const until = Date.now() + 5000; ;) {
      try {
        return rmSync(this.root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
      } catch (error) {
        if (Date.now() >= until) throw error;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
      }
    }
  }
}
