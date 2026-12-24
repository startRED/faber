// node --test scripts: the release channels (R156) order versions, name previews and pick the stable build without GitHub.

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  PLATFORMS,
  SHIPS,
  compare,
  completeManifest,
  duePreview,
  newest,
  nextPreview,
  notesBase,
  parse,
  pickPreview,
  publishedPreviews,
  releases,
  stableOf,
  stables,
  stuckNote,
  userFacing,
} from './channel.mjs';

const conf = JSON.parse(readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'));

test('only vX.Y.Z and vX.Y.Z-preview.N are release tags', () => {
  assert.deepEqual(parse('v0.3.16-preview.2'), { major: 0, minor: 3, patch: 16, preview: 2 });
  assert.deepEqual(parse('v0.3.16'), { major: 0, minor: 3, patch: 16, preview: null });
  for (const bad of ['0.3.16', 'v0.3', 'v0.3.16-rc.1', 'v0.3.16-preview', 'v0.3.16-preview.1; rm -rf', 'preview-channel', 'v1.2.3-preview.1.2']) {
    assert.equal(parse(bad), null, bad);
  }
});

test('a preview sorts below the stable it precedes and above the stable before it', () => {
  const order = ['v0.3.15', 'v0.3.16-preview.1', 'v0.3.16-preview.2', 'v0.3.16-preview.10', 'v0.3.16', 'v0.3.17-preview.1', 'v0.4.0'];
  assert.deepEqual([...order].reverse().sort(compare), order);
  assert.deepEqual(releases(['preview-channel', ...order, 'v9']), [...order].reverse());
});

test('the order matches semver, which is what the updater compares', async () => {
  const { default: semver } = await import('semver').catch(() => ({ default: null }));
  if (!semver) return; // semver only exists when node_modules holds it; the Rust test covers the same ordering
  const order = ['v0.3.15', 'v0.3.16-preview.1', 'v0.3.16-preview.10', 'v0.3.16'];
  for (let i = 0; i < order.length; i++) {
    for (let j = 0; j < order.length; j++) assert.equal(Math.sign(compare(order[i], order[j])), semver.compare(order[i].slice(1), order[j].slice(1)));
  }
});

test('the next preview counts the previews after the newest stable', () => {
  assert.equal(nextPreview(['v0.3.15']), 'v0.3.16-preview.1');
  assert.equal(nextPreview(['v0.3.15', 'v0.3.16-preview.1', 'v0.3.16-preview.2']), 'v0.3.16-preview.3');
  assert.equal(nextPreview(['v0.3.15', 'v0.3.16-preview.9', 'v0.3.16-preview.10']), 'v0.3.16-preview.11', 'a count, not a text sort');
});

test('daily previews require fresh shipping changes and never repeat covered code', () => {
  const tags = ['v0.3.15', 'v0.3.16-preview.9', 'v-tooling'];
  const previous = 'v0.3.16-preview.9';
  assert.equal(duePreview(tags, [], previous, () => false), null);
  assert.equal(duePreview(tags, [previous], previous, () => assert.fail('already covered')), null);
  assert.equal(duePreview(tags, ['v0.3.16'], previous, () => assert.fail('a stable covers it')), null);
  assert.equal(duePreview(tags, ['v-tooling'], previous, (last) => last === previous), 'v0.3.16-preview.10');
  assert.equal(duePreview([], [], null, (last) => last === null), 'v0.0.1-preview.1');
});

test('a fix to the packaged Windows command line can trigger a preview', () => {
  assert.ok(SHIPS.includes('scripts/cli-bin.mjs'));
});

test('preview dispatch is daily or manual and reads only the green base', () => {
  const workflow = readFileSync(new URL('../.github/workflows/auto-release.yml', import.meta.url), 'utf8');
  assert.match(workflow, /schedule:\s*\n\s*- cron: '37 9 \* \* \*'/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.doesNotMatch(workflow, /workflow_run:/);
  assert.match(workflow, /git merge-base --is-ancestor "\$sha" origin\/main/);
  assert.match(workflow, /git merge-base --is-ancestor "\$sha" origin\/dev/);
  assert.match(workflow, /check-runs\?check_name=gate/);
  assert.doesNotMatch(readFileSync(new URL('./land.mjs', import.meta.url), 'utf8'), /'auto-release\.yml'/);
});

test('after a promotion the numbering moves on, and old previews no longer count', () => {
  assert.equal(nextPreview(['v0.3.15', 'v0.3.16-preview.1', 'v0.3.16-preview.3', 'v0.3.16']), 'v0.3.17-preview.1');
});

test('a hand-made minor bump starts its own line of previews', () => {
  assert.equal(nextPreview(['v0.3.16', 'v0.3.16-preview.2', 'v0.4.0']), 'v0.4.1-preview.1');
  assert.equal(nextPreview(['v0.3.16', 'v0.4.0-preview.1']), 'v0.4.0-preview.2', 'previews cut for a number above the stable go on counting');
});

test('with no tag at all the first preview is v0.0.1-preview.1', () => {
  assert.equal(nextPreview([]), 'v0.0.1-preview.1');
});

test('a preview becomes the stable of the same numbers', () => {
  assert.equal(stableOf('v0.3.16-preview.4'), 'v0.3.16');
  assert.deepEqual(stables(['v0.3.16-preview.4', 'v0.3.15']), ['v0.3.15']);
});

test('the promoted preview is the newest one that is a day old, not the newest one', () => {
  const now = 1_000_000;
  const hours = (n) => now - n * 3600;
  const list = [
    { tag: 'v0.3.16-preview.1', time: hours(100) },
    { tag: 'v0.3.16-preview.2', time: hours(30) },
    { tag: 'v0.3.16-preview.3', time: hours(2) },
  ];
  assert.equal(pickPreview(list, now), 'v0.3.16-preview.2');
  assert.equal(pickPreview(list.slice(2), now), null, 'nothing is old enough yet');
  assert.equal(pickPreview([{ tag: 'v0.3.16-preview.1', time: hours(24) }], now), 'v0.3.16-preview.1', 'exactly a day counts');
  assert.equal(pickPreview([], now), null);
});

test('a preview counts from when its release was published, and only with a complete manifest', () => {
  const now = 1_000_000;
  const hours = (n) => now - n * 3600;
  const published = publishedPreviews([
    { tagName: 'v0.3.16-preview.1', isDraft: false, publishedAt: new Date(hours(50) * 1000).toISOString() },
    { tagName: 'v0.3.16-preview.2', isDraft: false, publishedAt: new Date(hours(40) * 1000).toISOString() },
    { tagName: 'v0.3.16-preview.3', isDraft: true, publishedAt: new Date(hours(40) * 1000).toISOString() },
    { tagName: 'v0.3.16-preview.4', isDraft: false, publishedAt: null },
    { tagName: 'v0.3.16-preview.5', isDraft: false, publishedAt: new Date(hours(3) * 1000).toISOString() },
    { tagName: 'v0.3.15', isDraft: false, publishedAt: new Date(hours(300) * 1000).toISOString() },
    { tagName: 'preview-channel', isDraft: false, publishedAt: new Date(hours(300) * 1000).toISOString() },
  ]);
  assert.deepEqual(
    published.map((c) => c.tag),
    ['v0.3.16-preview.1', 'v0.3.16-preview.2', 'v0.3.16-preview.5'],
    'no draft, no release without a publish time, no stable and no manifest release'
  );
  assert.equal(pickPreview(published, now), 'v0.3.16-preview.2', 'the newest one published a day ago, not the newest');
  const incomplete = new Set(['v0.3.16-preview.2']);
  assert.equal(pickPreview(published, now, 24 * 3600, (tag) => !incomplete.has(tag)), 'v0.3.16-preview.1', 'a failed build is passed over');
  assert.equal(pickPreview(published, now, 24 * 3600, () => false), null);
  const asked = [];
  pickPreview(published, now, 24 * 3600, (tag) => (asked.push(tag), true));
  assert.deepEqual(asked, ['v0.3.16-preview.2'], 'a manifest is read only for previews that are old enough, newest first, until one fits');
});

test('a manifest is complete when it belongs to the release and names Windows and Linux', () => {
  const platforms = Object.fromEntries(PLATFORMS.map((name) => [name, { url: 'u', signature: 's' }]));
  assert.equal(completeManifest({ version: '0.3.16-preview.2', platforms }, 'v0.3.16-preview.2'), true);
  assert.equal(completeManifest({ version: '0.3.16-preview.1', platforms }, 'v0.3.16-preview.2'), false, 'the manifest of another release');
  const { 'windows-x86_64': _lost, ...partial } = platforms;
  assert.equal(completeManifest({ version: '0.3.16-preview.2', platforms: partial }, 'v0.3.16-preview.2'), false, 'a platform is missing');
  assert.equal(completeManifest({ version: '0.3.16-preview.2' }, 'v0.3.16-preview.2'), false);
  assert.equal(completeManifest(null, 'v0.3.16-preview.2'), false);
});

test('only feat, fix and perf commits are changes a person sees', () => {
  assert.equal(userFacing(['docs: x', 'chore: y', 'test(engine): z', 'refactor: w']), false);
  for (const subject of ['feat: a', 'fix(ui): b', 'perf: c', 'feat!: d']) assert.equal(userFacing([subject]), true, subject);
  assert.equal(userFacing(['docs: x', 'fix: y']), true);
  assert.equal(userFacing(['fixup: x', 'features: y']), false);
  assert.equal(userFacing(['']), false);
});

test('release notes: a stable starts after the previous stable, a preview after the build before it', () => {
  const all = ['v0.3.14', 'v0.3.15', 'v0.3.16-preview.1', 'v0.3.16-preview.2', 'v0.3.16'];
  assert.equal(notesBase('v0.3.16', all, () => 'never'), 'v0.3.15');
  assert.equal(notesBase('v0.3.16-preview.2', all, () => 'v0.3.16-preview.1'), 'v0.3.16-preview.1');
  assert.equal(notesBase('v0.0.1', ['v0.0.1'], () => 'never'), '', 'the first stable has no base');
});

test('the newest build is the one with the later code, and the stable on a tie', () => {
  const commits = { 'v0.3.16-preview.2': 'b', 'v0.3.16-preview.3': 'c', 'v0.3.16': 'b', 'v0.3.15': 'a' };
  const order = ['a', 'b', 'c'];
  const ancestor = (x, y) => order.indexOf(x) < order.indexOf(y);
  const pick = (...tags) => newest(tags, (tag) => commits[tag], ancestor);
  assert.equal(pick('v0.3.15', 'v0.3.16-preview.2'), 'v0.3.16-preview.2');
  assert.equal(pick('v0.3.16-preview.2', 'v0.3.16'), 'v0.3.16', 'the stable built from the same commit wins the tie');
  assert.equal(pick('v0.3.16-preview.3', 'v0.3.16'), 'v0.3.16-preview.3', 'a stable built from older code does not replace a newer preview');
  assert.equal(pick('v0.3.16', 'v0.3.16-preview.3'), 'v0.3.16-preview.3');
});

test('every bundle target accepts a pre-release version: no MSI, whose WiX wants numbers only', () => {
  const targets = conf.bundle.targets;
  assert.ok(Array.isArray(targets) && targets.length > 0, 'bundle.targets is an explicit list');
  for (const target of targets) assert.ok(!['msi', 'wix', 'all'].includes(target), `${target} would reject vX.Y.Z-preview.N`);
  assert.deepEqual([...targets].sort(), ['app', 'appimage', 'deb', 'dmg', 'nsis']);
});

// ---- the whole decision, against a real repository ----

const script = fileURLToPath(new URL('./channel.mjs', import.meta.url));

/** A repository where each step is `[subject, file, tag?, hoursAgo]`, committed in order with the given age. */
function repo(steps) {
  const dir = mkdtempSync(join(tmpdir(), 'faber-channel-'));
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'a@b.c');
  git('config', 'user.name', 'a');
  git('config', 'commit.gpgsign', 'false');
  git('config', 'tag.gpgsign', 'false');
  steps.forEach(([subject, file, tag, hours], i) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), String(i));
    git('add', '-A');
    const date = new Date(Date.now() - hours * 3600_000).toISOString();
    execFileSync('git', ['commit', '-q', '-m', subject], { cwd: dir, env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } });
    if (tag) git('tag', tag);
  });
  // The published releases the promotion reads: `[tag, hoursAgoPublished, kind?]`, kind 'draft', 'building' or 'partial' for a release that does not count.
  const feed = join(dir, '.git', 'releases.json');
  const platforms = Object.fromEntries(PLATFORMS.map((name) => [name, { url: 'u', signature: 's' }]));
  const publish = (rows) =>
    writeFileSync(
      feed,
      JSON.stringify(
        rows.map(([tag, hours, kind]) => ({
          tagName: tag,
          isDraft: kind === 'draft' || kind === 'building',
          building: kind === 'building',
          publishedAt: new Date(Date.now() - hours * 3600_000).toISOString(),
          manifest: { version: tag.slice(1), platforms: kind === 'partial' ? { 'linux-x86_64': {} } : platforms },
        }))
      )
    );
  const run = (...args) => spawnSync('node', [script, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, FABER_CHANNEL_RELEASES: feed } });
  return { dir, git, run, publish, stop: () => rmSync(dir, { recursive: true, force: true }) };
}

