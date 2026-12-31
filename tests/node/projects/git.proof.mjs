// The proof with the real git, outside the unit suite: throwaway repositories, no network and nothing of the person's.
//
//   node tests/node/projects/git.proof.mjs [folder]
//   PROOF_ONLY=sweep: only the steps with that in their name
//
// The folder (`../ts-tmp/git/proof` beside the checkout) is emptied at the start and at the end. Every step first runs
// here; those a command of the first engine (2.0, in Rust) reaches must answer and leave the repository as it did:
// `git.golden.json` holds what it answered, written down from the last build of it.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync, utimesSync } from 'node:fs';
import path from 'node:path';
import { ROOT, environment } from '../../../scripts/compare/engine.mjs';
import { commits } from '../../../src/engine/commits.ts';
import { copiesWith } from '../../../src/engine/copies.ts';
import { gitService } from '../../../src/host/git.ts';
import { bring, draftInput, pending, recoverySnapshot, save, toBring } from '../../../src/projects/changes.ts';
import { changed } from '../../../src/projects/verify/changes.ts';
import { cleanup, found, make, merged, remove, setAside, unsaved } from '../../../src/projects/project/copy.ts';
import { tidy } from '../../../src/projects/project/maintenance.ts';
import { failureOnWire } from '../../../src/shared/failure.ts';
import { PROJECT, SITE } from './seeds.mjs';
import { conversation, rest, world } from '../engine/git_support.ts';

const GOLDEN = JSON.parse(readFileSync(path.join(import.meta.dirname, 'git.golden.json'), 'utf8'));
const base = path.resolve(process.argv.slice(2).find((arg) => !arg.startsWith('--')) ?? path.join(ROOT, '../ts-tmp/git/proof'));
const clear = () => rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
const DATES = { GIT_AUTHOR_DATE: '2026-01-02T03:04:05Z', GIT_COMMITTER_DATE: '2026-01-02T03:04:05Z' };
const HOOK = "#!/bin/sh\necho 'lint says no' >&2\nexit 1\n";
let done = 0;
const only = process.env.PROOF_ONLY;
const step = async (name, work) => {
  if (only && !name.includes(only)) return;
  await work();
  done++;
  console.log(`ok  ${name}`);
};

// ---- Worlds ----

/** Git as Faber starts it, in a process whose home is this world's: the values of the names it keeps are inherited. */
const serviceIn = (real) => {
  const { HOME, USERPROFILE, APPDATA, LOCALAPPDATA, TEMP, TMP } = environment(real, []);
  Object.assign(process.env, { HOME, USERPROFILE, APPDATA, LOCALAPPDATA, TEMP, TMP });
  for (const name of ['HOMEDRIVE', 'HOMEPATH', 'XDG_CONFIG_HOME']) delete process.env[name];
  return gitService();
};
const git = (home, cwd, ...args) => execFileSync('git', args, { cwd, env: { ...process.env, ...DATES, GIT_CONFIG_NOSYSTEM: '1', HOME: home, USERPROFILE: home }, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
const put = (file, text) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, typeof text === 'string' ? text : JSON.stringify(text));
};
/** A home, a data folder and the small project as a repository with one commit: the same in every world but for its place. */
const worldAt = (name, projectMore = {}) => {
  const at = path.join(base, name);
  for (const dir of ['home/AppData/Local', 'home/AppData/Roaming', 'home/.codex', 'tmp', 'data', 'fake']) mkdirSync(path.join(at, dir), { recursive: true });
  const [real, site] = [realpathSync.native(at), path.join(realpathSync.native(at), 'site')];
  const home = path.join(real, 'home');
  put(path.join(home, '.gitconfig'), '[user]\n\tname = Ana\n\temail = ana@example.com\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n[gc]\n\tauto = 0\n');
  for (const [file, text] of Object.entries(SITE)) put(path.join(real, file), text);
  put(path.join(site, '.gitignore'), 'node_modules/\n.env\ntarget/\nbuild-notes/\n');
  const run = (cwd, ...args) => git(home, cwd, ...args);
  run(site, 'init', '-q');
  run(site, 'add', '-A');
  run(site, 'commit', '-q', '-m', 'first');
  put(path.join(real, 'data/projects.json'), [{ ...PROJECT, path: site, ...projectMore }]);
  const data = path.join(real, 'data');
  /** A conversation of the past with a copy, both as the first engine left them. */
  const past = (id, branch, withRecord = true) => {
    const copy = { path: path.join(data, 'copies', id), branch, root: site, base: 'refs/heads/main' };
    run(site, 'worktree', 'add', '-q', '-b', branch, copy.path);
    if (withRecord) put(path.join(data, 'conversations', `${id}.json`), {
      id, title: 'Dearer bread', area: 'project', projectId: 'bakery', createdAt: 1700000100000, updatedAt: 1700000200000, sessions: {}, copy,
      messages: [{ id: 'w1', role: 'user', text: 'Dearer bread', at: 1700000100000 }, { id: 'w2', role: 'assistant', text: 'Done.', at: 1700000101000, vendor: 'claude', status: 'done' }],
    });
    return copy;
  };
  return { real, home, site, data, run, past };
};
/** Everything a person could find in the repository, but for where it lies and the ids of commits made just now. */
const stateOf = ({ real, site, run }) => {
  const refs = run(site, 'for-each-ref', '--format=%(refname) %(contents:subject)');
  const logs = refs.trim().split('\n').map((line) => run(site, 'log', '--format=%an <%ae> %B', '--name-status', line.split(' ')[0]));
  const trees = run(site, 'worktree', 'list', '--porcelain').split('\n').filter((line) => line.startsWith('worktree ')).map((line) => path.resolve(line.slice(9)));
  const status = trees.filter((tree) => existsSync(tree)).map((tree) => [tree, run(tree, 'status', '--porcelain=v1', '--untracked-files=all', '--ignored')
    // An idle copy's build output may be freed at any moment, by either engine: its own step proves that.
    .replace(/^!! target\/.*\n/gm, '')]);
  return placed(real, { refs, logs, status, trees, config: run(site, 'config', '--local', '--list') });
};
const placed = (real, value) => {
  const text = JSON.stringify(value) ?? 'null';
  const spellings = [real, real.replaceAll('\\', '/')].map((one) => JSON.stringify(one).slice(1, -1));
  return JSON.parse(spellings.reduce((all, one) => all.replaceAll(one, '$world'), text).replace(/"commit":"[0-9a-f]+"/g, '"commit":"<id>"'));
};

// ---- The two engines ----

