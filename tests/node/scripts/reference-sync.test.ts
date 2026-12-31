// The mirror builder: its word table, its name rewriting, its text detection and its asar reader.
// node --test tests/node/scripts/reference-sync.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { extractAsar, isText, readAsarHeader, scrub, scrubName } from '../../../scripts/reference-sync.mjs';

test('scrub rewrites every vendor word in every case form', () => {
  assert.equal(
    scrub('Claude Code on claude.ai, Anthropic and Google, Antigravity with Gemini, Bedrock and Vertex AI, @ant/x, agyDesktopHelper'),
    'Hearth Code on hearth.ai, Meridian and Meridian, Orbit with Beacon, Mesa and Meridian Cloud, @meridian/x, orbitDesktopHelper',
  );
});

test('scrub leaves ordinary words alone', () => {
  assert.equal(scrub('agility and a google-eyed goat and ant and caption'), 'agility and a meridian-eyed goat and ant and caption');
});

test('scrubName rewrites the internal package scope', () => {
  assert.equal(scrubName('@ant'), '@meridian');
  assert.equal(scrubName('claude-native'), 'hearth-native');
  assert.equal(scrubName('index.chunk-bu2k7j8b.js'), 'index.chunk-bu2k7j8b.js');
});

test('scrub keeps the protobuf wire names while the product words around them change', () => {
  assert.equal(
    scrub('Google owns google/protobuf: google.protobuf.FeatureSet, google_protobuf and Google Maps'),
    'Meridian owns google/protobuf: google.protobuf.FeatureSet, google_protobuf and Meridian Maps',
  );
});

test('isText accepts text with rare NUL bytes and rejects binaries', () => {
  assert.equal(isText(Buffer.from('a'.repeat(1000) + '\0', 'utf8')), true);
  assert.equal(isText(Buffer.from('a\0'.repeat(3000), 'utf8')), false);
  assert.equal(isText(Buffer.from([0x1f, 0x8b, 0x08, 0x00, 0x00])), false);
});

/** Builds a minimal asar buffer: outer pickle, header pickle, packed files. */
function buildAsar(files: Record<string, string>): Buffer {
  const header = { files: { 'claude-app': { files: {} as Record<string, { size: number; offset: string }> } } };
  let offset = 0;
  const entries: Buffer[] = [];
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content, 'utf8');
    header.files['claude-app'].files[name] = { size: data.length, offset: String(offset) };
    entries.push(data);
    offset += data.length;
  }
  const json = Buffer.from(JSON.stringify(header), 'utf8');
  const aligned = (json.length + 3) & ~3;
  const stringPickleSize = 4 + aligned;
  const headerPickleSize = stringPickleSize + 4;
  const buf = Buffer.alloc(12 + stringPickleSize + offset);
  buf.writeUInt32LE(4, 0);
  buf.writeUInt32LE(headerPickleSize, 4);
  buf.writeUInt32LE(stringPickleSize, 8);
  buf.writeUInt32LE(json.length, 12);
  json.copy(buf, 16);
  let at = 12 + stringPickleSize;
  for (const data of entries) {
    data.copy(buf, at);
    at += data.length;
  }
  return buf;
}

test('extractAsar keeps the google/protobuf folder pair together', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'reference-sync-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const asar = join(dir, 'app.asar');
  writeFileSync(asar, buildAsar({ 'wkt/gen/google/protobuf/descriptor_pb.js': 'const p = "google.protobuf";' }));
  const out = join(dir, 'out');
  extractAsar(asar, out, {});
  const kept = join(out, 'hearth-app', 'wkt', 'gen', 'google', 'protobuf', 'descriptor_pb.js');
  assert.ok(existsSync(kept));
  assert.equal(readFileSync(kept, 'utf8'), 'const p = "google.protobuf";');
});

test('readAsarHeader and extractAsar round-trip a synthetic archive, scrubbing names and content', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'reference-sync-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const asar = join(dir, 'app.asar');
  writeFileSync(asar, buildAsar({ 'claude.ts': 'const x = "Anthropic Claude";', 'plain.json': '{"google":1}' }));

  const { header } = readAsarHeader(readFileSync(asar));
  assert.ok(header.files['claude-app']?.files?.['claude.ts']);

  const out = join(dir, 'out');
  const count = extractAsar(asar, out, {});
  assert.equal(count.files, 2);
  assert.equal(count.scrubbed, 2);
  // The directory claude-app and the file claude.ts change name; plain.json keeps its own name.
  assert.equal(count.renamed, 2);
  assert.equal(readFileSync(join(out, 'hearth-app', 'hearth.ts'), 'utf8'), 'const x = "Meridian Hearth";');
  assert.equal(readFileSync(join(out, 'hearth-app', 'plain.json'), 'utf8'), '{"meridian":1}');
});