test('the weekly promotion takes the newest preview a day old and tags the stable of its numbers', () => {
  const r = repo([
    ['feat: first', 'ui/a.ts', 'v0.3.15', 300],
    ['feat: b', 'ui/b.ts', 'v0.3.16-preview.1', 60],
    ['fix: c', 'engine/c.rs', 'v0.3.16-preview.2', 30],
    ['feat: d', 'ui/d.ts', 'v0.3.16-preview.3', 1],
  ]);
  r.publish([
    ['v0.3.16-preview.1', 59],
    ['v0.3.16-preview.2', 29],
    ['v0.3.16-preview.3', 0.5],
  ]);
  try {
    const out = r.run('promotion');
    assert.equal(out.status, 0, out.stderr);
    const [stable, commit] = out.stdout.trim().split(' ');
    assert.equal(stable, 'v0.3.16');
    assert.equal(commit, r.git('rev-parse', 'v0.3.16-preview.2^{commit}').trim(), 'the one a day old, not the newest');
    r.git('tag', stable, commit);
    assert.equal(r.run('next-preview').stdout.trim(), 'v0.3.17-preview.1');
    assert.equal(r.run('promotion').status, 3, 'the same week again has nothing to do');
  } finally {
    r.stop();
  }
});

test('the weekly promotion skips when nothing a person sees landed, or nothing is a day old', () => {
  const quiet = repo([
    ['feat: first', 'ui/a.ts', 'v0.3.15', 300],
    ['docs: words', 'docs/x.md', 'v0.3.16-preview.1', 60],
    ['feat: in the test runner only', 'testkit/t.rs', 'v0.3.16-preview.2', 40],
  ]);
  const fresh = repo([
    ['feat: first', 'ui/a.ts', 'v0.3.15', 300],
    ['feat: new', 'ui/b.ts', 'v0.3.16-preview.1', 2],
  ]);
  quiet.publish([
    ['v0.3.16-preview.1', 59],
    ['v0.3.16-preview.2', 39],
  ]);
  fresh.publish([['v0.3.16-preview.1', 1]]);
  try {
    assert.equal(quiet.run('promotion').status, 3);
    assert.equal(fresh.run('promotion').status, 3);
    // An urgent fix named by hand does not wait a day.
    assert.equal(fresh.run('promotion', 'v0.3.16-preview.1').stdout.split(' ')[0], 'v0.3.16');
    assert.notEqual(fresh.run('promotion', 'v0.3.15').status, 0, 'a stable tag is not a preview');
    assert.notEqual(fresh.run('promotion', 'v0.9.9-preview.1').status, 0, 'a preview that does not exist');
  } finally {
    quiet.stop();
    fresh.stop();
  }
});

