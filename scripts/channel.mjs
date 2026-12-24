// The release channels (R156), in one place so the three workflows that need them (auto-release, promote-stable, release)
// agree and the rules can be tested without GitHub.
//
//   Stable   vX.Y.Z                 everyone; built weekly from a preview, or by hand for a finished area (minor bump)
//   Preview  vX.Y.(Z+1)-preview.N   people who opted in; daily when green shipping changes are due, or by hand
//
// The version scheme is plain semver, where a pre-release sorts below the release it precedes (0.3.16-preview.9 < 0.3.16),
// which is what the updater compares. Every bundle Faber builds accepts it: NSIS (Windows) and the Debian package keep the
// text and the NSIS numeric file version drops the pre-release part, and the macOS bundle and the AppImage only carry it in
// text. A Windows MSI (WiX) would reject it, since WiX wants numbers only; MSI is not in `bundle.targets`, and the list is
// checked by scripts/channel.test.mjs so that adding it fails loudly instead of at release time.
//
//   node scripts/channel.mjs kind <tag>                  prints stable or preview; exits 1 for any other tag
//   node scripts/channel.mjs next-preview                prints the tag the next preview takes (reads git tags)
//   node scripts/channel.mjs due-preview <green-sha>      prints the next tag if this green base needs a preview, else exits 3
//                                                        (a build still waiting as a draft does not count; read like promotion)
//   node scripts/channel.mjs notes-base <tag>            prints the tag whose "what's new" entries the release notes start after
//   node scripts/channel.mjs promotion [<preview-tag>]   prints the stable tag to push and the commit; exits 3 when none is due
//                                                        (reads the releases with `gh`, or the file named by FABER_CHANNEL_RELEASES)
//   node scripts/channel.mjs user-facing <from> <to>     exits 3 unless a feat, fix or perf touching what ships landed in from..to
//   node scripts/channel.mjs newest <tag>...             prints the tag whose build is the newest of those given
//   node scripts/channel.mjs stuck-note <tag> <run-id> <owner/repo> [<digest>]
//                                                        prints what the issue says about a release its run left as a draft
//
// Nothing here goes through a shell: git runs with an argument list, and every tag is checked against TAG before it is used.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const TAG = /^v(\d+)\.(\d+)\.(\d+)(?:-preview\.(\d+))?$/;
/** Files that can change what users get, including the Windows package's command line build. */
export const SHIPS = ['ui', 'engine', 'engine-core', 'engine-store', 'engine-projects', 'engine-drivers', 'host', 'src-tauri', 'package.json', 'vite.config.ts', 'scripts/cli-bin.mjs'];
const USER_FACING = /^(feat|fix|perf)(\(|!|:)/;
const DAY = 24 * 3600;

/** `{ major, minor, patch, preview }` (preview is null for a stable tag), or null when the text is not a release tag. */
export function parse(tag) {
  const m = TAG.exec(tag);
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), preview: m[4] === undefined ? null : Number(m[4]) };
}

/** Semver order: a preview sorts below the stable of the same numbers and by its count among previews. */
export function compare(a, b) {
  const x = parse(a);
  const y = parse(b);
  for (const key of ['major', 'minor', 'patch']) if (x[key] !== y[key]) return x[key] - y[key];
  if (x.preview === y.preview) return 0;
  if (x.preview === null) return 1;
  if (y.preview === null) return -1;
  return x.preview - y.preview;
}

/** The tags that are releases, newest first. Anything else (a tag a person made for another reason) is ignored. */
export function releases(tags) {
  return tags.filter((tag) => parse(tag)).sort((a, b) => compare(b, a));
}

export const stables = (tags) => releases(tags).filter((tag) => parse(tag).preview === null);
export const previews = (tags) => releases(tags).filter((tag) => parse(tag).preview !== null);

