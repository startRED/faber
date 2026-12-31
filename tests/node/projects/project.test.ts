import assert from 'node:assert/strict';
import { mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { folderNow, folderState, inRepository, volumeRoot, whyMissing, withFolderStates } from '../../../src/projects/project.ts';
import { LeaseError, realPath, realPathNow } from '../../../src/projects/project/lease.ts';
import type { Project } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';

const root = realpathSync.native(temporaryFolder('project'));
const windows = process.platform === 'win32';

test('a folder has a repository once git there or above has a commit', async () => {
  const site = join(root, 'site');
  const sub = join(site, 'app/web');
  mkdirSync(join(sub), { recursive: true });
  // As `git init` leaves it: every folder, no branch yet.
  mkdirSync(join(site, '.git/refs/heads'), { recursive: true });
  writeFileSync(join(site, '.git/HEAD'), 'ref: refs/heads/main\n');
  assert.deepEqual(await folderNow(site), { state: 'present', repository: false }, 'nothing saved yet, so nothing to copy');
  writeFileSync(join(site, '.git/refs/heads/main'), '0123');
  assert.ok((await inRepository(site)) && (await inRepository(sub)), 'the first commit names the branch, for every folder inside');
  // A clone keeps its branches in one file, and a worktree's `.git` is a file that leads to the repository.
  rmSync(join(site, '.git/refs/heads/main'));
  writeFileSync(join(site, '.git/packed-refs'), '');
  assert.ok(await inRepository(site));
  // On a tag, HEAD holds the commit itself and there may be no branch at all.
  rmSync(join(site, '.git/packed-refs'));
  assert.equal(await inRepository(site), false);
  writeFileSync(join(site, '.git/HEAD'), `${'0123456789'.repeat(4)}\n`);
  assert.ok(await inRepository(site), 'a tag is a commit too');
  const worktree = join(root, 'worktree');
  mkdirSync(worktree);
  writeFileSync(join(worktree, '.git'), 'gitdir: elsewhere');
  assert.ok(await inRepository(worktree));
  assert.deepEqual(await folderNow(join(root, 'gone')), { state: 'missing', repository: false });
});

test('a folder is told from its metadata alone, and a volume that is away is not a folder that is gone', async () => {
  const asked: string[] = [];
  const disk = (there: Record<string, boolean>) => async (path: string): Promise<boolean> => {
    asked.push(path);
    const found = there[path];
    if (found === undefined) throw Object.assign(new Error('nothing'), { code: 'ENOENT' });
    return found;
  };
  assert.equal(await folderState('/a', disk({ '/a': true })), 'present');
  assert.equal(await folderState('/a', disk({ '/a': false })), 'missing', 'a file is no folder');
  assert.deepEqual(asked, ['/a', '/a'], 'one question when something is there');
  assert.equal(await folderState('/Volumes/Disk/site', disk({ '/Volumes/Disk': true })), 'missing');
  assert.equal(await folderState('/Volumes/Disk/site', disk({})), 'disconnected');
  if (windows) {
    assert.equal(await folderState('Q:\\site', disk({ 'Q:\\': true })), 'missing');
    assert.equal(await folderState('Q:\\site', disk({})), 'disconnected');
    assert.equal(await folderState('Q:\\', disk({})), 'disconnected');
    assert.equal(volumeRoot('\\\\host\\share\\site'), '\\\\host\\share\\');
  } else {
    assert.equal(await whyMissing('/srv/site', { code: 'ENXIO' }), 'disconnected');
  }
  assert.equal(volumeRoot('/Volumes/Disk'), null, 'the volume itself is not under a volume');
});

test('the projects go to the screen with their folder, and the records stay as they were', async () => {
  mkdirSync(join(root, 'here'));
  const list = [{ id: '1', name: 'a', path: join(root, 'here') }, { id: '2', name: 'b', path: join(root, 'away') }] as Project[];
  assert.deepEqual((await withFolderStates(list)).map(({ id, state, repository }) => [id, state, repository !== undefined]), [['1', 'present', true], ['2', 'missing', true]]);
  assert.ok(list.every((project) => !('state' in project)));
});

test('a path is refused when any part of it is a link, a file or goes up', async () => {
  const file = join(root, 'file');
  const real = join(root, 'real');
  const link = join(root, 'link');
  writeFileSync(file, 'bytes');
  mkdirSync(real);
  symlinkSync(real, link, 'junction');
  for (const refused of [join(file, 'child'), link, join(link, 'new'), `${root}/real/../file`, 'relative/path']) {
    await assert.rejects(realPath(refused), (e) => e instanceof LeaseError && e.why === 'path', refused);
    assert.throws(() => realPathNow(refused), LeaseError, refused);
  }
  for (const fine of [file, real, join(real, 'not/there/yet')]) {
    assert.equal(await realPath(fine), fine);
    assert.equal(realPathNow(fine), fine);
  }
});
