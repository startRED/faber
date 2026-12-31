import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Programs } from '../../../src/contract/ports.ts';
import {
  LOOK_FIELDS, VIEW_FIELDS, ghEnvironment, ghOver, look, merge, privatePath, read, summarize, type Gh, type Reply,
} from '../../../src/projects/project/remote.ts';
import { Fail } from '../../../src/shared/failure.ts';
import { temporaryFolder } from '../temp.ts';

const windows = process.platform === 'win32';
const EVERY_WAY = '{"mergeCommitAllowed": true, "squashMergeAllowed": true, "rebaseMergeAllowed": true}';
const fails = (key: string, detail?: string) => (e: unknown): boolean => e instanceof Fail && e.key === key && (detail === undefined || e.detail === detail);

/** Answers `pr view` with its value and `repo view` with the ways of merging the repository allows. */
const answering = (value: unknown, ways = EVERY_WAY): { gh: Gh; asked: (readonly string[])[] } => {
  const asked: (readonly string[])[] = [];
  return { asked, gh: async (args) => (asked.push(args), { code: 0, stdout: args[0] === 'repo' ? ways : typeof value === 'string' ? value : JSON.stringify(value), stderr: '' }) };
};
const run = (name: string, status: string, conclusion: string | null, more: object = {}) => ({ __typename: 'CheckRun', name, status, conclusion, ...more });
const status = (state: string) => ({ __typename: 'StatusContext', context: 'ci/x', state });

test('a poll asks only for what following needs, and reads the checks', async () => {
  const { gh, asked } = answering({
    number: 93, state: 'OPEN', headRefOid: 'a'.repeat(40), mergeable: 'CONFLICTING',
    statusCheckRollup: [
      run('gate', 'COMPLETED', 'FAILURE', { detailsUrl: 'https://github.com/acme/app/actions/runs/7/job/8' }),
      { __typename: 'StatusContext', context: 'queue', state: 'FAILURE', description: 'rust failed\non\twindows', targetUrl: 'javascript:alert(1)' },
      run('lint', 'IN_PROGRESS', null),
    ],
  });
  const seen = await look(gh, 'acme/app', 93);
  assert.deepEqual(asked[0], ['pr', 'view', '93', '--repo', 'acme/app', '--json', LOOK_FIELDS]);
  assert.ok(['comments', 'body', 'reviews', 'commits'].every((field) => !LOOK_FIELDS.split(',').includes(field)));
  assert.deepEqual([seen.state, seen.conflict, seen.ci.state, seen.ci.total], ['open', true, 'failing', 3]);
  assert.deepEqual(seen.failures, [{ name: 'gate', link: 'https://github.com/acme/app/actions/runs/7/job/8' }, { name: 'queue', said: 'rust failed on windows' }]);
  await read(gh, 'acme/app', 93);
  assert.equal(asked[1]?.at(-1), VIEW_FIELDS);
  assert.equal(asked.length, 2, 'a pull request with a failed check needs no merge way');
  for (const [repo, number] of [['acme/app --web', 93], ['acme', 93], ['acme/..', 93], ['a/b/c', 93], ['acme/app', 0]] as const) {
    await assert.rejects(look(gh, repo, number), fails('reason.remote.target'));
  }
  assert.equal(asked.length, 2, 'nothing runs for what is not one pull request');
  await assert.rejects(look(gh, 'acme/app', 94), fails('reason.git.command'), 'the answer is about another one');
  await assert.rejects(look(answering('not json').gh, 'acme/app', 93), fails('reason.git.command'));
  await assert.rejects(look(async () => ({ code: 1, stdout: '', stderr: 'x' }), 'acme/app', 93), fails('reason.remote.unreachable'));
  // Signed out, or a sign-in gone stale: the person is told to sign in, never that the network failed.
  await assert.rejects(look(async () => ({ code: 4, stdout: '', stderr: '' }), 'acme/app', 93), fails('reason.remote.ghLoggedOut'));
  await assert.rejects(look(async () => ({ code: 1, stdout: '', stderr: 'HTTP 401: Bad credentials\nTry authenticating with:  gh auth login' }), 'acme/app', 93), fails('reason.remote.ghLoggedOut'));
});

