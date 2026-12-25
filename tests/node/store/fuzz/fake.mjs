// A stand-in for the AI's CLI: in one turn it asks the engine about every request of `cases.jsonl` beside `answers.jsonl`,
// where it writes what the engine answered.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const [folder, ...args] = process.argv.slice(2);
const say = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
if (args.includes('--version')) {
  console.log('2.1.335 (Claude Code)');
  process.exit(0);
}
writeFileSync(path.join(folder, `args-${process.pid}.json`), JSON.stringify({ args, cwd: process.cwd() }));
const WINDOW = 16;
let cases = [];
let next = 0;
let open = 0;
let out = [];
let heard = Date.now();
const answers = path.join(folder, 'answers.jsonl');
const flush = () => {
  if (out.length) appendFileSync(answers, `${out.join('\n')}\n`);
  out = [];
};
function more() {
  while (open < WINDOW && next < cases.length) {
    const { tool, input } = cases[next];
    say({ type: 'control_request', request_id: `case-${next}`, request: { subtype: 'can_use_tool', tool_name: tool, input } });
    next++;
    open++;
  }
  if (open === 0) {
    flush();
    writeFileSync(path.join(folder, 'done'), String(cases.length));
    say({ type: 'assistant', message: { id: 'm', role: 'assistant', content: [{ type: 'text', text: 'Done.' }] } });
    say({ type: 'result', subtype: 'success', is_error: false, usage: {} });
  }
}
// A request the engine never answers must not hold the run: it is reported as unanswered.
setInterval(() => {
  if (cases.length && open > 0 && Date.now() - heard > 20_000) {
    next = cases.length;
    open = 0;
    more();
  }
}, 1000);
function listen(line) {
  const message = JSON.parse(line);
  if (message.type === 'control_request') {
    say({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id, response: {} } });
  } else if (message.type === 'user') {
    say({ type: 'system', subtype: 'init', session_id: 'fuzz', model: 'haiku', tools: [] });
    if (cases.length) return;
    writeFileSync(path.join(folder, 'started'), '');
    cases = readFileSync(path.join(folder, 'cases.jsonl'), 'utf8').split('\n').filter(Boolean).map((text) => JSON.parse(text));
    more();
  } else if (message.type === 'control_response') {
    const id = message.response?.request_id ?? '';
    if (!id.startsWith('case-')) return;
    out.push(JSON.stringify([Number(id.slice(5)), message.response.response]));
    if (out.length > 200) flush();
    open--;
    heard = Date.now();
    more();
  }
}
// Not `readline`: it also ends a line at U+2028, which JSON leaves as it is.
let rest = '';
process.stdin.setEncoding('utf8').on('data', (text) => {
  const lines = (rest + text).split('\n');
  rest = lines.pop();
  for (const line of lines) if (line) listen(line);
}).on('close', () => { flush(); process.exit(0); });
