// Asks the Rust engine (`reference.exe`) what it lets an AI do, through a stand-in for the CLI.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const REFERENCE = process.env.FABER_REFERENCE ?? 'F:/wt/ts-refbin/reference.exe';
const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fake.mjs');
const json = (at, value) => { mkdirSync(path.dirname(at), { recursive: true }); writeFileSync(at, JSON.stringify(value)); };

/** What the engine's process sees, and so what the checks in this process must see too. */
export function environment(world) {
  const home = path.join(world, 'home');
  const windows = process.env.SystemRoot ?? 'C:\\Windows';
  const local = (name) => path.join(home, 'AppData', name);
  return {
    SystemRoot: windows, SystemDrive: 'C:', windir: windows, ComSpec: path.join(windows, 'System32/cmd.exe'), PATHEXT: '.COM;.EXE;.BAT;.CMD',
    PATH: [path.join(world, 'bin'), path.dirname(process.execPath), path.join(windows, 'System32')].join(';'), COMPUTERNAME: 'FUZZPC',
    HOME: home, USERPROFILE: home, CODEX_HOME: path.join(world, 'moved', 'cx'), APPDATA: local('Roaming'), LOCALAPPDATA: local('Local'),
    TEMP: path.join(world, 'tmp'), TMP: path.join(world, 'tmp'), FABER_DATA_DIR: path.join(world, 'data'), FABER_HIDDEN: '1',
    FABER_SETUP_SOURCE: 'http://127.0.0.1:1', HTTP_PROXY: 'http://127.0.0.1:1', HTTPS_PROXY: 'http://127.0.0.1:1', ALL_PROXY: 'http://127.0.0.1:1',
    ProgramFiles: 'C:\\Program Files', NUMBER_OF_PROCESSORS: '4', PROCESSOR_ARCHITECTURE: 'AMD64',
    FABER_CLI_CLAUDE: JSON.stringify({ command: process.execPath, prefix: [FAKE, path.join(world, 'fake')] }),
    FABER_CLI_CODEX: JSON.stringify({ command: path.join(world, 'bin', 'codex.exe'), prefix: [] }), FABER_CLI_GEMINI: '',
  };
}

/** What the engine answers to each of `cases` in a conversation of `mode` that works in `cwd`: the CLI's own answers. */
export async function askRust(world, mode, cwd, cases, { tools = [], minutes = 20, aside = false } = {}) {
  const fake = path.join(world, 'fake');
  rmSync(fake, { recursive: true, force: true });
  mkdirSync(fake, { recursive: true });
  writeFileSync(path.join(fake, 'cases.jsonl'), cases.map((one) => JSON.stringify(one)).join('\n'));
  json(path.join(world, 'data/settings.json'), { permissions: mode, grantsEpoch: 'e1', permissionsRevision: 'r1', setup: 'done', language: 'en' });
  json(path.join(world, 'data/conversations/fuzz.json'), {
    id: 'fuzz', title: 'Fuzz', area: 'chat', createdAt: 1, updatedAt: 2, workingFolder: cwd,
    allowAlways: tools, allowAlwaysEpochs: Object.fromEntries(tools.map((tool) => [tool, 'e1'])),
    messages: [{ id: 'q', role: 'user', text: 'Hello', at: 1 }, { id: 'a', role: 'assistant', text: 'Hi', at: 2, status: 'done', vendor: 'claude' }],
  });
  const child = spawn(REFERENCE, [], { env: environment(world), cwd: world, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const heard = [];
  let errors = '';
  let ended = false;
  child.on('close', () => { ended = true; });
  child.stderr.on('data', (text) => { errors = (errors + text).slice(-4000); });
  createInterface({ input: child.stdout }).on('line', (line) => { if (heard.length < 200) heard.push(line.slice(0, 2000)); });
  const until = async (done, what, ms) => {
    for (const deadline = Date.now() + ms; !done();) {
      if (ended || Date.now() > deadline) throw new Error(`${what} never came: ${errors}\n${heard.slice(-12).join('\n')}`);
      await new Promise((wake) => setTimeout(wake, 100));
    }
  };
  try {
    await until(() => heard.some((line) => line.includes('"ready"')), 'its start', 60_000);
    const command = (id, name, args) => child.stdin.write(`${JSON.stringify({ id, command: name, args })}\n`);
    if (aside) {
      // A question on the side runs in the isolated mode, which answers by itself.
      command(1, 'open', { id: 'fuzz' });
      await until(() => heard.some((line) => line.includes('"id":1,')), 'the conversation', 60_000);
      command(2, 'ask_aside', { id: 'fuzz', question: 'go', model: null });
    } else command(1, 'send', { req: { area: 'chat', conversationId: 'fuzz', text: 'go', choice: { vendor: 'claude' } } });
    // On a PC short of memory the engine may give up before it starts the CLI: say so now, not after the whole wait.
    await until(() => existsSync(path.join(fake, 'started')), 'the first question', 60_000);
    await until(() => existsSync(path.join(fake, 'done')), 'the last answer', minutes * 60_000);
  } finally {
    child.stdin.end();
    const timer = setTimeout(() => child.kill(), 15_000);
    while (!ended) await new Promise((wake) => setTimeout(wake, 50));
    clearTimeout(timer);
  }
  const answers = [];
  for (const line of readFileSync(path.join(fake, 'answers.jsonl'), 'utf8').split('\n').filter(Boolean)) {
    const [at, answer] = JSON.parse(line);
    answers[at] = answer;
  }
  return answers;
}