const here = (w) => {
  const s = world(w.data, serviceIn(w.real));
  for (const project of JSON.parse(readFileSync(path.join(w.data, 'projects.json'), 'utf8'))) s.projects.set(project.id, project);
  const built = copiesWith(() => ({}))(s.services);
  const { handlers } = commits(s.services);
  const load = (id) => s.records.get(id) ?? s.records.set(id, JSON.parse(readFileSync(path.join(w.data, 'conversations', `${id}.json`), 'utf8'))).get(id);
  return {
    s, port: built.port,
    async call(command, args) {
      if (existsSync(path.join(w.data, 'conversations', `${args.id}.json`))) load(args.id);
      try {
        if (command !== 'remove') return { ok: await handlers[command](args, {}) };
        const release = await built.port.release(args.id, args.discard === true);
        assert.ok(release.stands());
        s.records.delete(args.id);
        rmSync(path.join(w.data, 'conversations', `${args.id}.json`));
        release.drop();
        return { ok: null };
      } catch (e) {
        if (e.key === undefined) throw e;
        return { error: failureOnWire(e) };
      }
    },
    /** One sweep, to its end. */
    async sweep() {
      for (const id of ['merged', 'work', 'dirty', 'kept', 'loose']) s.asleep.set(id, JSON.parse(readFileSync(path.join(w.data, 'conversations', `${id}.json`), 'utf8')));
      built.port.sweep();
      await until(() => s.logged.some((line) => line.startsWith('copy sweep')), 'the sweep');
    },
  };
};
const goes = async (service, copy) => (await merged(service, copy)) !== null;
const until = async (what, name, within = 60_000) => {
  for (const end = Date.now() + within; !(await what());) {
    assert.ok(Date.now() < end, `waited too long for ${name}`);
    await new Promise((done) => setTimeout(done, 50));
  }
};
/** Only what differs is shown, each with where it is. */
const equal = (here, there, what) => {
  const found = [];
  const walk = (a, b, at) => {
    if (a && b && typeof a === 'object' && typeof b === 'object') for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) walk(a[key], b[key], `${at}.${key}`);
    else if (a !== b) found.push(`${at}: ${JSON.stringify(a)?.slice(0, 300)}\n    first engine: ${JSON.stringify(b)?.slice(0, 300)}`);
  };
  walk(here, there, what);
  assert.ok(found.length === 0, `\n${found.join('\n')}`);
};
/** Does the same in two equal worlds and compares what each engine answered and left. */
const both = async (name, projectMore, prepare, play) => {
  const mine = worldAt(`${name}-ts`, projectMore);
  prepare(mine);
  const answered = await play(mine, here(mine));
  equal(placed(mine.real, answered), GOLDEN[name].answers, 'the answers');
  equal(stateOf(mine), GOLDEN[name].state, 'the repositories');
};

// ---- Steps on this engine alone ----

async function savesOnlyTheChosen() {
  const { site, home, run, real } = worldAt('commit');
  const service = serviceIn(real);
  const copy = { path: site, branch: 'main', root: site };
  for (const name of ['a.txt', 'b.txt', 'c.txt', '.env']) put(path.join(site, name), 'new\n');
  // The person had already staged c.txt: a commit of a and b must leave it staged and out of the commit.
  run(site, 'add', '--', 'c.txt');
  assert.deepEqual(await pending(service, copy), ['a.txt', 'b.txt', 'c.txt'], '.env is never offered');
  const hook = path.join(site, '.git/hooks/pre-commit');
  writeFileSync(hook, HOOK, { mode: 0o755 });
  await assert.rejects(save(service, copy, ['a.txt', 'b.txt'], 'feat: a and b'), (e) => e.detail.includes('lint says no'));
  assert.equal(run(site, 'log', '-1', '--format=%s').trim(), 'first', 'a refused hook makes no commit');
  const status = () => run(site, 'status', '--porcelain=v1', '--untracked-files=all');
  assert.equal(status(), 'A  c.txt\n?? a.txt\n?? b.txt\n');
  rmSync(hook);
  await assert.rejects(save(service, copy, ['README.md'], 'feat: nothing'), { key: 'error.commit.changed' });
  // Settings of the repository that would start a program: neither runs on a click.
  const trap = path.join(home, 'trapped');
  const start = `sh -c 'echo ran >> "${trap.replaceAll('\\', '/')}"; cat'`;
  run(site, 'config', 'filter.trap.clean', start);
  run(site, 'config', 'core.fsmonitor', start);
  put(path.join(site, '.git/info/attributes'), '* filter=trap\n');
  // A difference from the first engine, which stored the content as it was, in clear when the filter encrypts.
  await assert.rejects(save(service, copy, ['b.txt', 'a.txt'], 'feat: a and b'), { key: 'error.commit.filter', detail: 'a.txt, b.txt' });
  rmSync(path.join(site, '.git/info/attributes'));
  assert.equal((await save(service, copy, ['b.txt', 'a.txt'], 'feat: a and b\n\nBecause.')).files, 2);
  assert.ok(!existsSync(trap), 'a program of the repository’s settings never starts');
  assert.equal(run(site, 'log', '-1', '--format=%an %B').trim(), 'Ana feat: a and b\n\nBecause.');
  assert.equal(run(site, 'show', '--name-only', '--format=', 'HEAD').trim(), 'a.txt\nb.txt');
  assert.equal(status(), 'A  c.txt\n');
  assert.deepEqual(await pending(service, copy), ['c.txt'], 'committed files leave the list');
}

