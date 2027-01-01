// A tool server for the drawing cases of `persona-eval.mjs`: it offers `show_view` and `view_guide` as the words under test
// describe them, checks each call as Faber does (`src/drivers/show_view.ts`) and draws nothing.
//
//   node scripts/evals/persona-eval/view-server.mjs <file with {tools, guide}>
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { check, GUIDE_NAME } from '../../../src/drivers/show_view.ts';

const { tools, guide } = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const answer = (name, input) => {
  if (name === GUIDE_NAME) return [true, guide];
  const asked = check(input, []);
  return typeof asked === 'string' ? [false, asked] : [true, `The person sees view ${asked.id}.`];
};
for await (const line of createInterface({ input: process.stdin })) {
  if (!line.trim()) continue;
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) continue;
  const say = (result) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
  if (method === 'initialize') say({ protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'faber', version: '0' } });
  else if (method === 'tools/list') say({ tools });
  else if (method === 'tools/call') {
    const [ok, text] = answer(params.name, params.arguments);
    say({ content: [{ type: 'text', text }], isError: !ok });
  } else say({});
}