test('the promotion counts from the release, skipping drafts and builds that did not finish', () => {
  // Both commits are days old, but preview.2 was published two hours ago (a slow build), preview.3 never got a full manifest
  // and preview.4 is still a draft. Only preview.1 qualifies, so the stable is built from it.
  const r = repo([
    ['feat: first', 'ui/a.ts', 'v0.3.15', 300],
    ['feat: b', 'ui/b.ts', 'v0.3.16-preview.1', 100],
    ['fix: c', 'engine/c.rs', 'v0.3.16-preview.2', 90],
    ['fix: d', 'engine/d.rs', 'v0.3.16-preview.3', 80],
    ['fix: e', 'engine/e.rs', 'v0.3.16-preview.4', 70],
  ]);
  r.publish([
    ['v0.3.16-preview.1', 60],
    ['v0.3.16-preview.2', 2],
    ['v0.3.16-preview.3', 50, 'partial'],
    ['v0.3.16-preview.4', 50, 'draft'],
  ]);
  try {
    const out = r.run('promotion');
    assert.equal(out.status, 0, out.stderr);
    assert.equal(out.stdout.trim().split(' ')[1], r.git('rev-parse', 'v0.3.16-preview.1^{commit}').trim());
    // With nothing eligible there is nothing to do, however old the commits are.
    r.publish([['v0.3.16-preview.2', 2]]);
    assert.equal(r.run('promotion').status, 3);
  } finally {
    r.stop();
  }
});