/** The tag the next preview takes: after the newest stable, the next patch, counting the previews already on it. */
export function nextPreview(tags) {
  const [stable] = stables(tags);
  const base = stable ? parse(stable) : { major: 0, minor: 0, patch: 0 };
  // Previews already cut for a number above the stable go on counting there, so a hand-made minor bump (v0.4.0-preview.1) is kept.
  const pending = previews(tags).filter((tag) => !stable || compare(tag, stable) > 0);
  const top = pending.length ? parse(pending[0]) : { ...base, patch: base.patch + 1, preview: 0 };
  const taken = pending.map(parse).filter((p) => p.major === top.major && p.minor === top.minor && p.patch === top.patch);
  const count = taken.reduce((most, p) => Math.max(most, p.preview), 0);
  return `v${top.major}.${top.minor}.${top.patch}-preview.${count + 1}`;
}

/** The stable tag a preview becomes: the same numbers without the pre-release part. */
export function stableOf(previewTag) {
  const p = parse(previewTag);
  return `v${p.major}.${p.minor}.${p.patch}`;
}

/**
 * The platforms a release cannot go out without; release.yml's preview manifest step checks the same two. The Mac is not one:
 * GitHub sometimes has no Mac machine for hours, and Windows, the primary platform (R608), does not wait for it.
 */
export const PLATFORMS = ['linux-x86_64', 'windows-x86_64'];

/** Whether a latest.json is the one of `tag` and names every platform above, which is what a finished build leaves behind. */
export function completeManifest(manifest, tag) {
  const platforms = manifest?.platforms;
  return manifest?.version === tag.slice(1) && !!platforms && typeof platforms === 'object' && PLATFORMS.every((name) => name in platforms);
}

/**
 * The previews people could have installed, as `[{ tag, time }]` with the time the release was published, in seconds. A
 * draft, a release with no publish time and anything that is not a preview tag is left out. `rows` is the output of
 * `gh release list --json tagName,isDraft,publishedAt`.
 */
export function publishedPreviews(rows) {
  return rows
    .filter((row) => parse(row.tagName ?? '')?.preview != null && row.isDraft !== true)
    .map((row) => ({ tag: row.tagName, time: Date.parse(row.publishedAt) / 1000 }))
    .filter((c) => Number.isFinite(c.time));
}

/**
 * The preview to promote: the newest one whose release was published at least a day ago and whose manifest is complete, or
 * null. It need not be the newest preview overall, or frequent fixes would keep a stable from ever coming. The wait counts
 * from the publish time of the release, not the commit, since a build can finish long after its commit. `complete(tag)` is
 * asked only for those old enough, newest first.
 */
export function pickPreview(candidates, now, minAge = DAY, complete = () => true) {
  const old = releases(candidates.filter((c) => now - c.time >= minAge).map((c) => c.tag));
  return old.find((tag) => complete(tag)) ?? null;
}

/** Whether any commit subject is a feat, fix or perf. */
export const userFacing = (subjects) => subjects.some((subject) => USER_FACING.test(subject));

export function duePreview(tags, covered, last, changed) {
  // A stable can cover the same code. An unrelated tag, or a stable on older code, cannot cover new changes.
  if (releases(covered).length || !changed(last)) return null;
  return nextPreview(tags);
}

/**
 * The release tags nobody could install: the release is still a draft and its run has ended. A release being built is a draft
 * too, so the tags in `building` are left out, and so is a tag that also has a public release (running every job of a release
 * again adds a second one). `rows` is the output of `gh release list --json tagName,isDraft`.
 */
export function stuckDrafts(rows, building) {
  const reached = new Set([...building, ...rows.filter((row) => row.isDraft !== true).map((row) => row.tagName)]);
  return [...new Set(rows.map((row) => row.tagName))].filter((tag) => parse(tag ?? '') && !reached.has(tag));
}