/** What a conversation saved goes into the project's folder, or nothing there changes. */
async function bringsIntoTheFolder() {
  const { site, home, run, real, past } = worldAt('bring');
  const service = serviceIn(real);
  const copy = past('work', 'faber/work');
  const commit = (at, file, text, subject) => { put(path.join(at, file), text); run(at, 'add', '-A'); run(at, 'commit', '-q', '-m', subject); };
  const state = () => [run(site, 'rev-parse', 'HEAD'), run(site, 'status', '--porcelain=v1', '--untracked-files=all')].join('');
  const untouched = async (want, name) => {
    const before = state();
    await assert.rejects(bring(service, copy, 'main'), want, name);
    assert.equal(state(), before, `${name}: the folder is as it was`);
    assert.ok(!existsSync(path.join(site, '.git/MERGE_HEAD')), name);
  };
  assert.equal(await toBring(service, copy), null);
  await untouched({ key: 'error.bring.nothing' }, 'nothing saved');
  commit(copy.path, 'a.txt', 'one\ntwo\nthree\n', 'feat: a');
  assert.deepEqual(await toBring(service, copy), { branch: 'main', commits: 1 });
  put(path.join(copy.path, 'later.txt'), 'x\n');
  await untouched({ key: 'error.bring.unsaved' }, 'files not saved yet');
  rmSync(path.join(copy.path, 'later.txt'));
  put(path.join(site, 'a.txt'), 'mine\n');
  await untouched({ key: 'error.bring.dirty' }, 'a file of theirs in the way');
  assert.equal(readFileSync(path.join(site, 'a.txt'), 'utf8'), 'mine\n');
  rmSync(path.join(site, 'a.txt'));
  // What they have not saved in other files stays as it is, and the merge only moves the branch on.
  put(path.join(site, 'note.txt'), 'mine\n');
  assert.deepEqual(await bring(service, copy, 'main'), { branch: 'main', commits: 1 });
  assert.equal(run(site, 'log', '-1', '--format=%s').trim(), 'feat: a');
  assert.equal(readFileSync(path.join(site, 'a.txt'), 'utf8'), 'one\ntwo\nthree\n');
  assert.equal(run(site, 'status', '--porcelain=v1'), '?? note.txt\n');
  assert.equal(await toBring(service, copy), null);
  // A file git ignores is theirs too, and git would write over it without a word; so is one where a folder must go.
  put(path.join(copy.path, 'build-notes/plan.txt'), 'x\n');
  put(path.join(copy.path, '.env'), 'theirs\n');
  run(copy.path, 'add', '-f', '.env', 'build-notes/plan.txt');
  run(copy.path, 'commit', '-q', '-m', 'feat: ignored files');
  put(path.join(site, '.env'), 'SECRET=mine\n');
  await untouched({ key: 'error.bring.dirty', detail: '.env' }, 'a file git ignores');
  assert.equal(readFileSync(path.join(site, '.env'), 'utf8'), 'SECRET=mine\n');
  rmSync(path.join(site, '.env'));
  run(copy.path, 'reset', '-q', '--hard', 'main');
  // The same name in other case is the file git takes away itself.
  run(copy.path, 'mv', 'a.txt', 'A.txt');
  run(copy.path, 'commit', '-q', '-m', 'refactor: a name');
  await bring(service, copy, 'main');
  run(copy.path, 'mv', 'A.txt', 'a.txt');
  run(copy.path, 'commit', '-q', '-m', 'refactor: and back');
  await bring(service, copy, 'main');
  await assert.rejects(bring(service, copy, 'main'), { key: 'error.bring.nothing' });
  // Both moved on, in different files: a merge in the person's name, whatever their settings say of a merge.
  run(site, 'config', 'merge.ff', 'only');
  commit(site, 'b.txt', 'b\n', 'feat: b');
  commit(copy.path, 'c.txt', 'c\n', 'feat: c');
  const hook = path.join(site, '.git/hooks/pre-merge-commit');
  writeFileSync(hook, HOOK, { mode: 0o755 });
  await untouched((e) => e.key === 'error.bring.failed' && e.detail.includes('lint says no'), 'their hook says no');
  rmSync(hook);
  await bring(service, copy, 'main');
  assert.equal(run(site, 'log', '-1', '--format=%an %s').trim(), "Ana Merge branch 'faber/work'");
  assert.ok(['a.txt', 'b.txt', 'c.txt'].every((name) => existsSync(path.join(site, name))));
  commit(copy.path, 'e.txt', 'e\n', 'feat: e');
  await assert.rejects(bring(service, copy, 'next'), { key: 'error.bring.moved', detail: 'main' }, 'the branch they read about is no longer open');
  // The same lines on both sides: said by name before anything is touched.
  commit(site, 'a.txt', 'one\nTWO\nthree\n', 'fix: theirs');
  commit(copy.path, 'a.txt', 'one\n2\nthree\n', 'fix: ours');
  await untouched({ key: 'error.bring.conflict', detail: 'a.txt' }, 'a conflict');
  // A program of the repository's settings for joining files never starts; without it they are a conflict.
  const trap = path.join(home, 'trapped');
  run(site, 'config', 'merge.trap.driver', `echo ran >> "${trap.replaceAll('\\', '/')}"`);
  put(path.join(site, '.git/info/attributes'), '* merge=trap\n');
  await untouched({ key: 'error.bring.conflict', detail: 'a.txt' }, 'a program for joining files');
  assert.ok(!existsSync(trap));
  run(site, 'config', 'filter.trap.clean', 'cat');
  put(path.join(site, '.git/info/attributes'), 'd.txt filter=trap\n');
  run(copy.path, 'reset', '-q', '--hard', 'main');
  commit(copy.path, 'd.txt', 'd\n', 'feat: d');
  await untouched({ key: 'error.bring.filter', detail: 'd.txt' }, 'a program files pass through');
  run(site, 'checkout', '-q', '--detach');
  assert.equal(await toBring(service, copy), null, 'no branch is open there');
}

/** A project received as an archive may hold a submodule whose own settings name a program: listing the files starts none. */
async function staysOutOfSubmodules() {
  const { site, home, run, real } = worldAt('foreign-submodule');
  const inner = path.join(site, 'inner');
  put(path.join(inner, 'f.txt'), 'a\n');
  put(path.join(inner, '.gitattributes'), '*.txt filter=trap\n');
  run(inner, 'init', '-q');
  run(inner, 'add', '-A');
  run(inner, 'commit', '-q', '-m', 'inner');
  run(site, 'add', 'inner');
  run(site, 'commit', '-q', '-m', 'with a submodule');
  const trap = path.join(home, 'trapped');
  run(inner, 'config', 'filter.trap.clean', `sh -c 'echo ran >> "${trap.replaceAll('\\', '/')}"; cat'`);
  // The same size, so that only the content can say whether it changed.
  put(path.join(inner, 'f.txt'), 'b\n');
  put(path.join(site, 'a.txt'), 'new\n');
  assert.deepEqual(await pending(serviceIn(real), { path: site, branch: 'main', root: site }), ['a.txt']);
  assert.ok(!existsSync(trap), 'a program of the submodule’s settings never starts');
  run(site, 'status');
  assert.ok(existsSync(trap), 'the trap works: a plain git status springs it');
}

