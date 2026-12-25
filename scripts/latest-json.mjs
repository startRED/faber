import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parse } from './channel.mjs';

// The manifest of a release, from the files on its draft. Direct download URLs work for installed updaters, including versions
// that only accept the public GitHub release host. Windows alone: release.yml's header says why.
export function manifest(repo, tag, notes, assets, signature, now = new Date()) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !parse(tag)) throw new Error('Invalid release');
  const version = tag.slice(1);
  const name = `Faber_${version}_x64-setup.exe`;
  if (assets.filter((asset) => asset.name === name && asset.state === 'uploaded' && asset.size > 0).length !== 1) {
    throw new Error(`Missing or ambiguous update bundle: ${name}`);
  }
  const signed = signature(`${name}.sig`).trim();
  if (!signed) throw new Error(`Missing signature for ${name}`);
  const url = `https://github.com/${repo}/releases/download/${tag}/${name}`;
  return { version, notes, pub_date: now.toISOString(), platforms: { 'windows-x86_64': { signature: signed, url } } };
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const [repo, tag, directory] = process.argv.slice(2);
  const read = (name) => readFileSync(join(directory, name), 'utf8');
  const result = manifest(repo, tag, read('notes.md'), JSON.parse(read('assets.json')), (name) => read(join('signatures', name)));
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}
