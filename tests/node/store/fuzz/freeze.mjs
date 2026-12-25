// Freezes a sample of what the Rust engine answered in the last run of each mode (`run.mjs`), for the test that needs no Rust.
//
//   node tests/node/store/fuzz/freeze.mjs [requests for each mode and answer]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const each = Number(process.argv[2] ?? 100);
const world = path.resolve(process.env.FABER_FUZZ_WORLD ?? 'F:/wt/ts-tmp/permissions/fz');
const escaped = (text) => JSON.stringify(text).slice(1, -1);
const lines = [];
for (const mode of ['full', 'ask', 'shell', 'files']) {
  const kept = path.join(world, `answers-${mode}.jsonl`);
  if (!existsSync(kept)) continue;
  const taken = {};
  for (const line of readFileSync(kept, 'utf8').split('\n')) {
    const [tool, input, said] = JSON.parse(line);
    const answer = said?.startsWith('{') ? 'allow' : said;
    if (!['data', 'refused', 'allow'].includes(answer) || (taken[answer] ?? 0) >= each) continue;
    // The world of the test has another name, and another length.
    const text = JSON.stringify(input).replaceAll(escaped(world), '<w>').replaceAll(world.replaceAll('\\', '/'), '</w>');
    if (text.length > 300 || /ts-tmp|permiss|fuzzpc|~\d|f[:$]/i.test(text)) continue;
    taken[answer] = (taken[answer] ?? 0) + 1;
    lines.push(`${JSON.stringify([mode, tool, answer]).slice(0, -1)},${text}]`);
  }
  console.log(mode, taken);
}
writeFileSync(new URL('../fixtures/rust-answers.jsonl', import.meta.url), `${lines.join('\n')}\n`);
