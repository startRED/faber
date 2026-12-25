// The notes about files that are gone are looked at again only when an answer ends with a closing box, a blocked one too.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { memoryWorld } from './memory/world.ts';

test('an answer with no closing box leaves the notes alone, and a blocked close marks the path that is gone', { skip: process.platform !== 'win32' }, async (t) => {
  const w = await memoryWorld();
  const note = join(w.folder, '.faber/memory.md');
  mkdirSync(join(w.folder, '.faber'), { recursive: true });
  writeFileSync(note, '- Use `src/missing.rs`.\n');
  const jobs: unknown[] = [];
  const run = w.services.workers.run.bind(w.services.workers) as (...asked: unknown[]) => Promise<unknown>;
  t.mock.method(w.services.workers, 'run', (...asked: unknown[]) => (jobs.push(asked[0]), run(...asked)));
  const end = (reply: object) => w.services.news.say('turnEnded', { conversation: w.finished('Fix the parser', [], { reply }), reply: 'answer', sid: 1, ok: true, stopped: false, end: 'done' });
  end({ wrapUp: undefined });
  end({ wrapUp: { done: false, outcome: 'blocked', did: 'Checked the project', result: 'Waiting for a file' } });
  for (let n = 0; !readFileSync(note, 'utf8').includes(' (stale?)'); n++) {
    assert.ok(n < 2000, 'the note was not marked');
    await new Promise((next) => setTimeout(next, 2));
  }
  assert.equal(jobs.filter((job) => job === 'staleNotes').length, 1);
});