test('code whose only build is stuck as a draft still gets a preview, under a new number', () => {
  const r = repo([
    ['feat: first', 'ui/a.ts', 'v0.3.15', 300],
    ['fix: b', 'engine/b.rs', 'v0.3.16-preview.1', 60],
    ['docs: words', 'docs/x.md', null, 30],
  ]);
  const fixed = r.git('rev-parse', 'v0.3.16-preview.1^{commit}').trim();
  const tip = r.git('rev-parse', 'HEAD').trim();
  const due = (sha) => {
    const out = r.run('due-preview', sha);
    return out.status === 0 ? out.stdout.trim() : out.status;
  };
  try {
    r.publish([['v0.3.15', 299], ['v0.3.16-preview.1', 59, 'draft']]);
    assert.equal(due(fixed), 'v0.3.16-preview.2', 'the draft reached nobody, and its number is taken');
    assert.equal(due(tip), 'v0.3.16-preview.2', 'nor is it the last build that newer code is compared with');
    r.publish([['v0.3.15', 299], ['v0.3.16-preview.1', 59]]);
    assert.equal(due(fixed), 3, 'a published one covers its code');
    assert.equal(due(tip), 3);
    r.publish([['v0.3.15', 299], ['v0.3.16-preview.1', 0, 'building']]);
    assert.equal(due(fixed), 3, 'a draft whose run has not ended may still go out');
    r.publish([['v0.3.15', 299], ['v0.3.16-preview.1', 59, 'draft'], ['v0.3.16-preview.1', 58]]);
    assert.equal(due(fixed), 3, 'running every job again leaves a second draft beside the public release');
    r.publish([['v0.3.15', 299, 'draft'], ['v0.3.16-preview.1', 59, 'draft']]);
    assert.equal(due(tip), 'v0.3.16-preview.2', 'with nothing public yet the whole history counts');
    writeFileSync(join(r.dir, '.git', 'releases.json'), 'not json');
    assert.equal(due(fixed), 1, 'an unreadable list stops the run instead of guessing');
  } finally {
    r.stop();
  }
});

