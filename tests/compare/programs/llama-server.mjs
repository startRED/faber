// The server of a model on this PC, as far as Faber's test of one asks it. It loads only in 64K of context or less, as on a small
// card. A model served with `--seed 1` never uses its tools, and one with `--seed 2` answers nothing. Every start and every request
// goes to `model-asked.jsonl` of the world, to be compared.
import { appendFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const args = process.argv.slice(2);
const after = (flag) => args[args.lastIndexOf(flag) + 1];
const [port, context, seed] = [Number(after('--port')), Number(after('--ctx-size')), args.includes('--seed') ? after('--seed') : ''];
/** One order of names, whichever engine wrote them. */
const sorted = (value) => {
  if (Array.isArray(value)) return value.map(sorted);
  return value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, item]) => [name, sorted(item)])) : value;
};
const note = (what) => appendFileSync(path.resolve(import.meta.dirname, '../../model-asked.jsonl'), `${JSON.stringify(what)}\n`);
note({ start: args.map((arg, i) => (args[i - 1] === '--port' ? '<a free port>' : arg)), cwd: process.cwd() });

const WORDS = { type: 'text', text: 'I will look.' };
const replyTo = ({ messages }) => {
  if (seed === '1') return [{ type: 'text', text: 'About forty.' }];
  if (messages.length > 1) return [{ type: 'text', text: 'There are 4,817 boxes.' }];
  return [WORDS, { type: 'tool_use', id: 'call-1', name: 'read_file', input: { path: 'stock.txt' } }];
};
if (context > 65_536) {
  process.stderr.write('error: not enough memory for the context\n');
  process.exitCode = 1;
} else {
  http.createServer((request, answer) => {
    const say = (status, body) => { answer.writeHead(status, { 'content-type': 'application/json' }); answer.end(JSON.stringify(body)); };
    if (request.url === '/health') return say(200, { status: 'ok' });
    let text = '';
    request.setEncoding('utf8').on('data', (part) => { text += part; }).on('end', () => {
      const body = JSON.parse(text);
      note({ path: request.url, allowed: [request.headers.authorization, request.headers['x-api-key']].some((held) => held?.endsWith(process.env.LLAMA_API_KEY)), body: sorted(body) });
      if (seed === '2') return say(500, { error: 'out of words' });
      if (request.url === '/v1/messages') return say(200, { content: replyTo(body) });
      return say(200, { choices: [], timings: { prompt_per_second: 1000, predicted_per_second: 50 } });
    });
  }).listen(port, '127.0.0.1');
}
