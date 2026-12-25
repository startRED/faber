// A sample of what the Rust engine itself answered to generated requests, frozen by `fuzz/freeze.mjs`. The whole comparison is
// `fuzz/run.mjs`, which needs the Rust program.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { type Answer, type Mode, judge, layOut } from './fuzz/world.ts';
import { stricter } from './fuzz/stricter.ts';
import { folder, stores, windows } from './permissions_support.ts';

test('generated requests are answered as the Rust engine answered them', windows, async (t) => {
  const world = folder(t);
  layOut(world);
  stores(t, { profiles: [path.join(world, 'data')] });
  const cwd = path.join(world, 'work');
  const home = path.join(world, 'home');
  const set: Record<string, string> = { CODEX_HOME: path.join(world, 'moved/cx'), HOME: home, USERPROFILE: home };
  const text = readFileSync(new URL('./fixtures/rust-answers.jsonl', import.meta.url), 'utf8').trimEnd();
  const seen = new Set<string>();
  const differ: string[] = [];
  for (const line of text.split('\n')) {
    const spelled = line.replaceAll('</w>', world.replaceAll('\\', '/')).replaceAll('<w>', world.replaceAll('\\', '\\\\'));
    const [mode, tool, answer, input] = JSON.parse(spelled) as [Mode, string, Answer, Record<string, unknown>];
    seen.add(`${mode} ${answer}`);
    const own = await judge(mode, tool, input, cwd, (name) => set[name] ?? null);
    if (own !== answer && stricter({ tool, input, rust: answer, ours: own }) === null) differ.push(`${mode} ${tool} ${JSON.stringify(input)}: ${own}, not ${answer}`);
  }
  assert.deepEqual(differ, []);
  assert.equal(seen.size, 12, 'every answer of every mode is in the sample');
});
