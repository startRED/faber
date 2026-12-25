import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { FOLDER, MARGIN, type MoveDisk, type MoveStep, oldBytes, type OnStep, plan, recover, removeOld, run, Stopped } from '../../../src/projects/tools/moving.ts';
import type { Services } from '../../../src/contract/ports.ts';
import { storageWith } from '../../../src/engine/storage.ts';
import { allowRemovals, endRemovals } from '../../../src/store/removal.ts';
import { locked } from '../../../src/projects/tools/depot.ts';
import { setAside } from '../../../src/projects/tools/fate.ts';
import { checkRoot, sourceRoot } from '../../../src/projects/tools/location.ts';
import { fresh, names, put, read } from './support/tool_depot.ts';

const BIG = 300 * 1024;
const VOICE = 'runtimes/voice';
const NOTES = 'plugin/skills/notes';
const PIN = '{"pins":1}';
const LEDGER = '{"notes":"c2","voice":"c1"}';
const FAILED = 'reason.storage.moveFailed';
const model = Buffer.alloc(BIG, 7);

/** Two installed tools, a runtime with its interpreter record and a skill, and the storage of a chosen drive. */
function fixture() {
  const base = fresh();
  const [data, chosen] = [join(base, 'Faber'), join(base, 'Chosen')];
  const [tools, target] = [join(data, 'tools'), join(chosen, 'Faber-storage')];
  const to = join(target, 'tools');
  const pin = createHash('sha256').update(PIN).digest('hex');
  put(join(tools, VOICE, 'instructions/SKILL.md'), 'voice');
  put(join(tools, VOICE, 'source'), 'source');
  put(join(tools, VOICE, 'model.bin'), model);
  put(join(tools, VOICE, 'interpreter.json'), pin);
  put(join(tools, 'runtime-pins', pin), PIN);
  put(join(tools, NOTES, 'SKILL.md'), 'notes');
  put(join(tools, 'installed.json'), LEDGER);
  put(join(target, '.faber-owner'), data);
  const place = { data, root: tools };
  const live = async (id: string, folder: string): Promise<string> => join(await sourceRoot(place, id), folder);
  return {
    base, data, chosen, tools, target, to, pin, live,
    journal: join(data, FOLDER, 'journal.json'),
    /** The tool is whole where its record says, and nowhere else one could be found. */
    async whole(id: 'voice' | 'notes', moved: boolean): Promise<void> {
      const folder = id === 'voice' ? VOICE : NOTES;
      const at = await live(id, folder);
      assert.equal(at, join(moved ? to : tools, folder));
      assert.equal(existsSync(join(moved ? tools : to, folder)), false, `${id} is not in both places`);
      if (id === 'voice') {
        assert.ok(readFileSync(join(at, 'model.bin')).equals(model));
        assert.equal(read(at, 'instructions/SKILL.md'), 'voice');
      } else assert.equal(read(at, 'SKILL.md'), 'notes');
      assert.equal(existsSync(join(target, 'move-staging')), false);
      assert.equal(existsSync(join(data, FOLDER, 'journal.json')), false);
    },
  };
}
type Fixture = ReturnType<typeof fixture>;
const disk = (over: Partial<MoveDisk> = {}): MoveDisk => ({ free: async () => Infinity, flush: async () => {}, ...over });
const move = (f: Fixture, step?: OnStep, over?: Partial<MoveDisk>) => run(f.data, f.target, step, disk(over));
const mend = (f: Fixture) => recover(f.data, disk());
const link = (to: string, at: string): void => symlinkSync(to, at, process.platform === 'win32' ? 'junction' : 'dir');
/** Does something at one step of the runtime's move. */
const during = (at: MoveStep['at'], act: () => void): OnStep => {
  let current = '';
  return (step) => {
    if (step.at === 'item') current = step.id;
    if (current === 'voice' && step.at === at) act();
  };
};
const crash = (f: Fixture, at: MoveStep['at'], before = (): void => {}): Promise<void> =>
  assert.rejects(move(f, during(at, () => {
    before();
    throw new Error('crash');
  })), /^Error: crash$/);

