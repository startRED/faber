import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { manifest } from './latest-json.mjs';

const tag = 'v1.2.3-preview.4';
const prefix = 'Faber_1.2.3-preview.4_';
const assets = ['x64-setup.exe', 'aarch64.app.tar.gz', 'x64.app.tar.gz', 'amd64.AppImage']
  .map((name) => ({ name: prefix + name, state: 'uploaded', size: 42 }));
const signatures = assets.map((asset) => ({ ...asset, name: `${asset.name}.sig` }));
const build = (files = [...assets, ...signatures], sign = (name) => `signed ${name}\n`) => manifest('startRED/faber', tag, 'Notes', files, sign);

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

test('a release GitHub had no Mac machine for still updates Windows and Linux', () => {
  const only = (files) => Object.keys(build(files).platforms);
  const required = [assets[0], assets[3]];
  assert.deepEqual(only(required), ['windows-x86_64', 'linux-x86_64']);
  // A Mac that stopped halfway leaves a bundle with no signature, or half a file: that chip is left out, the other stays.
  assert.deepEqual(only([...required, assets[1]]), ['windows-x86_64', 'linux-x86_64']);
  assert.deepEqual(only([...required, signatures[1]]), ['windows-x86_64', 'linux-x86_64']);
  assert.deepEqual(only([...required, { ...assets[1], size: 0 }, signatures[1], assets[2], signatures[2]]), ['windows-x86_64', 'darwin-x86_64', 'linux-x86_64']);
  const workflow = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8').replaceAll('\r', '');
  const publish = workflow.split('\n  publish:\n')[1].split('\n    steps:')[0];
  // It waits for the Mac job to end, however it ends; the two required systems must have passed.
  assert.match(publish, /needs: \[create, build, mac\]/);
  assert.match(publish, /if: always\(\) && !cancelled\(\) && needs\.create\.result == 'success' && needs\.build\.result == 'success'/);
  assert.match(workflow, /--jq \.draft\)" = false \]; then exit 0; fi[\s\S]+VERIFIED_INSTALLER/, 'adding the Mac later never makes an older release the latest');
  // A public release never gets another Windows or Linux file, and a Mac file already whole is never replaced under its signature.
  const build_ = workflow.split('\n  build:\n')[1].split('\n  mac:\n')[0];
  assert.match(build_, /--jq \.draft\)" = true \]/);
  assert.ok(build_.indexOf('--jq .draft') < build_.indexOf('tauri-action'));
  assert.equal([...workflow.matchAll(/if: steps\.have\.outputs\.(aarch64|x64) != 'true'/g)].length, 2);
  for (const job of ['checksums', 'manifest', 'main']) {
    // A job behind a cancelled one is skipped unless it says otherwise, even through a job that passed.
    assert.match(workflow.split(`\n  ${job}:\n`)[1].split('\n    steps:')[0], /if: always\(\) && !cancelled\(\) && needs\.publish\.result == 'success'/, job);
  }
  assert.match(workflow, /contains\(\["linux-x86_64", "windows-x86_64"\]\)/, 'the preview feed asks for the same two systems');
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

test('the Linux packages are built on the oldest system they open on', () => {
  const workflow = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8').replaceAll('\r', '');
  const systems = [...workflow.split('\n  build:\n')[1].split('\n  mac:\n')[0].matchAll(/^ +- os: (.+)$/gm)].map((m) => m[1]);
  assert.deepEqual(systems, ['windows-latest', 'ubuntu-22.04']);
});

test('the signed release builds both Mac chips with one runner allocation', () => {
  const workflow = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8').replaceAll('\r', '');
  const mac = workflow.split('\n  mac:\n')[1].split('\n  publish:\n')[0];
  assert.equal([...workflow.matchAll(/macos-15$/gm)].length, 1);
  assert.match(mac, /args: --target aarch64-apple-darwin[\s\S]+?args: --target x86_64-apple-darwin/);
});