/** What the issue says about a release its run left as a draft. With `digest`, the installer waits for its confirmation. */
export function stuckNote(tag, run, repo, digest) {
  const url = `https://github.com/${repo}`;
  if (!/^sha256:[a-f0-9]{64}$/.test(digest ?? '')) {
    return `${tag} has not reached anyone: its release run stopped before the release could go out.

Open [the run](${url}/actions/runs/${run}) and see which job failed. If it was a one-off failure, run it again with \`gh run rerun ${run} --failed\`. If it was a defect, land the fix on \`dev\` and let a new release carry it.

This issue closes by itself once the release, or a newer one, is public.`;
  }
  return `${tag} is built, but nobody can install it yet: it stays a draft until its Windows installer is confirmed by hand.

- Installer: \`Faber_${tag.slice(1)}_x64-setup.exe\`
- Digest waiting: \`${digest}\`
- Release run: ${url}/actions/runs/${run}

What to do next, from [update-proof.md](${url}/blob/dev/docs/dev/update-proof.md#previous-desktop-installations):

1. Test the draft's installer on GitHub: \`gh workflow run ci.yml --ref dev -f cutover_tag=${tag}\`
2. Run the legacy draft screen scenario by hand on an isolated Windows desktop, with the app taken from that same installer.
3. Check that the window restored the fixture, that both reports from step 1 passed with the digest above, and that the Windows address and signature in the draft's \`latest.json\` match them.
4. Only then confirm it: \`gh variable set FABER_TAURI_VERIFIED_WINDOWS_INSTALLER --body ${digest}\`
5. Publish it: \`gh run rerun ${run} --failed\`

This issue closes by itself once the release, or a newer one, is public.`;
}

/** The tag whose "what's new" entries the notes of `tag` start after (see scripts/release-notes.mjs). */
export function notesBase(tag, all, nearest) {
  // A stable tells everything since the previous stable, since that is what its people last installed. A preview tells what
  // is new since the build before it, whichever channel that was.
  if (parse(tag).preview === null) return stables(all).find((other) => compare(other, tag) < 0) ?? '';
  return nearest();
}

function gh(...args) {
  return execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 * 1024 * 1024 }).trim();
}

/**
 * Where the releases come from: GitHub through `gh`, or the JSON file named by FABER_CHANNEL_RELEASES (the tests' stand-in,
 * rows of `{ tagName, isDraft, publishedAt, manifest }`). `manifest(tag)` is the parsed latest.json, or null when there is none.
 */
function releaseSource() {
  const file = process.env.FABER_CHANNEL_RELEASES;
  if (file) {
    const rows = JSON.parse(readFileSync(file, 'utf8'));
    return { rows, manifest: (tag) => rows.find((row) => row.tagName === tag)?.manifest ?? null };
  }
  const rows = JSON.parse(gh('release', 'list', '--exclude-drafts', '--limit', '200', '--json', 'tagName,isDraft,publishedAt'));
  const manifest = (tag) => {
    try {
      return JSON.parse(gh('release', 'download', tag, '--pattern', 'latest.json', '--output', '-'));
    } catch {
      return null;
    }
  };
  return { rows, manifest };
}