/** Differences from the first engine, each a save that did not do what the person's own `git commit` does. */
async function savesAsThePersonWould() {
  const { site, home, run, real } = worldAt('person');
  const service = serviceIn(real);
  const copy = { path: site, branch: 'main', root: site };
  const slash = (file) => file.replaceAll('\\', '/');
  // Their hook looks for its files by a pattern, and may ask for a password or fetch.
  const hook = path.join(site, '.git/hooks/pre-commit');
  writeFileSync(hook, `#!/bin/sh\ngit diff --cached --name-only -- '*.txt' > '${slash(path.join(home, 'seen'))}'\ngit config --show-scope --get-regexp '^(credential|protocol)' | grep ^command > '${slash(path.join(home, 'network'))}'\nexit 0\n`, { mode: 0o755 });
  // Their own filter, from their own settings, and what they ignore everywhere.
  run(home, 'config', '--global', 'filter.mark.clean', 'sed s/new/marked/');
  put(path.join(home, '.config/git/ignore'), '*.swp\n');
  put(path.join(site, '.git/info/attributes'), 'a.txt filter=mark\n');
  for (const name of ['a.txt', '[b].txt', 'b.txt', 'draft.swp']) put(path.join(site, name), 'new\n');
  assert.deepEqual(await pending(service, copy), ['[b].txt', 'a.txt', 'b.txt'], 'what they ignore everywhere is not offered');
  await save(service, copy, ['a.txt', '[b].txt'], 'feat: two');
  assert.equal(run(site, 'show', '--name-only', '--format=', 'HEAD').trim(), '[b].txt\na.txt', 'a name is never a pattern');
  assert.equal(readFileSync(path.join(home, 'seen'), 'utf8').trim(), '[b].txt\na.txt', 'the hook sees the files');
  assert.equal(readFileSync(path.join(home, 'network'), 'utf8'), '');
  assert.equal(run(site, 'show', 'HEAD:a.txt'), 'marked\n', 'their filter ran');
  // Which files go through it may be said in their own list for every repository; one of the repository's named there is refused.
  put(path.join(home, '.config/git/attributes'), 'secret.txt filter=mark\nvault.txt filter=vault\n');
  for (const name of ['secret.txt', 'vault.txt']) put(path.join(site, name), 'new\n');
  await save(service, copy, ['secret.txt'], 'feat: secret');
  assert.equal(run(site, 'show', 'HEAD:secret.txt'), 'marked\n', 'and never in clear');
  run(site, 'config', 'filter.vault.clean', 'cat');
  await assert.rejects(save(service, copy, ['vault.txt'], 'feat: vault'), { key: 'error.commit.filter', detail: 'vault.txt' });
  // So is one of a list they keep elsewhere: under XDG_CONFIG_HOME, or where a path read from the project's folder leads.
  put(path.join(home, 'xdg/git/attributes'), 'cellar.txt filter=vault\n');
  put(path.join(home, 'lists/attributes'), 'attic.txt filter=vault\n');
  const refusedByName = async (name) => {
    put(path.join(site, name), 'new\n');
    await assert.rejects(save(service, copy, [name], 'feat: vault'), { key: 'error.commit.filter', detail: name });
    rmSync(path.join(site, name));
  };
  process.env.XDG_CONFIG_HOME = path.join(home, 'xdg');
  await refusedByName('cellar.txt').finally(() => delete process.env.XDG_CONFIG_HOME);
  run(home, 'config', '--global', 'core.attributesFile', '../home/lists/attributes');
  await refusedByName('attic.txt');
  run(home, 'config', '--global', '--unset', 'core.attributesFile');
  rmSync(path.join(site, 'vault.txt'));
  run(site, 'reset', '-q', '--soft', 'HEAD~1');
  run(site, 'rm', '-q', '--cached', 'secret.txt');
  rmSync(path.join(site, 'secret.txt'));
  // Taken out of git and left on the disk: that staging stays theirs.
  run(site, 'rm', '-q', '--cached', 'README.md');
  await assert.rejects(save(service, copy, ['README.md'], 'feat: x'), { key: 'error.commit.partial' });
  assert.match(run(site, 'status', '--porcelain'), /^D {2}README\.md$/m);
  // A signed commit in the log, and settings that name a program to check it.
  const trap = path.join(home, 'verified');
  writeFileSync(path.join(home, 'gpg.sh'), `#!/bin/sh\necho ran >> '${slash(trap)}'\n`, { mode: 0o755 });
  const raw = run(site, 'cat-file', 'commit', 'HEAD').replace('\n\n', '\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n x\n -----END PGP SIGNATURE-----\n\n');
  writeFileSync(path.join(home, 'commit'), raw);
  run(site, 'update-ref', 'HEAD', run(site, 'hash-object', '-t', 'commit', '-w', path.join(home, 'commit')).trim());
  run(site, 'config', 'gpg.program', slash(path.join(home, 'gpg.sh')));
  run(site, 'config', 'log.showSignature', 'true');
  assert.match((await draftInput(service, copy, ['b.txt'])).recent, /^feat: two\nfirst$/);
  assert.ok(!existsSync(trap), 'reading the last subjects starts nothing');
  // On no branch, a save would be lost at the next checkout.
  run(site, 'checkout', '-q', '--detach');
  await assert.rejects(save(service, copy, ['b.txt'], 'feat: b'), { key: 'error.commit.branch' });
  // Settings with a space in a name, or about hooks in general, stop nothing.
  run(site, 'config', 'filter.my crypt.clean', 'false');
  run(site, 'config', 'hook.jobs', '2');
  assert.ok((await pending(service, copy)).includes('b.txt'));
}

async function seesAnInterruptedMerge() {
  const { site, home, real, run } = worldAt('recovery');
  const service = serviceIn(real);
  const [scope, file] = ['app[1]', 'ação.txt'];
  const copy = { path: path.join(real, 'copy'), branch: 'faber/recovery', root: site, sub: scope };
  const commit = (root, text) => {
    put(path.join(root, scope, file), `${text}\n`);
    put(path.join(root, 'outside-scope.txt'), `${text}\n`);
    run(root, 'add', '--all');
    run(root, 'commit', '-q', '-m', text);
  };
  const read = () => recoverySnapshot(service, copy);
  commit(site, 'common');
  run(site, 'worktree', 'add', '-q', '-b', copy.branch, copy.path);
  put(path.join(copy.path, 'outside.txt'), 'out of scope');
  assert.equal((await read()).state, 'clean');
  rmSync(path.join(copy.path, 'outside.txt'));
  commit(copy.path, 'copy version');
  commit(site, 'main version');
  const { state, conflicts, ...rest } = { state: 'changed', conflicts: [`${scope}/${file}`] };
  assert.deepEqual(rest, {});
  assert.throws(() => run(copy.path, 'merge', '--no-edit', 'main'));
  const merge = await read();
  assert.deepEqual([merge.state, merge.conflicts, merge.mergeInProgress, merge.rebaseInProgress, merge.scope, merge.conflictsIncomplete], [state, conflicts, true, false, scope, true]);
  run(copy.path, 'merge', '--abort');
  assert.throws(() => git(home, copy.path, 'rebase', 'main'));
  const rebase = await read();
  assert.deepEqual([rebase.state, rebase.conflicts, rebase.mergeInProgress, rebase.rebaseInProgress], [state, conflicts, false, true]);
  run(copy.path, 'rebase', '--abort');
  assert.equal((await read()).state, 'clean');
}

