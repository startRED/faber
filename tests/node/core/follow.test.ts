import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as f from '../../../src/core/follow.ts';
import type { Follow } from '../../../src/shared/model.ts';

const URL_93 = 'https://github.com/acme/app/pull/93';
const bound: f.Found = { repo: 'acme/app', number: 93, url: URL_93 };

test('saved changes are commits in program position, not quoted examples or follow commands', () => {
  for (const line of [
    'git commit -m fix', 'git commit --quiet -m fix\n', "git -C 'a folder' commit -m fix && git push", 'pwsh.exe -Command "git commit -m fix && git push"',
    'cmd /c git commit -m fix', 'git commit -m --short', 'git commit -am -z', 'git commit -mz', 'git commit -F msg.txt -- --long',
  ]) {
    assert.ok(f.commits(line), line);
  }
  for (const line of [
    'echo "example && git commit -m demo"', "rg 'git commit' README.md", 'cmd /c echo "example & git commit -m demo"', 'git push', 'gh pr create',
    'gh pr ready 2', 'gh pr reopen 2', 'gh pr merge 2', 'node scripts/landing/land.mjs 2', 'git merge feature', 'git commit --dry-run', 'git commit --help',
    'git commit --short', 'git commit -a --porcelain', 'git commit --long -m fix', 'git commit -z', 'git commit --null', 'git commit -az -m fix',
    "git commit -m 'unclosed", 'git diff --quiet || git commit -am fix', 'false && git commit -m fix || true', 'git commit -m fix; true',
    'git commit -m fix | cat', 'echo done # && git commit -m fix',
  ]) {
    assert.equal(f.commits(line), false, line);
  }
  assert.equal(f.kind('git commit -m fix && git push && gh pr create'), 'opens');
  assert.equal(f.kind("cat > /tmp/b.md <<'EOF'\n## What changed\n\nIt's done; see `gh pr create`.\nEOF\ngh pr create --title t --body-file /tmp/b.md 2>&1 | tail -1"), 'opens');
  assert.equal(f.kind("cat > /tmp/b.md <<'EOF'\ngh pr create\nEOF"), null);
});

test('a commit counts only when git printed one', () => {
  for (const [line, output] of [
    ['git commit -m fix', '[main 1a2b3c4] fix\n 1 file changed, 2 insertions(+)'], ['git commit -qm fix', ''],
    ['git commit -Sz --no-gpg-sign -m fix', '[main (root-commit) 1a2b3c4] fix'], ['git commit --null --no-null -m fix', '[detached HEAD 0123abcd] fix'],
    ['git commit --mes -z', '[feature/x 1a2b3c4d5e] -z'], ['git commit -m fix && git push', '[main 1a2b3c4] fix\nTo github.com:acme/app.git'],
    ['git commit -m fix', 'x'.repeat(4000)],
  ] as const) {
    assert.ok(f.committed(line, output), line);
  }
  for (const [line, output] of [
    ['git commit --dry', 'On branch main\nChanges to be committed:\n\tmodified:   a.txt'], ['git commit --porcelain', 'M  a.txt'],
    ['git commit -z', 'M  a.txt\0'], ['git commit --dry-run -m fix', ''], ['git push', '[main 1a2b3c4] fix'], ['git commit -m fix', '[not an id] fix'],
  ] as const) {
    assert.equal(f.committed(line, output), false, line);
  }
});

test('a command that opens or queues names its pull request', () => {
  const made = `Creating pull request for me:fix into main in acme/app\n\n${URL_93}\n`;
  assert.deepEqual(f.found('git push -u origin fix && gh  pr create --fill', made, () => null), ['opens', bound]);
  const known = (n: number) => (n === 93 ? bound : null);
  const queued = '#93 is queued as 1a2b3c4d5 on queue/pr-93. CI checks it, lands it and marks the pull request merged.';
  assert.equal(f.found('node scripts/landing/land.mjs 93', queued, known)?.[1]?.number, 93);
  assert.equal(f.found('node scripts/landing/land.mjs 94', '#94 is queued as 1a2b on queue/pr-94.', known)?.[1], null);
  assert.deepEqual(f.found('git push', 'To github.com:acme/app.git', () => null), ['pushes', null]);
  assert.equal(f.found('gh pr view 93', URL_93, () => null), null);
  assert.equal(f.found('cargo test', URL_93, () => null), null);
  for (const [line, what] of [
    ["rg 'gh pr create' README.md", null], ['echo gh pr create && grep land.mjs AGENTS.md', null], ['git log --grep push', null],
    ['powershell.exe -Command "gh pr create --fill"', 'opens'], ['cmd /c gh pr create --fill', 'opens'], ['cmd /c "gh pr create --fill"', 'opens'],
    ['cmd /c echo "x & gh pr create https://github.com/acme/app/pull/93"', null], ['GH_PROMPT_DISABLED=1 gh -R acme/app pr ready 93', 'opens'],
    ['git -C app push origin fix', 'pushes'], ['node .\\scripts\\land.mjs 93', 'queues'], ['git push && gh pr create --fill', 'opens'],
  ] as const) {
    assert.equal(f.kind(line), what, line);
  }
  assert.equal(f.found('gh pr ready 93', '✓ Pull request acme/app#93 is marked as "ready for review"', () => null)?.[1]?.url, URL_93);
  assert.equal(f.found('gh pr reopen 93', '✓ Reopened pull request acme/app#93 (Fix acme/app#94)', () => null)?.[1]?.number, 93);
});