test('a linked forgotten folder never receives a copy', async () => {
  const f = fixture();
  link(f.chosen, join(f.tools, 'forgotten'));
  await assert.rejects(setAside(f.tools, join(f.tools, NOTES), 'notes'));
  await assert.rejects(checkRoot({ data: f.data, root: f.tools }, f.tools));
  await assert.rejects(mend(f));
  assert.equal(read(f.tools, NOTES, 'SKILL.md'), 'notes');
  assert.ok(!existsSync(join(f.chosen, 'notes')));
});

test('recovery reports and flushes a second held original', async () => {
  const f = fixture();
  const own = join(f.data, FOLDER);
  const from = join(own, 'old', 'a'.repeat(32), VOICE);
  put(join(own, 'held', VOICE, 'source'), 'first');
  put(join(from, 'source'), 'second');
  put(f.journal, '{');
  const flushed = new Set<string>();
  const result = await recover(f.data, disk({ flush: async (path) => void flushed.add(path) }));
  assert.equal(result?.stopped, 'error.storage.moveUnrecovered');
  assert.equal(read(own, 'held', VOICE, 'source'), 'first');
  assert.equal(read(f.tools, 'forgotten/voice/source'), 'second');
  assert.ok(flushed.has(dirname(from)) && flushed.has(join(f.tools, 'forgotten')));
});

test('a failed cleanup waits in leftovers without keeping the journal', async () => {
  for (const published of [true, false]) {
    const f = fixture();
    put(join(f.to, NOTES, 'SKILL.md'), 'notes');
    const items = [{ id: 'notes', folder: NOTES, published }];
    put(f.journal, JSON.stringify({ attempt: 'a'.repeat(32), target: f.to, items }));
    await recover(f.data, disk({ flush: async (path) => {
      if (path === join(f.tools, 'plugin/skills')) throw new Error('busy');
    } }));
    const pending = join(f.data, FOLDER, 'leftovers.json');
    assert.deepEqual(JSON.parse(read(pending)), [{ id: 'notes', target: f.to, folder: NOTES }]);
    assert.ok(!existsSync(f.journal) && existsSync(join(f.to, NOTES)));
    await mend(f);
    await f.whole('notes', false);
    assert.ok(!existsSync(pending));
  }
});

test('rollback sets a changed destination aside', async () => {
  const f = fixture();
  await move(f, during('published', () => put(join(f.to, VOICE, 'notes'), 'mine')));
  await f.whole('voice', false);
  assert.equal(read(f.to, 'forgotten/voice/notes'), 'mine');
});

test('recovery saves edits before a switch, even after a drive returns', async () => {
  for (const away of [false, true]) {
    const f = fixture();
    await crash(f, 'published');
    if (away) {
      renameSync(f.chosen, join(f.base, 'Away'));
      await mend(f);
      renameSync(join(f.base, 'Away'), f.chosen);
    }
    put(join(f.to, VOICE, 'source'), 'edited');
    await mend(f);
    await f.whole('voice', false);
    assert.equal(read(f.to, 'forgotten/voice/source'), 'edited');
  }
});

test('closing during rollback leaves the copy for recovery', async () => {
  const f = fixture();
  let undoing = false;
  await assert.rejects(move(f, (step) => {
    if (undoing && step.at === 'checking') throw new Stopped();
  }, { flush: async (path) => {
    if (path === dirname(join(f.to, VOICE)) && existsSync(join(f.to, VOICE))) {
      undoing = true;
      throw new Error('flush failed');
    }
  } }), Stopped);
  assert.ok(existsSync(f.journal) && existsSync(join(f.to, VOICE)));
  await mend(f);
  await f.whole('voice', false);
  assert.deepEqual(names(f.to, 'forgotten'), []);
});

