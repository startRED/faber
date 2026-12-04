import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { manifest } from './latest-json.mjs';

const tag = 'v1.2.3-preview.4';
const prefix = 'Faber_1.2.3-preview.4_';
const assets = ['x64-setup.exe', 'aarch64.app.tar.gz', 'x64.app.tar.gz', 'amd64.AppImage']
  .map((name) => ({ name: prefix + name, state: 'uploaded', size: 42 }));
const build = (files = assets, sign = (name) => `signed ${name}\n`) => manifest('startRED/faber', tag, 'Notes', files, sign);

test('the update manifest uses signed artifacts from the same tag and direct download URLs', () => {
  const feed = build();
  assert.equal(feed.version, tag.slice(1));
  assert.equal(feed.notes, 'Notes');
  assert.deepEqual(Object.keys(feed.platforms), ['windows-x86_64', 'darwin-aarch64', 'darwin-x86_64', 'linux-x86_64']);
  Object.values(feed.platforms).forEach((entry, i) => {
    assert.equal(entry.url, `https://github.com/startRED/faber/releases/download/${tag}/${assets[i].name}`);
    assert.equal(entry.signature, `signed ${assets[i].name}.sig`);
  });
});

test('a missing, incomplete or unsigned bundle holds the release in draft', () => {
  assert.throws(() => build(assets.slice(1)), /Missing or ambiguous update bundle/);
  assert.throws(() => build([...assets.slice(1), { ...assets[0], size: 0 }]), /Missing or ambiguous update bundle/);
  assert.throws(() => build(assets, () => ''), /Missing signature/);
});

test('both public channels stay behind the signed Windows installer proof', () => {
  const workflow = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const publish = workflow.split('\n  publish:\n')[1].split('\n  checksums:')[0];
  const gate = publish.indexOf('"$digest" != "$VERIFIED_INSTALLER"');
  assert.ok(gate > publish.indexOf('gh release upload'), 'the signed draft is available for verification');
  assert.match(publish.slice(gate), /exit 1[\s\S]*case "\$GITHUB_REF_NAME"/);
  assert.equal((publish.slice(gate).match(/-F draft=false/g) ?? []).length, 2);
  assert.match(publish, /VERIFIED_INSTALLER: \$\{\{ vars\.FABER_TAURI_VERIFIED_WINDOWS_INSTALLER \}\}/);
  assert.match(workflow.split('\n  manifest:\n')[1], /needs: \[create, publish\]/);
});

test('the signed release builds both Mac chips with one runner allocation', () => {
  const workflow = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8').replaceAll('\r', '');
  const build = workflow.split('\n  build:\n')[1].split('\n  publish:\n')[0];
  assert.equal([...build.matchAll(/- os: macos-latest/g)].length, 1);
  assert.match(build, /args: --target aarch64-apple-darwin/);
  assert.match(build, /if: runner\.os == 'macOS'[\s\S]+?args: --target x86_64-apple-darwin/);
});