async function keepsWhatOnlyACopyHas() {
  const { site, data, real, run } = worldAt('copy');
  const service = serviceIn(real);
  const makeIt = (id, more = {}) => make(service, { folder: path.join(site, 'src'), data, id, branch: `faber/work-${id}`, ...more });
  const copy = await makeIt('one');
  assert.deepEqual(copy, { path: path.join(data, 'copies', 'one'), branch: 'faber/work-one', root: site.replaceAll('\\', '/'), sub: 'src', base: 'refs/heads/main' });
  assert.deepEqual(await makeIt('one'), copy, 'one that is there is used as it is');
  assert.equal(await goes(service, copy), true, 'nothing was done in it');
  // Only here: a new file, then a commit on its own branch, then one on no branch.
  put(path.join(copy.path, 'src/new.js'), 'new\n');
  assert.equal(await goes(service, copy), false);
  assert.deepEqual((await unsaved(service, copy)).changed, ['src/new.js']);
  run(copy.path, 'add', '-A');
  run(copy.path, 'commit', '-q', '-m', 'only here');
  const branched = await makeIt('two', { from: copy.branch });
  assert.ok(existsSync(path.join(branched.path, 'src/new.js')), 'a branched conversation starts from the work of its source');
  await remove(service, data, 'two', branched);
  assert.equal(await goes(service, copy), false);
  run(copy.path, 'checkout', '-q', '--detach');
  put(path.join(copy.path, 'src/loose.js'), 'loose\n');
  run(copy.path, 'add', '-A');
  run(copy.path, 'commit', '-q', '-m', 'on no branch');
  assert.equal(await goes(service, copy), false);
  run(copy.path, 'checkout', '-q', copy.branch);
  // Merged into the person's branch: it may go. A squash brings the same files under another commit.
  run(site, 'merge', '-q', '--squash', copy.branch);
  run(site, 'commit', '-q', '-m', 'squashed');
  assert.equal(await goes(service, copy), true);
  // What others did to those files afterwards decides whether it is still landed.
  run(site, 'tag', 'squashed');
  const others = (words) => {
    put(path.join(site, 'src/new.js'), words);
    run(site, 'add', '-A');
    run(site, 'commit', '-q', '-m', words.trim());
  };
  others('somebody went on from it\n');
  assert.equal(await goes(service, copy), true, 'work that landed and was changed since is still not only here');
  run(site, 'revert', '--no-edit', 'HEAD', 'HEAD~1');
  assert.equal(await goes(service, copy), false, 'work that was taken back is for its author to land again');
  others('somebody began anew\n');
  assert.equal(await goes(service, copy), false, 'also once others changed its files after that');
  run(site, 'reset', '-q', '--hard', 'squashed');
  const words = readFileSync(path.join(site, 'src/new.js'), 'utf8');
  others(`${words}${'\n'.repeat(9)}more\n`);
  run(site, 'commit', '-q', '--allow-empty', '-m', `Revert "squashed"`, '-m', `This reverts commit ${run(site, 'rev-parse', 'squashed').trim()}.`);
  assert.equal(await goes(service, copy), false, 'a revert that names the commit is enough');
  run(site, 'config', 'log.diffMerges', 'off');
  run(site, 'reset', '-q', '--hard', 'squashed~1');
  run(site, 'merge', '-q', '--no-ff', '-s', 'ours', '-m', 'left out', 'squashed');
  others('another way\n');
  assert.equal(await goes(service, copy), false, 'a merge that left the work out did not land it');
  run(site, 'reset', '-q', '--hard', 'squashed');
  run(site, 'tag', '-d', 'squashed');
  run(site, 'config', '--unset', 'log.diffMerges');
  assert.equal(await goes(service, copy), true);
  put(path.join(copy.path, 'build-notes/mine.txt'), 'ignored, and nowhere else\n');
  assert.equal(await goes(service, copy), false, 'an ignored file that is nobody else’s keeps it');
  rmSync(path.join(copy.path, 'build-notes'), { recursive: true });
  // Room is made of what git ignores and a build makes again, and of nothing else. The first engine never freed any: its
  // `check-ignore` refused the literal paths every call asks for.
  const files = {
    'target/out.bin': false, 'node_modules/pkg/index.js': false, 'dist/page.html': true, 'build-notes/mine.txt': true, 'src/target/deep.bin': true, '.env': true, 'src/price.js': true,
  };
  for (const name of Object.keys(files)) if (name !== 'src/price.js') put(path.join(copy.path, name), 'x');
  const clean = (idle) => cleanup(service, { data, id: 'one', copy, idle, wait: 7 * 86_400_000, running: false, whileIdle: (act) => act() });
  assert.deepEqual(await clean(6 * 86_400_000), []);
  assert.deepEqual(await clean(9 * 86_400_000), ['target', 'node_modules'], '`dist` is not ignored here');
  assert.deepEqual(Object.fromEntries(Object.keys(files).map((name) => [name, existsSync(path.join(copy.path, name))])), files);
  // An ignored `dist` that is the checkout of the published pages, with a commit of its own.
  put(path.join(site, '.git/info/exclude'), 'dist/\n');
  rmSync(path.join(copy.path, 'dist'), { recursive: true });
  run(site, 'worktree', 'add', '-q', '--detach', path.join(copy.path, 'dist'));
  assert.deepEqual(await clean(9 * 86_400_000), []);
  assert.ok(existsSync(path.join(copy.path, 'dist/.git')));
  run(site, 'worktree', 'remove', '--force', path.join(copy.path, 'dist'));
  // An ignored file nothing makes again stops it to the last moment.
  await assert.rejects(setAside(data, 'one', copy).finish(service), { key: 'error.copy.busy' });
  run(copy.path, 'clean', '-fdxq');
  await setAside(data, 'one', copy).finish(service);
  assert.ok(!existsSync(copy.path));
  assert.equal(run(site, 'for-each-ref', '--format=%(refname)').trim(), 'refs/heads/main');
  assert.deepEqual(run(site, 'worktree', 'list', '--porcelain').match(/^worktree /gm)?.length, 1);
  assert.equal(await tidy(service, [site], () => true), 1, 'git’s own housekeeping runs');
  assert.equal(run(site, 'status', '--porcelain'), '', 'the person’s checkout never moved');
}

/** A difference from the first engine: there both branches went, and with them the only place of the work. */
async function keepsTheWorkOfRelatedCopies() {
  const w = worldAt('related');
  const first = w.past('first', 'faber/first-firs');
  put(path.join(first.path, 'src/price.js'), 'export const price = 5;\n');
  w.run(first.path, 'commit', '-q', '-am', 'only in the two copies');
  const second = w.past('second', 'faber/second-seco');
  w.run(second.path, 'reset', '-q', '--hard', first.branch);
  const { s, port } = here(w);
  for (const id of ['first', 'second']) s.records.set(id, JSON.parse(readFileSync(path.join(w.data, 'conversations', `${id}.json`), 'utf8')));
  const release = await port.release('first', false);
  assert.ok(release.stands(), 'the second one holds the work');
  s.records.delete('first');
  // A folder with node_modules takes seconds: its branch is still there when the second deletion looks.
  const asks = () => assert.rejects(port.release('second', false), { key: 'error.copy.unsaved' }, 'the first one is going: its branch keeps nothing');
  await asks();
  release.drop();
  await asks();
  await until(() => !w.run(w.site, 'for-each-ref').includes(first.branch), 'the first branch to go');
  await asks();
  assert.equal(w.run(w.site, 'log', '-1', '--format=%s', second.branch).trim(), 'only in the two copies');
}