test('a release run that leaves a draft opens or updates one issue, away from the signing key', () => {
  const workflow = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8').replaceAll('\r', '');
  const jobs = Object.fromEntries(workflow.split('\njobs:\n')[1].split(/^(?=  [a-z]+:$)/m).filter((job) => /^  [a-z]+:\n/.test(job)).map((job) => [job.slice(2, job.indexOf(':')), job]));
  const { stuck, publish } = jobs;
  assert.ok(stuck, 'the job is there');
  assert.match(stuck, /\n    needs: publish\n    if: always\(\) && needs\.publish\.result != 'success'\n/, 'after a failed, skipped or cancelled publish');
  assert.match(stuck, /\n    permissions:\n      contents: read\n      issues: write\n    \w/, 'nothing else to write');
  assert.doesNotMatch(stuck, /TAURI_SIGNING|vars\.|draft=false/);
  assert.deepEqual(Object.keys(jobs).filter((job) => /issues: write/.test(jobs[job])), ['stuck', 'unstuck']);
  assert.match(jobs.unstuck, /\n    needs: publish\n    if: always\(\) && needs\.publish\.result == 'success'\n/, 'only once the release is public');
  assert.match(jobs.unstuck, /\n    permissions:\n      issues: write\n    \w/, 'nothing else to write');
  assert.match(jobs.unstuck, /gh issue list --label stuck-release --state open[\s\S]+gh issue close/);
  assert.match(stuck, /releases\/tags\/\$GITHUB_REF_NAME" --silent 2>\/dev\/null; then exit 0/, 'a public release is not stuck');
  assert.match(stuck, /gh issue list --label stuck-release --state open[\s\S]+gh issue comment[\s\S]+else[\s\S]+gh issue create/);
  // The digest leaves the publish job before the gate stops it.
  assert.match(publish, /\n    outputs:\n      digest: \$\{\{ steps\.gate\.outputs\.digest \}\}\n/);
  assert.match(publish, /id: gate\n/);
  const refused = publish.slice(publish.indexOf('!= "$VERIFIED_INSTALLER"'));
  assert.ok(refused.indexOf('echo "digest=$digest" >> "$GITHUB_OUTPUT"') > 0);
  assert.ok(refused.indexOf('echo "digest=$digest"') < refused.indexOf('exit 1'));
  assert.match(stuck, /DIGEST: \$\{\{ needs\.publish\.outputs\.digest \}\}/);
});

test('the issue names the version, the waiting digest and the next step of update-proof.md', () => {
  const digest = `sha256:${'a1'.repeat(32)}`;
  const waiting = stuckNote('v0.3.16-preview.4', '77', 'o/r', digest);
  for (const part of ['v0.3.16-preview.4', digest, 'https://github.com/o/r/actions/runs/77', '-f cutover_tag=v0.3.16-preview.4', `FABER_TAURI_VERIFIED_WINDOWS_INSTALLER --body ${digest}`, 'gh run rerun 77 --failed', 'docs/dev/update-proof.md']) {
    assert.ok(waiting.includes(part), part);
  }
  const proof = readFileSync(new URL('../docs/dev/update-proof.md', import.meta.url), 'utf8');
  for (const name of ['cutover_tag', 'FABER_TAURI_VERIFIED_WINDOWS_INSTALLER']) assert.ok(proof.includes(name), name);
  // A build that failed has no installer to confirm, so nobody is told to confirm one.
  for (const none of [undefined, '', 'null']) {
    const failed = stuckNote('v0.3.16', '78', 'o/r', none);
    assert.match(failed, /v0\.3\.16[\s\S]+actions\/runs\/78[\s\S]+gh run rerun 78 --failed/);
    assert.doesNotMatch(failed, /FABER_TAURI|sha256/);
  }
});

test('user-facing and notes-base read the real history', () => {
  const r = repo([
    ['feat: first', 'ui/a.ts', 'v0.3.15', 300],
    ['chore: tidy', 'docs/x.md', null, 60],
    ['fix: b', 'engine/b.rs', 'v0.3.16-preview.1', 30],
  ]);
  try {
    assert.equal(r.run('user-facing', 'v0.3.15', 'v0.3.16-preview.1').status, 0);
    assert.equal(r.run('user-facing', 'v0.3.16-preview.1', 'v0.3.16-preview.1').status, 3);
    assert.equal(r.run('notes-base', 'v0.3.16-preview.1').stdout.trim(), 'v0.3.15');
  } finally {
    r.stop();
  }
});

test('desktop runtime directories count as shipped', async () => {
  const { SHIPS } = await import('./channel.mjs');
  for (const dir of ['ui', 'engine', 'host', 'src-tauri']) assert.ok(SHIPS.includes(dir), dir);
});

// Without a seal over the whole bundle, a Mac with Apple silicon calls the download damaged and offers no way to open it.
test('the Mac app is sealed, so a person can allow the download in System Settings', () => {
  assert.equal(conf.bundle.macOS.signingIdentity, '-');
});

test('the Windows installer shows Faber and speaks the languages of the app', () => {
  const nsis = conf.bundle.windows.nsis;
  const read = (file) => readFileSync(new URL(`../src-tauri/${file}`, import.meta.url));
  for (const icon of [nsis.installerIcon, nsis.uninstallerIcon]) assert.deepEqual([...read(icon).subarray(0, 4)], [0, 0, 1, 0], icon);
  // The only sizes the installer draws, as plain 24-bit bitmaps.
  for (const [file, width, height] of [[nsis.headerImage, 150, 57], [nsis.sidebarImage, 164, 314]]) {
    const bmp = read(file);
    const shape = [bmp.toString('latin1', 0, 2), bmp.readInt32LE(18), bmp.readInt32LE(22), bmp.readUInt16LE(28), bmp.readUInt32LE(30)];
    assert.deepEqual(shape, ['BM', width, height, 24, 0], file);
  }
  const names = { en: 'English', 'pt-BR': 'PortugueseBR', es: 'Spanish', fr: 'French', de: 'German' };
  const app = readdirSync(new URL('../ui/locales', import.meta.url)).filter((f) => f.endsWith('.ts')).map((f) => names[f.slice(0, -3)] ?? f);
  assert.deepEqual([...nsis.languages].sort(), app.sort());
  assert.equal(nsis.languages[0], 'English', 'what a system in any other language gets');
});
