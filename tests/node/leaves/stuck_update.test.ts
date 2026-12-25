// A tool that writes in its own folder during its update is never locked: at every cut, the next change puts its copy back.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { change, open, put, read, shelf, skill } from '../projects/support/tool_depot.ts';
import { SKILL } from '../projects/support/tool_files.ts';

const NEW = '---\nname: careful\ndescription: Be careful.\n---\nNewer.';
const JOURNAL = 'replacements/careful/state.json';

/** What the disk holds after a cut at each step: nothing moved, the old copy away, the new one in, the list saying so. */
const PHASES = [0, 1, 2, 3] as const;
/** Where the running tool leaves its log: its place (made again when it is gone), or the copy kept aside. */
const WHERE = ['place', 'kept'] as const;

for (const phase of PHASES) {
  for (const where of WHERE) {
    for (const listLags of phase === 3 ? [false] : [false, true]) {
      if (where === 'kept' && phase === 0) continue;
      test(`cut at step ${phase}, a log in the ${where}${listLags ? ', list not written' : ''}`, async () => {
        const made = await shelf();
        const { item, sources } = await skill(join(made.data, 'next'), { commit: '4567' }, NEW);
        const root = made.root;
        const store = open(made.data, { items: [item] });
        await store.replaceFrom(await store.capture('careful'), sources);
        const [dest, old] = [join(root, 'plugin/skills/careful'), join(root, 'replacements/careful/old')];
        change(join(root, JOURNAL), { finished: false });
        if (phase < 3 || listLags) put(join(root, 'installed.json'), '{"careful":"0123"}');
        if (phase < 2) rmSync(dest, { recursive: true });
        if (phase < 1) renameSync(old, dest);
        put(join(where === 'place' ? dest : old, 'run.log'), 'written by the tool');
        const next = open(made.data, { items: [item] });
        assert.deepEqual([...(await next.recover())], []);
        assert.equal(read(dest, 'SKILL.md'), SKILL);
        assert.ok(!existsSync(old));
        // No file of either copy was lost.
        const logs = [dest, ...readdirSync(join(root, 'replacements/careful')).map((name) => join(root, 'replacements/careful', name))];
        assert.ok(logs.some((folder) => existsSync(join(folder, 'run.log'))));
        await next.replaceFrom(await next.capture('careful'), sources);
        assert.equal(read(dest, 'SKILL.md'), NEW);
      });
    }
  }
}

test('a list lost during a cut update does not lock the tool', async () => {
  const made = await shelf();
  const { item, sources } = await skill(join(made.data, 'next'), { commit: '4567' }, NEW);
  const root = made.root;
  const store = open(made.data, { items: [item] });
  await store.replaceFrom(await store.capture('careful'), sources);
  const dest = join(root, 'plugin/skills/careful');
  change(join(root, JOURNAL), { finished: false });
  rmSync(dest, { recursive: true });
  rmSync(join(root, 'installed.json'));
  const next = open(made.data, { items: [item] });
  assert.deepEqual([...(await next.recover())], []);
  assert.equal(read(dest, 'SKILL.md'), SKILL);
  await next.replaceFrom(await next.capture('careful'), sources);
});