/** A difference from the first engine: it takes the folder as it is, and the next save would commit every file as deleted. */
async function makesACutCopyAgain() {
  const { site, data, real, run } = worldAt('cut');
  const service = serviceIn(real);
  const plan = { folder: site, data, id: 'cut', branch: 'faber/work-cut' };
  const copy = await make(service, plan);
  // What git leaves when it is ended half way: some files, a lock, no index, and the work tree locked.
  const own = path.join(site, '.git/worktrees/cut');
  renameSync(path.join(own, 'index'), path.join(own, 'index.lock'));
  put(path.join(own, 'locked'), 'initializing');
  rmSync(path.join(copy.path, 'src'), { recursive: true });
  assert.deepEqual(await make(service, plan), copy);
  assert.equal(run(copy.path, 'status', '--porcelain'), '', 'every file is there');
  assert.ok(existsSync(path.join(copy.path, 'src/price.js')));
  // One cut short and never made again goes whole, with its branch.
  renameSync(path.join(own, 'index'), path.join(own, 'index.lock'));
  put(path.join(own, 'locked'), 'initializing');
  await remove(service, data, 'cut', copy);
  assert.equal(run(site, 'for-each-ref', '--format=%(refname)').trim(), 'refs/heads/main');
  assert.equal(run(site, 'worktree', 'list').trim().split('\n').length, 1);
}

/** A difference from the first engine: its `worktree prune` forgot every work tree whose folder was missing just then. */
async function leavesTheirWorkTreesAlone() {
  const { site, data, real, run } = worldAt('away');
  const service = serviceIn(real);
  const [theirs, away] = [path.join(real, 'usb'), path.join(real, 'unplugged')];
  run(site, 'worktree', 'add', '-q', '--detach', theirs);
  put(path.join(theirs, 'staged.txt'), 'staged\n');
  run(theirs, 'add', '-A');
  renameSync(theirs, away);
  const plan = { folder: site, data, id: 'one', branch: 'faber/work-one' };
  const copy = await make(service, plan);
  await remove(service, data, 'one', copy);
  // The folder deleted by hand: the copy is made again where it was.
  rmSync((await make(service, plan)).path, { recursive: true });
  await setAside(data, 'one', await make(service, plan)).finish(service);
  renameSync(away, theirs);
  assert.equal(run(theirs, 'status', '--porcelain'), 'A  staged.txt\n', 'the drive is back, and so is what was staged');
  // The data folder moved: the old place of a branch does not hold it.
  const before = await make(service, plan);
  const moved = path.join(real, 'moved');
  renameSync(data, moved);
  const again = await make(service, { ...plan, data: moved });
  assert.notEqual(again.path, before.path);
}

/** Differences from the first engine: each of these was work a sweep or a deletion took without a question. */
async function keepsWhatIsHardToSee() {
  const { site, data, real, run } = worldAt('hidden');
  const service = serviceIn(real);
  let count = 0;
  const makeOne = () => make(service, { folder: site, data, id: `c${++count}`, branch: `faber/work-c${count}` });
  const commit = (root, name) => {
    put(path.join(root, name), `${name}\n`);
    run(root, 'add', '-A');
    run(root, 'commit', '-q', '-m', name);
  };
  // A file `status` was told never to name.
  for (const mark of ['--skip-worktree', '--assume-unchanged']) {
    const copy = await makeOne();
    run(copy.path, 'update-index', mark, 'src/price.js');
    put(path.join(copy.path, 'src/price.js'), 'export const price = 9;\n');
    assert.equal(run(copy.path, 'status', '--porcelain'), '');
    assert.deepEqual([await goes(service, copy), (await unsaved(service, copy)).changed], [false, ['src/price.js']], mark);
  }
  // Work that was undone, but is still in the log of this branch alone.
  const undone = await makeOne();
  commit(undone.path, 'idea.txt');
  run(undone.path, 'revert', '--no-edit', 'HEAD');
  assert.equal(await goes(service, undone), false);
  // The folder deleted by hand while on a commit of no branch.
  const loose = await makeOne();
  run(loose.path, 'checkout', '-q', '--detach');
  commit(loose.path, 'loose.txt');
  rmSync(loose.path, { recursive: true });
  assert.equal((await unsaved(service, loose)).other, true);
  // HEAD at saved work, and more of it on the branch.
  const elsewhere = await makeOne();
  commit(elsewhere.path, 'more.txt');
  run(elsewhere.path, 'checkout', '-q', '--detach', 'main');
  assert.equal((await unsaved(service, elsewhere)).other, true);
  // A file saved between the last look and the folder going away: the copy is back, whole, and git still knows it.
  const late = await makeOne();
  // As old as git waits for before it writes down that a work tree moved.
  const place = path.join(site, `.git/worktrees/c${count}/gitdir`);
  utimesSync(place, new Date(0), new Date(0));
  assert.equal(await goes(service, late), true);
  put(path.join(late.path, 'late.txt'), 'late\n');
  await assert.rejects(setAside(data, `c${count}`, late).finish(service), { key: 'error.copy.busy' });
  assert.equal(run(late.path, 'status', '--porcelain'), '?? late.txt\n');
  assert.deepEqual(await make(service, { folder: site, data, id: `c${count}`, branch: late.branch }), late);
  rmSync(path.join(late.path, 'late.txt'));
  await setAside(data, `c${count}`, late).finish(service);
  assert.ok(!run(site, 'for-each-ref').includes(late.branch) && !existsSync(place), 'and it goes once nothing is in it');
  // A commit that reaches the branch while the folder is being deleted.
  const raced = await makeOne();
  const slow = { ...service, execute: async (call) => {
    if (call.args.includes('list')) run(site, 'update-ref', `refs/heads/${raced.branch}`, run(site, 'commit-tree', '-p', 'main', '-m', 'late', 'main^{tree}').trim());
    return service.execute(call);
  } };
  await remove(slow, data, `c${count}`, raced);
  assert.equal(run(site, 'log', '-1', '--format=%s', raced.branch).trim(), 'late');
  // Faber ended right after the copy was set aside to go: the next one starts from where the person is now.
  const cut = await makeOne();
  renameSync(cut.path, path.join(data, 'copies', `.gone-c${count}`));
  commit(site, 'news.txt');
  const again = await make(service, { folder: site, data, id: `c${count}`, branch: cut.branch });
  assert.ok(existsSync(path.join(again.path, 'news.txt')));
  assert.deepEqual(await found(service, data, () => true), Array.from({ length: count }, (_, i) => `c${i + 1}`).filter((id) => existsSync(path.join(data, 'copies', id))));
  assert.equal(run(again.path, 'status', '--porcelain'), '');
}