test('checks are read as pending, passing, failing or absent', () => {
  for (const [checks, expected] of [
    [[], 'none'], [[run('a', 'COMPLETED', 'SUCCESS'), run('b', 'COMPLETED', 'SKIPPED')], 'passing'], [[run('a', 'COMPLETED', 'NEUTRAL')], 'passing'],
    [[run('a', 'COMPLETED', 'SUCCESS'), run('b', 'IN_PROGRESS', '')], 'pending'], [[run('a', 'QUEUED', '')], 'pending'],
    [[run('a', 'COMPLETED', 'FAILURE'), run('b', 'IN_PROGRESS', '')], 'failing'], [[run('a', 'COMPLETED', 'CANCELLED')], 'failing'],
    [[status('PENDING')], 'pending'], [[status('EXPECTED')], 'pending'], [[status('SUCCESS')], 'passing'], [[status('ERROR')], 'failing'],
    [[{ __typename: 'SomethingNew', name: 'x' }], 'pending'],
  ] as const) assert.equal(summarize(checks, 'abc').state, expected, JSON.stringify(checks));
  assert.deepEqual(summarize([run('a', 'COMPLETED', 'FAILURE')], 'abc'), { state: 'failing', head: 'abc', failed: ['a'], total: 1 });
});

const OPEN = { number: 412, state: 'OPEN', headRefOid: 'b'.repeat(40) };
const viewOf = (extra: object) => read(answering({ ...OPEN, ...extra }).gh, 'acme/app', 412);

test('the tab reads checks, comments and counts as plain capped text', async () => {
  const view = await viewOf({
    title: 'Login with Google\u0007', headRefName: 'faber/login-google', baseRefName: 'main', isDraft: false, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN',
    commits: [{}, {}], changedFiles: 5, additions: 120, deletions: 34, body: '<script>alert(1)</script>\r\nSecond line',
    statusCheckRollup: [
      run('lint', 'COMPLETED', 'FAILURE', { title: '2 errors', startedAt: '2026-12-01T10:00:00Z', completedAt: '2026-12-01T10:00:42Z', detailsUrl: 'https://github.com/acme/app/runs/1' }),
      run('test', 'COMPLETED', 'SUCCESS', { startedAt: '2026-12-01T10:00:00Z', completedAt: '2026-12-01T10:02:05Z' }),
      run('e2e', 'IN_PROGRESS', null, { startedAt: '2026-12-01T10:00:00Z', completedAt: '0001-01-01T00:00:00Z' }),
    ],
    comments: [{ author: { login: 'ana' }, body: 'Use the shared button.', createdAt: '2026-12-01T10:05:00Z' }, { author: { login: 'bot' }, body: '   ' }],
    reviews: [{ author: { login: 'rui' }, body: 'Looks fine', submittedAt: '2026-12-01T10:01:00Z' }, { author: { login: 'rui' }, body: '' }],
  });
  assert.deepEqual(view, {
    number: 412, title: 'Login with Google', state: 'open', draft: false, head: 'faber/login-google', headOid: 'b'.repeat(40), base: 'main',
    commits: 2, files: 5, additions: 120, deletions: 34, failing: 1,
    checks: [
      { name: 'lint', state: 'failing', seconds: 42, said: '2 errors', link: 'https://github.com/acme/app/runs/1' },
      { name: 'test', state: 'passing', seconds: 125 }, { name: 'e2e', state: 'pending' },
    ],
    comments: [
      { author: 'rui', at: Date.UTC(2026, 11, 1, 10, 1), body: 'Looks fine', review: true },
      { author: 'ana', at: Date.UTC(2026, 11, 1, 10, 5), body: 'Use the shared button.', review: false },
    ],
    body: '<script>alert(1)</script>\nSecond line', blocked: { why: 'failing', checks: ['lint'] },
  });
});

test('missing fields and huge texts still read', async () => {
  const bare = await viewOf({});
  assert.deepEqual([bare.title, bare.head, bare.commits, bare.files, bare.body, bare.checks, bare.comments, bare.blocked], ['', '', 0, 0, '', [], [], { why: 'noChecks' }]);
  const huge = 'x'.repeat(100_000);
  const comments = Array.from({ length: 40 }, (_, i) => ({ author: { login: 'a' }, body: huge, createdAt: `2026-12-01T10:${String(i).padStart(2, '0')}:00Z` }));
  const view = await viewOf({ body: huge, title: huge, comments });
  assert.deepEqual([view.body.length, view.body.at(-1), view.title.length, view.comments.length], [8001, '…', 301, 20]);
  assert.ok(view.comments.every((comment) => comment.body.length === 2001));
  assert.equal(view.comments.at(-1)?.at, Date.UTC(2026, 11, 1, 10, 39), 'only the newest');
});

