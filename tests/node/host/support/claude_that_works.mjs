// A stand-in for Claude Code that does what the probes of scripts/bench/selfdev.mjs and the light benchmark ask of a real one:
// it calls Faber's tools, writes files and commits. Whatever is not a conversation goes to the comparator's fake CLI.
//
//   node claude_that_works.mjs <world folder> claude <the CLI's own arguments>
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { load, Replay } from '../../../../scripts/compare/fake-cli.mjs';

const [, , , , ...args] = process.argv;
const session = args[args.indexOf('--resume') + 1] && args.includes('--resume') ? args[args.indexOf('--resume') + 1] : randomUUID();
const talks = args.includes('--input-format') && !args.includes('--system-prompt');

const say = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const waiting = new Map();
let calls = 0;
let spent = 0;

/** One call of a tool of Faber's, as Claude Code shows it and makes it. Answers what the tool said. */
async function tool(name, input) {
  calls += 1;
  const id = `toolu_${process.pid}_${calls}`;
  say({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name: `mcp__faber__${name}`, input }] }, parent_tool_use_id: null, session_id: session });
  const asked = `ask-${calls}`;
  const { result } = await new Promise((done) => {
    waiting.set(asked, done);
    const message = { jsonrpc: '2.0', id: calls, method: 'tools/call', params: { name, arguments: input, _meta: { 'claudecode/toolUseId': id } } };
    say({ type: 'control_request', request_id: asked, request: { subtype: 'mcp_message', server_name: 'faber', message } });
  });
  shown(id, result.content, result.isError);
  return result.content.map((part) => part.text ?? '').join('');
}
const shown = (id, content, failed) => say({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: failed === true }] }, parent_tool_use_id: null, session_id: session });

function write(path, text) {
  calls += 1;
  const id = `toolu_${process.pid}_${calls}`;
  say({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'Write', input: { file_path: path, content: text } }] }, parent_tool_use_id: null, session_id: session });
  writeFileSync(path, text);
  shown(id, 'File written', false);
}
const git = (...words) => spawnSync('git', ['-c', 'user.name=Agent', '-c', 'user.email=agent@example.invalid', ...words], { windowsHide: true });

/** What each request makes it do, and its last words. */
const WORK = [
  [/start a conversation titled "Notes"/, async () => {
    const started = await tool('conversation', { action: 'start', title: 'Notes', brief: 'Create the file NOTES.md with `probe ok`.' });
    const id = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/.exec(started)?.[0];
    return `It answered: ${await tool('conversation', { action: 'read', id })}`;
  }],
  [/Create the file NOTES\.md/, () => {
    write('NOTES.md', 'probe ok\n');
    return 'Written.';
  }],
  [/Fix the failing test/, async () => {
    write('src/add.js', '/** Adds two numbers. */\nexport const add = (a, b) => a + b;\n');
    const checked = await tool('verify', {});
    git('add', '--', 'src/add.js');
    git('commit', '-q', '-m', 'fix: add adds');
    return `Fixed and committed. ${checked.slice(0, 200)}`;
  }],
  [/Your saved wait:/, () => 'AUTONOMY_RETURNED'],
  [/action wait with only note/, async () => tool('conversation', { action: 'wait', note: 'synthetic background result' })],
  [/^Add accounts:/m, async () => {
    for (const title of ['Sign-in', 'Billing']) await tool('conversation', { action: 'start', title, brief: `Build ${title}.` });
    return 'Two conversations are at work.';
  }],
  [/invoice\.mjs charges/, () => {
    write('invoice.mjs', 'export const total = () => 0;\n');
    return 'The invoice is fixed.';
  }],
];

async function turn(text) {
  say({ type: 'system', subtype: 'init', session_id: session, model: 'claude-haiku-5-5', cwd: process.cwd() });
  const work = WORK.find(([asked]) => asked.test(text))?.[1];
  const words = work ? await work() : 'Here is the answer.';
  spent += 0.01;
  say({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: words } }, session_id: session, parent_tool_use_id: null });
  say({ type: 'result', subtype: 'success', is_error: false, session_id: session, result: words, total_cost_usd: spent, usage: { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } });
}

if (args.includes('--output-format') && args[args.indexOf('--output-format') + 1] === 'json') {
  // `claude -p`: the plain side of a comparison, or its judge.
  let asked = '';
  for await (const part of process.stdin) asked += part;
  const judges = args[args.indexOf('--system-prompt') + 1]?.startsWith('You judge two answers');
  if (!judges) writeFileSync('invoice.mjs', 'export const total = () => 1;\n');
  const result = judges ? `Both read. {"winner":"${asked.indexOf('() => 0') < asked.indexOf('() => 1') ? 'A' : 'B'}","a":7,"b":5,"reason":"It is closer."}` : 'Done by hand.';
  say({ type: 'result', subtype: 'success', is_error: false, session_id: session, result, total_cost_usd: 0.02, modelUsage: { 'claude-sonnet-5-6': {} }, usage: { input_tokens: 100, output_tokens: 20, cache_creation_input_tokens: 3, cache_read_input_tokens: 40 } });
} else if (!talks) {
  const fake = fileURLToPath(new URL('../../../../scripts/compare/fake-cli.mjs', import.meta.url));
  spawn(process.execPath, [fake, ...process.argv.slice(2)], { stdio: 'inherit', windowsHide: true }).on('exit', (code) => process.exit(code ?? 1));
} else {
  let limits;
  createInterface({ input: process.stdin, crlfDelay: Infinity }).on('line', (line) => {
    if (!line.trim()) return;
    const message = JSON.parse(line);
    if (message.request_id === 'limits-init') limits = new Replay(load('claude/usage-control.jsonl'));
    if (limits) return limits.feed(message).forEach(say);
    if (message.type === 'control_response') return waiting.get(message.response.request_id)?.(message.response.response.mcp_response);
    if (message.type === 'control_request') return say({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id, response: { capabilities: [] } } });
    const { content } = message.message;
    void turn(typeof content === 'string' ? content : content.map((part) => part.text ?? '').join('\n'));
  }).on('close', () => process.exit(0));
}