test('forgotten originals stay held without blocking another removal', async () => {
  const f = fixture();
  put(join(f.tools, 'installed.json'), '{}');
  put(join(f.tools, 'locations/voice.forgotten'), '');
  const own = join(f.data, FOLDER);
  for (const attempt of ['a', 'b']) {
    put(join(own, 'old', attempt.repeat(32), VOICE, 'source'), attempt);
    await removeOld(f.data);
    await mend(f);
    assert.equal(await oldBytes(f.data), 0);
    assert.equal(read(own, 'held', VOICE, 'source'), 'a');
  }
  assert.equal(read(f.tools, 'forgotten/voice/source'), 'b');
});

test('an unreadable shelf stops removal of old copies', async () => {
  const f = fixture();
  const shelf = join(f.data, FOLDER, 'old/attempt/runtimes');
  put(shelf, 'not a directory');
  await assert.rejects(removeOld(f.data), /cannot be read/);
  assert.equal(read(shelf), 'not a directory');
});

test('every tool moves and its original is set aside', async () => {
  const f = fixture();
  const steps: string[] = [];
  const outcome = await run(f.data, f.target, (step) => {
    if (step.at !== 'copied' && step.at !== 'checking') steps.push(`${step.at} ${step.id}`);
  });
  assert.deepEqual([outcome.moved, outcome.left, outcome.stopped], [['notes', 'voice'], [], null]);
  assert.ok(outcome.bytes >= BIG);
  assert.deepEqual(steps.slice(5), ['item voice', 'staged voice', 'published voice', 'retired voice', 'switched voice']);
  await f.whole('voice', true);
  await f.whole('notes', true);
  assert.equal(read(f.to, 'runtime-pins', f.pin), PIN);
  assert.equal(read(f.tools, 'runtime-pins', f.pin), PIN, 'another runtime may name it');
  assert.equal(read(f.tools, 'installed.json'), LEDGER);
  const [attempt] = names(f.data, FOLDER, 'old');
  const times = [f.to, join(f.data, FOLDER, 'old', attempt!)].map((root) => statSync(join(root, VOICE, 'source')).mtimeMs);
  assert.ok(Math.abs(times[0]! - times[1]!) < 0.01, 'a runtime keeps the times its bytecode was compiled against');
  assert.ok((await oldBytes(f.data))! >= BIG);
  assert.deepEqual(await plan(f.data, f.target), []);
  await removeOld(f.data);
  assert.equal(await oldBytes(f.data), 0);
  await f.whole('voice', true);
});

for (const at of ['item', 'copied', 'staged', 'published', 'retired', 'switched'] as const) {
  test(`a move cut when ${at} leaves one whole place, and the next one goes on`, async () => {
    const f = fixture();
    const moved = at === 'switched';
    await crash(f, at);
    assert.ok(existsSync(f.journal));
    await assert.rejects(removeOld(f.data), /not finished/);
    const outcome = (await mend(f))!;
    assert.deepEqual([outcome.moved, outcome.stopped], [moved ? ['notes', 'voice'] : ['notes'], 'error.storage.moveInterrupted']);
    await f.whole('voice', moved);
    await f.whole('notes', true);
    assert.equal(await mend(f), undefined);
    assert.deepEqual((await move(f)).moved, moved ? [] : ['voice']);
    await f.whole('voice', true);
  });
}

test('what a cut left never takes the room of the next move', async () => {
  for (const at of ['staged', 'published'] as const) {
    const f = fixture();
    await crash(f, at);
    if (at === 'published') await mend(f);
    else rmSync(f.journal);
    const need = (await plan(f.data, f.target))[0]!.bytes + MARGIN;
    const taken = (): number => (existsSync(join(f.target, 'move-staging/voice/model.bin')) || existsSync(join(f.to, VOICE)) ? BIG : 0);
    const outcome = await move(f, undefined, { free: async () => need - taken() });
    assert.deepEqual([outcome.moved, outcome.stopped], [['voice'], null]);
  }
});

test('a drive without room, or that answers nothing, ends the move', async () => {
  const full = fixture();
  const outcome = await move(full, undefined, { free: async () => MARGIN + 100 });
  assert.deepEqual([outcome.moved, outcome.stopped], [['notes'], 'error.storage.moveSpace']);
  await full.whole('voice', false);
  const away = fixture();
  const none = await move(away, undefined, { free: () => Promise.reject(new Error('gone')) });
  assert.deepEqual([none.moved, none.stopped], [[], 'error.storage.unreachable']);
});