test('merge opens only with every check green and GitHub saying it merges', async () => {
  const green = [run('test', 'COMPLETED', 'SUCCESS')];
  for (const [extra, why] of [
    [{}, undefined], [{ mergeStateStatus: 'HAS_HOOKS' }, undefined], [{ statusCheckRollup: [] }, 'noChecks'], [{ state: 'MERGED' }, 'ended'], [{ isDraft: true }, 'draft'],
    [{ statusCheckRollup: [run('lint', 'COMPLETED', 'FAILURE'), status('PENDING')] }, 'failing'], [{ statusCheckRollup: [run('e2e', 'QUEUED', null)] }, 'pending'],
    [{ mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' }, 'conflict'], [{ mergeStateStatus: 'BEHIND' }, 'behind'], [{ mergeStateStatus: 'BLOCKED' }, 'held'],
    [{ mergeable: 'UNKNOWN' }, 'unknown'], [{ mergeStateStatus: 'UNSTABLE' }, 'unknown'],
  ] as const) {
    const view = await viewOf({ mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', statusCheckRollup: green, ...extra });
    assert.equal(view.blocked?.why, why, JSON.stringify(extra));
  }
});

test('the way of merging is one the repository allows: merge, then squash, then rebase', async () => {
  const value = { ...OPEN, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', statusCheckRollup: [run('t', 'COMPLETED', 'SUCCESS')] };
  for (const [ways, method, why] of [
    [EVERY_WAY, 'merge', undefined], ['{"mergeCommitAllowed": false, "squashMergeAllowed": true, "rebaseMergeAllowed": true}', 'squash', undefined],
    ['{"rebaseMergeAllowed": true}', 'rebase', undefined], ['{"mergeCommitAllowed": false}', undefined, 'noMethod'], ['not json', undefined, 'methodUnread'],
  ] as const) {
    const { gh, asked } = answering(value, ways);
    const view = await read(gh, 'acme/app', 412);
    assert.deepEqual([view.method, view.blocked?.why], [method, why], ways);
    assert.deepEqual(asked[1], ['repo', 'view', 'acme/app', '--json', 'mergeCommitAllowed,squashMergeAllowed,rebaseMergeAllowed']);
  }
});

test('a merge is the way chosen of the commit seen, and says why gh refused', async () => {
  const head = 'c'.repeat(40);
  const { gh, asked } = answering('');
  await merge(gh, 'acme/app', 412, head, 'merge');
  await merge(gh, 'acme/app', 412, head, 'squash');
  assert.deepEqual(asked, [
    ['pr', 'merge', '412', '--repo', 'acme/app', '--merge', '--match-head-commit', head], ['pr', 'merge', '412', '--repo', 'acme/app', '--squash', '--match-head-commit', head],
  ]);
  let refused = 0;
  const refuses: Gh = async () => (refused++, { code: 1, stdout: '', stderr: 'X Pull request acme/app#412 is not mergeable:\n  the base branch policy prohibits it\n' });
  await assert.rejects(merge(refuses, 'acme/app', 412, head, 'merge'), fails('error.pr.mergeFailed', 'X Pull request acme/app#412 is not mergeable: the base branch policy prohibits it'));
  for (const [repo, oid, method] of [['acme/app --admin', head, 'merge'], ['acme/app', '--delete-branch', 'merge'], ['acme/app', head, 'admin']] as const) {
    await assert.rejects(merge(refuses, repo, 412, oid, method), fails('reason.remote.target'));
  }
  assert.equal(refused, 1, 'nothing runs for a target that is not one pull request and one commit');
});

test('nothing in the environment aims git elsewhere or asks a question, and the sign-in is left as it is', () => {
  const env = ghEnvironment(join('/work', 'repo'), ['PATH', 'GIT_CONFIG_KEY_0', 'git_config_value_12', 'GIT_CONFIG_KEYS', 'GIT_CONFIG_GLOBAL', 'GH_TOKEN', 'git_dir']);
  for (const [name, value] of Object.entries({
    GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GH_PROMPT_DISABLED: '1', SSH_ASKPASS_REQUIRE: 'never', GIT_ALLOW_PROTOCOL: 'https:ssh', GIT_NO_LAZY_FETCH: '1',
  })) assert.equal(env[name], value, name);
  assert.equal(env.GIT_CEILING_DIRECTORIES?.replaceAll('\\', '/'), '/work');
  for (const name of ['GIT_DIR', 'git_dir', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_CONFIG', 'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_COUNT', 'GIT_GRAFT_FILE', 'GIT_CONFIG_KEY_0', 'git_config_value_12']) {
    assert.equal(env[name], null, name);
  }
  for (const name of ['PATH', 'GIT_CONFIG_KEYS', 'GIT_CONFIG_GLOBAL', 'GH_TOKEN', 'GIT_SSH_COMMAND']) assert.ok(!(name in env), name);
});

// The checkout is itself a repository, so a folder in it can never be the neutral one: these use the disk's root.
const outside = (): string | null => {
  const base = join(import.meta.dirname, '../../../..', 'ts-tmp', 'git');
  try {
    mkdirSync(base, { recursive: true });
    const folder = mkdtempSync(join(realpathSync.native(base), 'neutral-'));
    return folder;
  } catch {
    return null;
  }
};

test('only a private folder outside every repository can be the one gh runs in', async (t) => {
  const inside = temporaryFolder('neutral');
  assert.equal(await privatePath(join(inside, 'remote')), null, 'a repository above');
  assert.equal(await privatePath(tmpdir()), null, 'the shared temp folder');
  assert.equal(await privatePath('relative/folder'), null);
  const top = outside();
  if (top === null || (await privatePath(join(top, 'probe'))) === null) return t.skip('no folder outside every repository here');
  t.after(() => rmSync(top, { recursive: true, force: true }));
  const dir = join(top, 'faber', 'remote');
  assert.equal(await privatePath(dir), dir);
  assert.ok(existsSync(dir), 'made when missing');
  writeFileSync(join(dir, 'HEAD'), 'ref: refs/heads/main\n');
  mkdirSync(join(dir, 'objects'));
  assert.equal(await privatePath(dir), dir, 'no refs yet');
  mkdirSync(join(dir, 'refs'));
  assert.equal(await privatePath(dir), null, 'what git takes for a bare repository');
  const link = join(top, 'link');
  mkdirSync(join(top, 'plain'));
  symlinkSync(join(top, 'plain'), link, 'junction');
  assert.equal(await privatePath(link), null, 'a link could lead out');
  symlinkSync(join(top, 'nowhere'), join(top, '.git'), 'junction');
  assert.equal(await privatePath(join(top, 'work')), null, 'a dangling .git above');
});

test('gh is a program found on this computer, run from its own folder, with its output capped', async () => {
  const at = (dir: string, find: () => { command: string; prefix: string[] } | null, answer: Partial<Awaited<ReturnType<Programs['run']>>> = {}) => {
    const runs: Parameters<Programs['run']>[0][] = [];
    const programs: Programs = {
      run: async (program) => {
        runs.push(program);
        return { code: 0, stdout: Buffer.from('ok'), stderr: Buffer.from('e'.repeat(9000)), cut: false, ...answer };
      },
    };
    return { runs, gh: ghOver({ programs, neutral: dir, find }) };
  };
  const exe = windows ? 'C:\\tools\\gh.exe' : '/tools/gh';
  const program = () => ({ command: exe, prefix: [] });
  for (const wrong of [() => null, () => ({ command: 'gh', prefix: [] }), () => ({ command: exe, prefix: ['x.js'] })]) await assert.rejects(at('/x', wrong).gh([]), fails('reason.remote.ghMissing'));
  const inside = at(join(temporaryFolder('gh'), 'remote'), program);
  assert.deepEqual(await inside.gh(['pr']), { code: 126, stdout: '', stderr: '' } satisfies Reply);
  assert.equal(inside.runs.length, 0, 'a repository above would answer with its own settings');
  const top = outside();
  if (top === null || (await privatePath(top)) === null) return;
  try {
    const fine = at(top, program);
    const reply = await fine.gh(['pr', 'view']);
    assert.deepEqual([reply.code, reply.stdout, reply.stderr.length], [0, 'ok', 8192]);
    assert.deepEqual([fine.runs[0]?.file, fine.runs[0]?.cwd, fine.runs[0]?.args, fine.runs[0]?.withinMs], [exe, top, ['pr', 'view'], 180_000]);
    assert.equal((await at(top, program, { cut: true }).gh([])).code, 125);
    const broken: Programs = { run: () => Promise.reject(new Error('took too long')) };
    await assert.rejects(ghOver({ programs: broken, neutral: top, find: program })([]), fails('reason.remote.unreachable'));
  } finally {
    rmSync(top, { recursive: true, force: true });
  }
});