/** The stuck drafts right now, from the same place. Listing drafts needs a token that can write to the releases. */
function stuckNow() {
  const file = process.env.FABER_CHANNEL_RELEASES;
  const rows = JSON.parse(file ? readFileSync(file, 'utf8') : gh('release', 'list', '--limit', '200', '--json', 'tagName,isDraft'));
  const building = file
    ? rows.filter((row) => row.building).map((row) => row.tagName)
    : JSON.parse(gh('run', 'list', '--workflow', 'release.yml', '--limit', '50', '--json', 'headBranch,status'))
        .filter((run) => run.status !== 'completed')
        .map((run) => run.headBranch);
  return stuckDrafts(rows, building);
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

const allTags = () => git('tag', '--list', 'v*').split('\n').filter(Boolean);
const commitOf = (tag) => git('rev-parse', `${tag}^{commit}`);
const isAncestor = (a, b) => {
  try {
    git('merge-base', '--is-ancestor', a, b);
    return true;
  } catch {
    return false;
  }
};

/** The newest of the given release tags by the code it holds: a later commit wins, and on the same commit the higher version. */
export function newest(tags, commit = commitOf, ancestor = isAncestor) {
  return tags.reduce((best, tag) => {
    const [a, b] = [commit(best), commit(tag)];
    if (a === b) return compare(tag, best) > 0 ? tag : best;
    if (ancestor(a, b)) return tag;
    return best;
  });
}

/** Whether a commit between the two touched what ships and is a feat, fix or perf. */
function changedForPeople(from, to) {
  const range = `${git('rev-parse', '--verify', `${from}^{commit}`)}..${git('rev-parse', '--verify', `${to}^{commit}`)}`;
  return userFacing(git('log', '--no-merges', '--format=%s', range, '--', ...SHIPS).split('\n'));
}

function previewChange(last, sha) {
  if (last) {
    if (!git('diff', '--name-only', last, sha, '--', ...SHIPS)) return false;
    return changedForPeople(last, sha);
  }
  return userFacing(git('log', '--no-merges', '--format=%s', sha, '--', ...SHIPS).split('\n'));
}

function need(tag) {
  if (!parse(tag ?? '')) throw new Error(`not a release tag: ${tag}`);
  return tag;
}

function main([command, ...args]) {
  const tags = () => allTags();
  switch (command) {
    case 'kind':
      return parse(need(args[0])).preview === null ? 'stable' : 'preview';
    case 'next-preview':
      return nextPreview(tags());
    case 'due-preview': {
      const sha = args[0];
      if (!/^[0-9a-f]{40}$/.test(sha ?? '')) throw new Error('expected a full green base commit SHA');
      // A build that reached nobody covers no code. Its tag stays in `all`, so the next preview never takes its number.
      const stuck = stuckNow();
      const tagged = (...options) => git('tag', '--list', ...options, 'v*').split('\n').filter((tag) => tag && !stuck.includes(tag));
      const all = tags();
      const excluded = all.filter((tag) => !parse(tag) || stuck.includes(tag)).map((tag) => `--exclude=${tag}`);
      const last = releases(tagged('--merged', sha)).length
        ? git('describe', '--tags', '--abbrev=0', '--match=v*', ...excluded, sha)
        : null;
      const next = duePreview(all, tagged('--contains', sha), last, (last) => previewChange(last, sha));
      return next ?? process.exit(3);
    }
    case 'notes-base':
      return notesBase(need(args[0]), tags(), () => {
        try {
          return git('describe', '--tags', '--abbrev=0', '--match', 'v*', `${args[0]}^`);
        } catch {
          return '';
        }
      });
    case 'stuck-note':
      return stuckNote(need(args[0]), args[1], args[2], args[3]);
    case 'user-facing':
      return changedForPeople(args[0], args[1]) ? undefined : process.exit(3);
    case 'newest':
      return newest(args.map(need));
    case 'promotion': {
      const [stable] = stables(tags());
      let chosen = args[0] ? need(args[0]) : null;
      if (chosen && parse(chosen).preview === null) throw new Error(`${chosen} is already a stable tag`);
      if (!chosen) {
        const now = Math.floor(Date.now() / 1000);
        const source = releaseSource();
        chosen = pickPreview(publishedPreviews(source.rows), now, DAY, (tag) => completeManifest(source.manifest(tag), tag));
      }
      if (!chosen) return process.exit(3);
      const commit = commitOf(chosen);
      const target = stableOf(chosen);
      if (tags().includes(target) || (stable && compare(target, stable) <= 0)) return process.exit(3);
      if (stable) {
        // Nothing to ship when the stable already holds this code.
        if (isAncestor(commit, commitOf(stable))) return process.exit(3);
        // A weekly pick needs something a person can see; an urgent one named by hand does not.
        if (!args[0]) {
          if (!changedForPeople(commitOf(stable), commit)) return process.exit(3);
        }
      }
      return `${target} ${commit}`;
    }
    default:
      throw new Error(`unknown command: ${command}`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  try {
    const out = main(process.argv.slice(2));
    if (out !== undefined) process.stdout.write(`${out}\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  }
}