test('an edit of the same size with its time put back is noticed', async () => {
  const f = fixture();
  const path = join(f.tools, VOICE, 'model.bin');
  const outcome = await move(f, during('published', () => {
    const { atime, mtime } = statSync(path);
    const bytes = Buffer.from(model);
    bytes[BIG / 2] = 8;
    writeFileSync(path, bytes);
    utimesSync(path, atime, mtime);
  }));
  assert.deepEqual(outcome.left, [{ id: 'voice', reason: 'reason.storage.moveChanged' }]);
  assert.equal(await f.live('voice', VOICE), join(f.tools, VOICE));
  assert.equal(readFileSync(path)[BIG / 2], 8);
  assert.equal(existsSync(join(f.to, VOICE)), false);
});

test('a copy swapped for a link is refused, and what it leads to is not touched', async () => {
  for (const at of ['staged', 'retired'] as const) {
    const f = fixture();
    const elsewhere = join(f.chosen, 'elsewhere');
    const copy = at === 'staged' ? join(f.target, 'move-staging/voice') : join(f.to, VOICE);
    const outcome = await move(f, during(at, () => {
      renameSync(copy, elsewhere);
      link(elsewhere, copy);
    }));
    assert.deepEqual(outcome.left, [{ id: 'voice', reason: FAILED }], at);
    await f.whole('voice', false);
    assert.ok(existsSync(join(elsewhere, 'model.bin')));
  }
});

test('a switched copy whose drive cannot be confirmed stays', async () => {
  const f = fixture();
  await crash(f, 'switched');
  writeFileSync(join(f.target, '.faber-owner'), 'unreadable now');
  assert.deepEqual((await mend(f))!.moved, ['notes', 'voice']);
  assert.ok(existsSync(join(f.to, VOICE, 'model.bin')));
  writeFileSync(join(f.target, '.faber-owner'), f.data);
  assert.equal(await f.live('voice', VOICE), join(f.to, VOICE));
  assert.deepEqual([existsSync(join(f.tools, VOICE)), existsSync(f.journal)], [false, false]);
});

test('a switch whose copy never reached the disk is taken back', async () => {
  const f = fixture();
  await crash(f, 'switched');
  rmSync(join(f.to, VOICE), { recursive: true });
  assert.deepEqual((await mend(f))!.moved, ['notes']);
  await f.whole('voice', false);
});

test('a copy that was not switched goes once its drive is back', async () => {
  const f = fixture();
  await crash(f, 'published');
  renameSync(f.chosen, join(f.base, 'Away'));
  await mend(f);
  assert.equal(await f.live('voice', VOICE), join(f.tools, VOICE));
  const leftovers = join(f.data, FOLDER, 'leftovers.json');
  assert.deepEqual(JSON.parse(read(leftovers)), [{ id: 'voice', target: f.to, folder: VOICE }]);
  assert.equal(await mend(f), undefined);
  assert.ok(existsSync(leftovers), 'it waits as long as the drive is away');
  renameSync(join(f.base, 'Away'), f.chosen);
  assert.equal(await mend(f), undefined);
  assert.deepEqual([existsSync(join(f.to, VOICE)), existsSync(leftovers)], [false, false]);
  assert.deepEqual((await move(f)).moved, ['voice']);
  await f.whole('voice', true);
});

test('half a copy goes once its drive is back, and nothing else there does', async () => {
  const f = fixture();
  await crash(f, 'copied');
  renameSync(f.chosen, join(f.base, 'Away'));
  await mend(f);
  await mend(f);
  renameSync(join(f.base, 'Away'), f.chosen);
  assert.ok(existsSync(join(f.target, 'move-staging')));
  put(join(f.to, VOICE, 'theirs.txt'), "not Faber's");
  assert.equal(await mend(f), undefined);
  assert.deepEqual([existsSync(join(f.target, 'move-staging')), existsSync(join(f.data, FOLDER, 'halves.json'))], [false, false]);
  assert.equal(read(f.to, `${VOICE}/theirs.txt`), "not Faber's");
  assert.equal(await f.live('voice', VOICE), join(f.tools, VOICE));
});

