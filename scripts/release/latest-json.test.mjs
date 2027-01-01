import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { manifest } from './latest-json.mjs';

const tag = 'v1.2.3-preview.4';
const name = 'Faber_1.2.3-preview.4_x64-setup.exe';
const file = { name, state: 'uploaded', size: 42 };
const build = (files = [file], sign = (of) => `signed ${of}\n`) => manifest('startRED/faber', tag, 'Notes', files, sign);
const workflow = (of) => readFileSync(new URL(`../../.github/workflows/${of}.yml`, import.meta.url), 'utf8').replaceAll('\r', '');
/** The jobs of a workflow by name, each with its whole text. */
const jobs = (of) => Object.fromEntries(`\n${workflow(of).split('\njobs:\n')[1]}`.split(/\n(?=  [a-z]+:\n)/).slice(1).map((job) => [job.slice(2, job.indexOf(':')), job]));

test('the update manifest names the signed installer of the same tag by its direct address', () => {
  const feed = build();
  assert.equal(feed.version, tag.slice(1));
  assert.equal(feed.notes, 'Notes');
  assert.deepEqual(feed.platforms, {
    'windows-x86_64': { signature: `signed ${name}.sig`, url: `https://github.com/startRED/faber/releases/download/${tag}/${name}` },
  });
});

test('a missing, incomplete or unsigned installer holds the release in draft', () => {
  assert.throws(() => build([]), /Missing or ambiguous update bundle/);
  assert.throws(() => build([{ ...file, size: 0 }]), /Missing or ambiguous update bundle/);
  assert.throws(() => build([file], () => ''), /Missing signature/);
});

test('both public channels stay behind the proof of the signed installer and the owner', () => {
  const { build: made, upload, publish, manifest: preview, checksums, main } = jobs('release');
  assert.match(made, /uses: \.\/\.github\/workflows\/release-build\.yml/);
  assert.doesNotMatch(made, /trial/);
  assert.match(upload, /needs: \[create, build\]/);
  assert.ok(upload.indexOf('--jq .draft)" = true ]') < upload.indexOf('gh release upload'), 'a public release never gets another file');
  assert.match(publish, /needs: \[create, upload\]/);
  const gate = publish.indexOf('"$digest" != "$VERIFIED_INSTALLER"');
  assert.ok(gate > publish.indexOf('gh release upload'), 'the signed draft is available for verification');
  assert.match(publish.slice(gate), /exit 1[\s\S]*case "\$GITHUB_REF_NAME"/);
  assert.equal((workflow('release').match(/-F draft=false/g) ?? []).length, 2);
  assert.equal((publish.slice(gate).match(/-F draft=false/g) ?? []).length, 2);
  assert.match(publish, /VERIFIED_INSTALLER: \$\{\{ vars\.FABER_TAURI_VERIFIED_WINDOWS_INSTALLER \}\}/);
  for (const job of [preview, checksums]) assert.match(job, /needs: \[create, publish\]/);
  assert.match(main, /needs: publish\n/);
  assert.match(preview, /uses: \.\/\.github\/workflows\/channel-manifest\.yml/);
  assert.match(workflow('channel-manifest'), /has\("windows-x86_64"\)/);
});

test('the signing key reaches one step, on a machine that ran no package script, and never a trial', () => {
  const steps = (job) => job.split(/\n      - /);
  const all = jobs('release-build');
  const using = Object.entries(all).flatMap(([job, text]) => steps(text).filter((step) => step.includes('secrets.')).map((step) => [job, step]));
  assert.equal(using.length, 1);
  const [[job, step]] = using;
  assert.equal(job, 'sign');
  assert.match(step, /if: '!inputs\.trial'/);
  assert.match(step, /signer sign --app-version "\$VERSION"/);
  assert.ok(steps(all.sign).filter((other) => /npm (ci|install)/.test(other)).every((other) => other.includes('--ignore-scripts')));
  assert.match(all.prove, /needs: sign\n/);
  for (const text of [workflow('release-build'), workflow('release-trial')]) assert.doesNotMatch(text, /: write|gh release|GITHUB_TOKEN/);
  assert.doesNotMatch(workflow('release-trial'), /secrets/);
  assert.match(workflow('release-trial'), /branches: \['check\/ts-release-\*'\]/);
});