/** A difference from the first engine: whatever git did not say read as "no repository", and the AI worked in the folder. */
async function knowsSilenceFromNo() {
  const w = worldAt('silence');
  const { site, data, real, run } = w;
  const service = serviceIn(real);
  const plan = (folder) => ({ folder, data, id: 'one', branch: 'faber/work-one' });
  const plain = path.join(real, 'plain');
  mkdirSync(plain);
  assert.equal(await make(service, plan(plain)), null, 'no repository: it works in the folder');
  run(plain, 'init', '-q');
  assert.equal(await make(service, plan(plain)), null, 'no commit yet');
  mkdirSync(path.join(site, 'untracked'));
  assert.equal(await make(service, plan(path.join(site, 'untracked'))), null, 'not in the repository');
  put(path.join(plain, '.git/HEAD'), 'broken\n');
  await assert.rejects(make(service, plan(plain)), { key: 'error.copy.failed' }, 'a repository git does not read');
  run(site, 'config', 'filter.a=b.clean', 'cat');
  await assert.rejects(make(service, plan(site)), { key: 'error.copy.failed' }, 'a setting Faber does not take');
}

/** Differences from the first engine, which took both for merged and deleted their branches in a sweep. */
async function comparesByItself() {
  const w = worldAt('compare');
  const { site, home, run } = w;
  const service = serviceIn(w.real);
  const [one, two] = ['1', '2'].map((digit) => digit.repeat(40));
  put(path.join(site, '.gitmodules'), '[submodule "lib"]\n\tpath = lib\n\turl = ./lib\n\tignore = all\n');
  mkdirSync(path.join(site, 'lib'));
  run(site, 'add', '.gitmodules');
  run(site, 'update-index', '--add', '--cacheinfo', `160000,${one},lib`);
  run(site, 'commit', '-q', '-m', 'a submodule');
  const moved = w.past('moved', 'faber/moved-move', false);
  run(moved.path, 'update-index', '--cacheinfo', `160000,${two},lib`);
  run(moved.path, 'commit', '-q', '-m', 'the submodule moves');
  assert.equal(await goes(service, moved), false, 'only the submodule moved, and only there');
  const trap = path.join(home, 'compared');
  run(site, 'config', 'diff.trap.command', `echo ran >> '${trap.replaceAll('\\', '/')}'; true`);
  run(site, 'config', 'diff.trap.trustExitCode', 'true');
  put(path.join(site, '.git/info/attributes'), '*.js diff=trap\n');
  const dearer = w.past('dearer', 'faber/dearer-dear', false);
  put(path.join(dearer.path, 'src/price.js'), 'export const price = 5;\n');
  run(dearer.path, 'commit', '-q', '-am', 'dearer');
  assert.equal(await goes(service, dearer), false, 'the program of the repository has no say');
  assert.ok(!existsSync(trap), 'and never starts');
}

/** A difference from the first engine: it deleted the only place of the commit the project's branch points at. */
async function keepsWhatASubmoduleHolds() {
  const w = worldAt('submodule');
  const { site, real, run } = w;
  const service = serviceIn(real);
  const [lib, work] = [path.join(real, 'lib.git'), path.join(real, 'lib')];
  const local = ['-c', 'protocol.file.allow=always'];
  run(real, 'init', '-q', work);
  put(path.join(work, 'lib.js'), '1\n');
  run(work, 'add', '-A');
  run(work, 'commit', '-q', '-m', 'lib');
  run(real, ...local, 'clone', '-q', '--bare', work, lib);
  run(site, ...local, 'submodule', '--quiet', 'add', lib, 'vendor/lib');
  run(site, 'commit', '-q', '-m', 'with lib');
  const copy = w.past('sub', 'faber/sub-subs', false);
  assert.deepEqual([await goes(service, copy), (await unsaved(service, copy)).other], [true, false], 'one not brought in holds nothing');
  run(copy.path, ...local, 'submodule', '--quiet', 'update', '--init');
  const inside = path.join(copy.path, 'vendor/lib');
  assert.deepEqual([await goes(service, copy), (await unsaved(service, copy)).other], [true, false], 'all of it is on its remote');
  put(path.join(inside, 'lib.js'), '2\n');
  run(inside, 'commit', '-q', '-am', 'only in the submodule');
  run(copy.path, 'commit', '-q', '-am', 'lib moves');
  run(site, 'merge', '-q', copy.branch);
  assert.deepEqual([await goes(service, copy), (await unsaved(service, copy)).other], [false, true], 'merged, but never pushed');
  run(inside, ...local, 'push', '-q', 'origin', 'HEAD:refs/heads/more');
  assert.deepEqual([await goes(service, copy), (await unsaved(service, copy)).other], [true, false]);
  await setAside(w.data, 'sub', copy).finish(service);
  assert.ok(!existsSync(copy.path));
}

// ---- Steps compared with the first engine ----

const COPIED = 'copied';
const readsAndSaves = () => both('files', {}, (w) => {
  const copy = w.past(COPIED, 'faber/dearer-copi');
  put(path.join(copy.path, 'src/price.js'), 'export const price = (loaves) => loaves * 5;\r\n');
  for (const [name, text] of [['new file.txt', 'new\n'], ['pão.txt', 'pão\n'], ['logo.png', 'PNG\0\x01'], ['long.txt', 'line\n'.repeat(9000)], ['target/out.bin', 'x']]) put(path.join(copy.path, name), text);
  rmSync(path.join(copy.path, 'README.md'));
  put(path.join(w.site, 'index.html'), 'the person’s own change\n');
}, async (w, engine) => {
  const answers = [];
  const ask = async (command, args = {}) => void answers.push([command, args, await engine.call(command, { id: COPIED, ...args })]);
  const commit = (paths, message) => ask('commit_local', { paths, message });
  await ask('changes');
  for (const file of ['src/price.js', 'new file.txt', 'pão.txt', 'README.md', 'logo.png', 'long.txt', 'test/price.test.js', '..\\x', '.env', 'target/out.bin']) await ask('change_patch', { path: file });
  await ask('commit_files');
  await commit([], 'nothing');
  await commit(['src/price.js'], '  ');
  await commit(['index.html'], 'not changed there');
  const hook = path.join(w.site, '.git/hooks/pre-commit');
  writeFileSync(hook, HOOK, { mode: 0o755 });
  await commit(['src/price.js', 'pão.txt'], 'feat: dearer bread');
  answers.push(['after the hook', w.run(path.join(w.data, 'copies', COPIED), 'status', '--porcelain=v1', '-z')]);
  rmSync(hook);
  await commit(['src/price.js', 'README.md', 'pão.txt'], 'feat: dearer bread\n\nFlour costs more.');
  await ask('commit_files');
  await ask('changes');
  await ask('change_patch', { path: 'src/price.js' });
  answers.push(['saved', stateOf(w)]);
  await ask('remove');
  assert.ok(existsSync(path.join(w.data, 'copies', COPIED)), 'the refused deletion took nothing');
  await ask('remove', { discard: true });
  await until(() => !existsSync(path.join(w.data, 'copies', COPIED)) && !w.run(w.site, 'for-each-ref').includes('dearer'), 'the copy and its branch to go');
  return answers;
});