test('a copy the first engine placed and had no time to note goes only while it equals its original', async () => {
  for (const changed of [false, true]) {
    const f = fixture();
    await crash(f, 'published');
    const journal = JSON.parse(read(f.journal)) as { items: { id: string; published: boolean; publishing?: boolean }[] };
    for (const item of journal.items) {
      delete item.publishing;
      if (item.id === 'voice') item.published = false;
    }
    writeFileSync(f.journal, JSON.stringify(journal));
    if (changed) put(join(f.to, VOICE, 'source'), 'theirs');
    await mend(f);
    assert.equal(existsSync(join(f.to, VOICE)), changed);
    assert.ok(readFileSync(join(f.tools, VOICE, 'model.bin')).equals(model));
    if (!changed) assert.deepEqual((await move(f)).moved, ['voice']);
  }
});

test('what took the place meanwhile is never deleted, by the move or by the next start', async () => {
  for (const cut of [false, true]) {
    const f = fixture();
    const theirs = join(f.to, VOICE, 'theirs.txt');
    if (cut) {
      await crash(f, 'staged', () => put(theirs, "not Faber's"));
      await mend(f);
    } else {
      const outcome = await move(f, during('staged', () => put(theirs, "not Faber's")));
      assert.deepEqual(outcome.left, [{ id: 'voice', reason: FAILED }]);
    }
    assert.equal(read(theirs), "not Faber's");
    assert.equal(await f.live('voice', VOICE), join(f.tools, VOICE));
    assert.ok(existsSync(join(f.tools, VOICE, 'model.bin')));
  }
});

test('every folder a move makes is flushed', async () => {
  const f = fixture();
  const flushed = new Set<string>();
  await move(f, undefined, { flush: async (folder) => void flushed.add(folder) });
  const staging = join(f.target, 'move-staging/voice');
  for (const folder of [staging, join(staging, 'instructions'), join(f.to, 'runtimes'), join(f.data, FOLDER, 'old'), f.tools, join(f.tools, 'locations')]) assert.ok(flushed.has(folder), folder);
});

test('a switch that may not survive a power cut is taken back', async () => {
  const once = fixture();
  let failures = 1;
  const outcome = await move(once, undefined, { flush: async (folder) => {
    if (folder === join(once.tools, 'locations') && failures-- > 0) throw new Error('flush failed');
  } });
  assert.deepEqual([outcome.moved, outcome.left], [['voice'], [{ id: 'notes', reason: FAILED }]]);
  await once.whole('notes', false);
  await once.whole('voice', true);

  // When the way back cannot be made sure of either, nothing more is touched and the next start decides.
  const always = fixture();
  await assert.rejects(move(always, undefined, { flush: (folder) => (folder === join(always.tools, 'locations') ? Promise.reject(new Error('flush failed')) : Promise.resolve()) }), /flush failed/);
  assert.ok(existsSync(always.journal));
  await mend(always);
  await always.whole('notes', false);
  await always.whole('voice', false);
});

test('a removal cut halfway still counts, and the next one finishes it', async () => {
  const f = fixture();
  await move(f);
  const cut = join(f.data, FOLDER, '.removing-cut');
  renameSync(join(f.data, FOLDER, 'old'), cut);
  assert.ok((await oldBytes(f.data))! >= BIG);
  await removeOld(f.data);
  assert.deepEqual([await oldBytes(f.data), existsSync(cut)], [0, false]);
});