test('only a plain github pull request address counts', () => {
  assert.deepEqual(f.urls('see https://github.com/acme/app/pull/new/fix'), []);
  assert.deepEqual(f.urls('https://github.com/acme/app/pull/0'), []);
  assert.deepEqual(f.urls('https://github.com/a/b/issues/3 https://github.com/a/b/pull/4#x').map((x) => x.number), [4]);
  assert.deepEqual(f.urls('https://github.com/../b/pull/4'), []);
  assert.deepEqual(f.urls('https://github.com/a/b/pull/99999999999999999999'), []);
});

const look = (state: f.PrState, ci: f.CiState, head: string): f.Look => ({
  state, head, conflict: false, ci: { state: ci, head, failed: [], total: 1 },
  failures: ci === 'failing' ? [{ name: 'gate', link: 'https://github.com/acme/app/actions/runs/7' }] : [],
});
const follow = (): Follow => f.start(bound, 0);

test('the failed count covers every failed check, not only the named few', () => {
  const x = follow();
  const red = look('open', 'failing', 'aaa');
  red.ci.failed = Array.from({ length: 12 }, (_, i) => `check ${i}`);
  f.step(x, red, 1);
  assert.deepEqual([x.failed?.length, x.failing], [1, 12]);
  red.ci.failed.push('check 12');
  assert.ok(f.step(x, red, 2)[1]);
  assert.equal(x.failing, 13);
  f.step(x, look('open', 'passing', 'bbb'), 2);
  assert.deepEqual(['failed' in x, 'failing' in x], [false, false]);
});

test('red wakes once per commit and green or merged ends', () => {
  const x = follow();
  const next = (ci: f.CiState, head: string, now: number, state: f.PrState = 'open') => f.step(x, look(state, ci, head), now)[0];
  assert.equal(next('pending', 'aaa', 1).kind, 'keep');
  const [woke, changed] = f.step(x, look('open', 'failing', 'aaa'), 2);
  assert.ok(woke.kind === 'wake');
  assert.ok(changed && woke.why === 'wake.checksFailed' && x.state === 'failing' && x.failed?.[0] === 'gate');
  assert.ok(woke.text.includes('#93') && woke.text.includes('- gate (https://github.com/acme/app/actions/runs/7)'), woke.text);
  x.woke = woke.key;
  assert.deepEqual(f.step(x, look('open', 'failing', 'aaa'), 3), [{ kind: 'keep' }, false]);
  assert.equal(next('pending', 'bbb', 4).kind, 'keep');
  assert.equal(next('failing', 'bbb', 5).kind, 'wake');
  assert.equal(next('passing', 'ccc', 6).kind, 'keep');
  assert.equal(x.state, 'passing');
  assert.equal(next('failing', 'ccc', 7).kind, 'wake');
  assert.equal(next('passing', 'ccc', 8, 'merged').kind, 'end');
  assert.equal(x.state, 'merged');
  const y = follow();
  const first = f.step(y, look('open', 'failing', 'aaa'), 1)[0];
  assert.ok(first.kind === 'wake');
  y.woke = first.key;
  assert.equal(f.step(y, { ...look('open', 'failing', 'aaa'), conflict: true }, 2)[0].kind, 'keep');
  assert.equal(f.step(y, look('open', 'failing', 'aaa'), 3)[0].kind, 'keep');
});

test('a conflict wakes, and quiet or no checks stop', () => {
  const woke = f.step(follow(), { ...look('open', 'passing', 'aaa'), conflict: true }, 1)[0];
  assert.ok(woke.kind === 'wake' && woke.why === 'wake.conflict');
  const x = follow();
  assert.equal(f.step(x, look('open', 'none', 'aaa'), 1)[0].kind, 'keep');
  assert.equal(f.step(x, look('open', 'none', 'aaa'), 1 + f.NO_CHECKS_MS)[0].kind, 'end');
  assert.equal(x.problem, 'follow.noChecks');
  const y = follow();
  f.step(y, look('open', 'pending', 'aaa'), 1);
  assert.equal(f.step(y, look('open', 'pending', 'aaa'), 1 + f.QUIET_MS)[0].kind, 'end');
  assert.deepEqual([y.state, y.problem], ['stopped', 'follow.quiet']);
});

test('looks grow apart while nothing changes', () => {
  assert.equal(f.delay(f.LONGEST, true), f.FIRST);
  assert.equal(f.delay(f.FIRST, false), 135_000);
  assert.equal(f.delay(500_000, false), f.LONGEST);
});

test('a line that cannot commit is never read word by word, and every spelling of one that can is', (t) => {
  const reads = t.mock.method(Array, 'from');
  for (const line of ['ls -la', 'git status --short', 'npm test && git push', `rg "gh pr create" ${'x'.repeat(5000)}`]) assert.equal(f.committed(line, ''), false, line);
  assert.equal(reads.mock.callCount(), 0);
  for (const line of ['git commit -m a', 'git "commit" -m a', `git com'mit' -m a`, 'pwsh -Command "git \\"commit\\" -m a"', `git 'c'"ommit"`]) assert.ok(f.commits(line), line);
});