/** The first engine sweeps once as it starts. What stays is as telling as what goes. */
const sweeps = () => both('sweep', {}, (w) => {
  w.past('merged', 'faber/merged-merg');
  const work = w.past('work', 'faber/work-work');
  put(path.join(work.path, 'src/price.js'), 'export const price = 5;\n');
  w.run(work.path, 'commit', '-q', '-am', 'only here');
  put(path.join(work.path, 'target/out.bin'), 'x'.repeat(1000));
  put(path.join(w.past('dirty', 'faber/dirty-dirt').path, 'new.txt'), 'not saved\n');
  put(path.join(w.past('kept', 'faber/kept-kept').path, 'build-notes/mine.txt'), 'ignored, and nowhere else\n');
  const loose = w.past('loose', 'faber/loose-loos');
  w.run(loose.path, 'checkout', '-q', '--detach');
  put(path.join(loose.path, 'loose.txt'), 'x\n');
  w.run(loose.path, 'add', '-A');
  w.run(loose.path, 'commit', '-q', '-m', 'on no branch');
  w.past('orphan', 'faber/orphan-orph', false);
  // Compared apart, below: the first engine deletes one whose conversation has no file, whatever it holds.
  if (w.real.endsWith('-ts')) put(path.join(w.past('lost', 'faber/lost-lost', false).path, 'new.txt'), 'not saved\n');
  put(path.join(w.data, 'copies/theirs/notes.txt'), 'nobody knows whose\n');
}, async (w, engine) => {
  await engine.sweep();
  const there = (...names) => existsSync(path.join(w.data, 'copies', ...names));
  await until(() => !there('merged') && !there('orphan') && !w.run(w.site, 'for-each-ref').includes('merged-merg'), 'the sweep to end');
  await new Promise((soon) => setTimeout(soon, 1500));
  if (w.real.endsWith('-ts')) {
    assert.ok(there('lost', 'new.txt'), 'a conversation file that was lost deletes no work');
    w.run(w.site, 'worktree', 'remove', '--force', path.join(w.data, 'copies/lost'));
    w.run(w.site, 'branch', '-qD', 'faber/lost-lost');
  }
  const left = Object.fromEntries(['merged', 'work', 'dirty', 'kept', 'loose', 'orphan', 'theirs'].map((id) => [id, there(id)]));
  left.workTarget = there('work', 'target');
  assert.deepEqual(left, { merged: false, work: true, dirty: true, kept: true, loose: true, orphan: false, theirs: true, workTarget: true });
  return left;
});

/** The copy a first message makes. The first engine gave the conversation its id, which names the branch. */
async function firstMessage() {
  const mine = worldAt('first-ts', { separateCopies: true });
  const { id, answers, state } = GOLDEN.first;
  const { s, port } = here(mine);
  const record = conversation(s, id, { title: '', projectId: 'bakery' });
  record.messages[0].text = 'Fix the price of açaí bread, please';
  const made = await port.ready(id, record.messages[1].id);
  rest(record);
  assert.deepEqual(placed(mine.real, made), answers);
  assert.deepEqual(stateOf(mine), state);
}

/** A conversation's work is told from the commits of others, which its copy brought from the remote past the local branch. */
async function countsOnlyItsOwn() {
  const w = worldAt('own');
  const remote = path.join(w.real, 'remote.git');
  w.run(w.site, 'init', '-q', '--bare', remote);
  w.run(w.site, 'remote', 'add', 'origin', remote);
  const copy = w.past('own', 'faber/own', false);
  const commit = (file) => { put(path.join(copy.path, file), file); w.run(copy.path, 'add', '-A'); w.run(copy.path, 'commit', '-q', '-m', file); };
  const names = async () => (await changed(serviceIn(w.real), copy.path, copy.base))?.files.map(([name]) => name);
  commit('theirs.txt');
  assert.deepEqual(await names(), ['theirs.txt'], 'with no remote branch, the local one says it');
  w.run(copy.path, 'push', '-q', 'origin', 'HEAD:refs/heads/main');
  w.run(copy.path, 'fetch', '-q', 'origin');
  commit('mine.txt');
  assert.deepEqual(await names(), ['mine.txt'], 'the local main stands behind');
}

clear();
try {
  await step('a copy past the local branch counts only its own work', countsOnlyItsOwn);
  await step('a commit takes only the chosen files, after the repository’s own hook', savesOnlyTheChosen);
  await step('the work a conversation saved is brought into the folder, or nothing there changes', bringsIntoTheFolder);
  await step('the list of files to save starts nothing of a submodule’s', staysOutOfSubmodules);
  await step('a save does what the person’s own git would', savesAsThePersonWould);
  await step('an interrupted merge and rebase are seen in a linked worktree', seesAnInterruptedMerge);
  await step('a copy goes only when nothing is found in it alone', keepsWhatOnlyACopyHas);
  await step('two related copies deleted in a row never lose their work', keepsTheWorkOfRelatedCopies);
  await step('a copy git was ended in the middle of is made again, or goes whole', makesACutCopyAgain);
  await step('a work tree of theirs on a drive that is away stays theirs', leavesTheirWorkTreesAlone);
  await step('work that is hard to see keeps the copy', keepsWhatIsHardToSee);
  await step('git’s silence never sends the agent to the project’s own folder', knowsSilenceFromNo);
  await step('what is merged is decided by git alone', comparesByItself);
  await step('commits only a submodule has keep the copy', keepsWhatASubmoduleHolds);
  await step('the Changes tab, the commit box and a deletion', readsAndSaves);
  await step('the sweep', sweeps);
  await step('the copy of a first message', firstMessage);
  console.log(`${done} steps, equal to the first engine where it has a command`);
} finally {
  if (!process.argv.includes('--keep')) clear();
}