test('a removal of old copies Faber closed in goes on at the next start, and only what had begun', async (t) => {
  const f = fixture();
  await move(f);
  const [folder, other] = [join(f.data, FOLDER), join(f.base, 'Other')];
  put(join(other, 'kept'), 'kept');
  put(join(folder, '.removing-cut', 'piece'), 'half');
  link(other, join(folder, '.removing-cut', 'link'));
  const leaf = storageWith(() => true)({ dataDir: f.data, log: (line: string) => assert.fail(line) } as unknown as Services);
  t.after(allowRemovals);
  // Closing before it could end leaves it for the start after.
  endRemovals();
  await assert.rejects(removeOld(f.data, true));
  assert.ok(existsSync(join(folder, '.removing-cut')));
  allowRemovals();
  await leaf.start?.();
  await leaf.stop?.();
  assert.deepEqual([existsSync(join(folder, '.removing-cut')), read(other, 'kept')], [false, 'kept']);
  assert.ok(existsSync(join(folder, 'old')), 'the person did not ask for these');
  await f.whole('voice', true);
  await f.whole('notes', true);
});

test('removing the old copies waits for no lock and reaches no live tool', async () => {
  const f = fixture();
  await move(f);
  await locked({ root: f.tools }, () => removeOld(f.data));
  await f.whole('voice', true);
  await f.whole('notes', true);
});

test('only whole tools of the data folder are planned', async () => {
  const f = fixture();
  const ids = async (): Promise<string[]> => (await plan(f.data, f.target)).map(({ id }) => id);
  mkdirSync(join(f.tools, 'replacements/notes'), { recursive: true });
  assert.deepEqual(await ids(), ['voice']);
  rmSync(join(f.tools, 'replacements'), { recursive: true });
  put(join(f.tools, 'disabled/notes/SKILL.md'), 'notes');
  assert.deepEqual(await ids(), ['voice'], 'one in two places');
  rmSync(join(f.tools, 'disabled'), { recursive: true });
  mkdirSync(join(f.to, VOICE), { recursive: true });
  assert.deepEqual(await ids(), ['notes']);
  assert.deepEqual((await move(f)).moved, ['notes']);
  assert.ok(existsSync(join(f.to, VOICE)));
  await f.whole('notes', true);
  assert.deepEqual(await plan(fresh()), []);
});

test('a runtime whose interpreter record is wrong stays', async () => {
  const f = fixture();
  put(join(f.tools, 'runtime-pins', f.pin), 'changed');
  const outcome = await move(f);
  assert.deepEqual([outcome.moved, outcome.left], [['notes'], [{ id: 'voice', reason: FAILED }]]);
  await f.whole('voice', false);
});

test('a folder of another Faber is refused', async () => {
  const f = fixture();
  writeFileSync(join(f.target, '.faber-owner'), 'someone else');
  const outcome = await move(f);
  assert.deepEqual([outcome.moved, outcome.stopped], [[], 'error.storage.unreachable']);
  await f.whole('voice', false);
});

test('without its journal the originals still go back', async () => {
  const f = fixture();
  await crash(f, 'retired');
  assert.equal(existsSync(join(f.tools, VOICE)), false);
  writeFileSync(f.journal, '{');
  await mend(f);
  assert.equal(await f.live('voice', VOICE), join(f.tools, VOICE));
  assert.ok(existsSync(join(f.tools, VOICE, 'model.bin')));
  assert.equal(existsSync(f.journal), false);
});

test('nothing is deleted through a link or put back from where a strange journal says', async () => {
  const f = fixture();
  await crash(f, 'published');
  const outside = join(f.chosen, 'outside');
  renameSync(join(f.to, 'runtimes'), outside);
  link(outside, join(f.to, 'runtimes'));
  await mend(f);
  assert.ok(existsSync(join(outside, 'voice/model.bin')));
  assert.equal(await f.live('voice', VOICE), join(f.tools, VOICE));

  const strange = fixture();
  const theirs = join(dirname(strange.data), 'Outside', VOICE, 'theirs.txt');
  put(theirs, "not Faber's");
  rmSync(join(strange.tools, VOICE), { recursive: true });
  mkdirSync(join(strange.data, FOLDER, 'old'), { recursive: true });
  writeFileSync(strange.journal, JSON.stringify({ attempt: '../../../Outside', target: strange.to, items: [] }));
  await mend(strange);
  assert.ok(existsSync(theirs));
  assert.equal(existsSync(join(strange.tools, VOICE)), false);
});
