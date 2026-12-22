import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PLATFORMS, parse } from './channel.mjs';

// Build a single manifest from the files on the draft release. Direct download URLs work for
// installed updaters, including versions that only accept the public GitHub release host.
export function manifest(repo, tag, notes, assets, signature, now = new Date()) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !parse(tag)) throw new Error('Invalid release');
  const version = tag.slice(1);
  const platforms = {};
  const names = {
    'windows-x86_64': `Faber_${version}_x64-setup.exe`,
    'darwin-aarch64': `Faber_${version}_aarch64.app.tar.gz`,
    'darwin-x86_64': `Faber_${version}_x64.app.tar.gz`,
    'linux-x86_64': `Faber_${version}_amd64.AppImage`,
  };
  for (const [platform, name] of Object.entries(names)) {
    // No Mac machine built it, or one stopped halfway (see PLATFORMS): its people stay on the version they have.
    const whole = (file) => assets.some((asset) => asset.name === file && asset.state === 'uploaded' && asset.size > 0);
    if (!PLATFORMS.includes(platform) && !(whole(name) && whole(`${name}.sig`))) {
      process.stderr.write(`::warning::No complete ${platform} bundle: the update manifest goes out without it.\n`);
      continue;
    }
    if (assets.filter((asset) => asset.name === name && asset.state === 'uploaded' && asset.size > 0).length !== 1) {
      throw new Error(`Missing or ambiguous update bundle: ${name}`);
    }
    const signed = signature(`${name}.sig`).trim();
    if (!signed) throw new Error(`Missing signature for ${name}`);
    platforms[platform] = { signature: signed, url: `https://github.com/${repo}/releases/download/${tag}/${name}` };
  }
  return { version, notes, pub_date: now.toISOString(), platforms };
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const [repo, tag, directory] = process.argv.slice(2);
  const read = (name) => readFileSync(join(directory, name), 'utf8');
  const result = manifest(repo, tag, read('notes.md'), JSON.parse(read('assets.json')), (name) => read(join('signatures', name)));
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}
