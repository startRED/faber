// Drives the real dictation worker (src/engine/dictation/worker.py) the way the engine does, on real clips, and prints what it
// answers, how long each clip took and (on Windows) the memory of the whole process tree. By hand: it needs the installed speech
// kit's interpreter and a model folder; nothing in the test suites does.
//
//   node scripts/evals/dictation-worker-check.mjs [--hotwords=<text>] [--json] <python> <model-folder> <clips-folder> <clip.wav> [<clip.wav> ...]
//
// A clip named `pt…` is read as Portuguese and `en…` as English; any other is detected. Clips are 16 kHz mono 16-bit WAV files
// in the clips folder. The check fails (exit 1) when the worker does not answer, answers with an error, or does not exit on quit.

import { execFileSync, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

// Options before the positional arguments: `--hotwords=<text>` sends that hint list with every clip (none by default), `--json`
// prints one JSON line per clip and one for the load and the memory, for a script to score.
const flags = process.argv.slice(2).filter((a) => a.startsWith('--'));
const flag = (name) => flags.find((f) => f === `--${name}` || f.startsWith(`--${name}=`))?.split('=').slice(1).join('=');
const json = flags.includes('--json');
const hotwords = flag('hotwords') ?? '';
const [python, model, clips, ...wavs] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (!python || !model || !clips || wavs.length === 0) {
  console.error('usage: node scripts/evals/dictation-worker-check.mjs <python> <model-folder> <clips-folder> <clip.wav> [...]');
  process.exit(2);
}
const worker = fileURLToPath(new URL('../../src/engine/dictation/worker.py', import.meta.url));

/** Working set and peak working set, in MB, of a process and everything it started. */
function memory(pid) {
  if (process.platform !== 'win32') return 'n/a';
  const script = `$ids=@(${pid}); $all=Get-CimInstance Win32_Process; $more=$true; while($more){$more=$false; foreach($q in $all){ if(($ids -contains $q.ParentProcessId) -and -not ($ids -contains $q.ProcessId)){$ids+=$q.ProcessId; $more=$true}}}; $ws=0;$pk=0; foreach($i in $ids){$x=Get-Process -Id $i -ErrorAction SilentlyContinue; if($x){$ws+=$x.WorkingSet64;$pk+=$x.PeakWorkingSet64}}; "$ws $pk"`;
  const [ws, peak] = execFileSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).trim().split(/\s+/).map((n) => Math.round(Number(n) / 1048576));
  return `${ws} MB (peak ${peak} MB)`;
}

const started = performance.now();
const child = spawn(python, ['-I', '-B', '-X', 'utf8', worker, '--clips', clips, '--model', model, '--threads', '4'], { stdio: ['pipe', 'pipe', 'pipe'] });
let errors = '';
child.stderr.on('data', (chunk) => { errors = (errors + chunk).slice(-500); });
const lines = createInterface({ input: child.stdout });
const waiting = [];
const arrived = [];
lines.on('line', (line) => (waiting.length ? waiting.shift()(line) : arrived.push(line)));
const next = () => new Promise((done) => (arrived.length ? done(arrived.shift()) : waiting.push(done)));
const exited = new Promise((done) => child.on('exit', (code) => done(code)));
const fail = (why) => {
  console.error(`FAILED: ${why}${errors ? `
${errors}` : ""}`);
  child.kill();
  process.exit(1);
};

const ready = JSON.parse(await next());
if (ready.event !== 'ready') fail(`the worker said ${JSON.stringify(ready)}`);
const loadSeconds = (performance.now() - started) / 1000;
const loadedMemory = memory(child.pid);
if (json) console.log(JSON.stringify({ load: Number(loadSeconds.toFixed(2)), memory: loadedMemory }));
else console.log(`ready in ${loadSeconds.toFixed(2)} s, memory ${loadedMemory}`);

let id = 0;
for (const wav of [...wavs, ...wavs]) {
  const language = wav.startsWith('pt') ? 'pt' : wav.startsWith('en') ? 'en' : null;
  const at = performance.now();
  child.stdin.write(`${JSON.stringify({ id: ++id, op: 'transcribe', clip: wav, language, hotwords })}\n`);
  const answer = JSON.parse(await next());
  if (!answer.ok || answer.id !== id) fail(`${wav}: ${JSON.stringify(answer)}`);
  const seconds = (performance.now() - at) / 1000;
  if (json) console.log(JSON.stringify({ clip: wav, seconds: Number(seconds.toFixed(2)), language: answer.language, text: answer.text }));
  else console.log(`${wav}: ${seconds.toFixed(2)} s, ${answer.language}, speech ${answer.speech} s: ${answer.text}`);
}
// The worker refuses what is not a plain clip name.
child.stdin.write(`${JSON.stringify({ id: 99, op: 'transcribe', clip: '..\\\\secret.wav' })}\n`);
const refused = JSON.parse(await next());
if (refused.ok) fail('a clip name with a path was accepted');
const afterMemory = memory(child.pid);
if (json) console.log(JSON.stringify({ after: afterMemory }));
else console.log(`memory after ${wavs.length * 2} clips: ${afterMemory}`);
child.stdin.write('{"op":"quit"}\n');
const code = await exited;
if (!json) console.log(`exit ${code}`);
if (code !== 0) fail(`exit code ${code}: ${errors}`);
