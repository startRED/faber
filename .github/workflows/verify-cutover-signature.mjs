import assert from 'node:assert/strict';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
const [, , installer, signature, config] = process.argv;
const keyValue = JSON.parse(readFileSync(config, 'utf8')).plugins.updater.pubkey;
const key = Buffer.from(Buffer.from(keyValue, 'base64').toString('utf8').trim().split(/\r?\n/)[1], 'base64');
const sig = Buffer.from(readFileSync(signature, 'utf8').trim(), 'base64').toString('utf8').trim().split(/\r?\n/);
assert.equal(key.length, 42);
assert.equal(key.subarray(0, 2).toString(), 'Ed');
const body = Buffer.from(sig[1], 'base64');
assert.equal(body.length, 74);
assert.equal(body.subarray(0, 2).toString(), 'ED');
assert.deepEqual(body.subarray(2, 10), key.subarray(2, 10));
const publicKey = createPublicKey({
  key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), key.subarray(10)]),
  type: 'spki', format: 'der',
});
const file = readFileSync(installer);
const hashed = createHash('blake2b512').update(file).digest();
const signatureBytes = body.subarray(10);
assert.ok(verify(null, hashed, publicKey, signatureBytes), 'Installer signature must match the app updater key');
assert.ok(sig[2].startsWith('trusted comment: '));
const trustedComment = sig[2].slice('trusted comment: '.length);
const proof = Buffer.concat([signatureBytes, Buffer.from(trustedComment)]);
assert.ok(verify(null, proof, publicKey, Buffer.from(sig[3], 'base64')), 'The trusted release metadata also needs a valid signature');
assert.ok(trustedComment.split('\t').includes('file:' + basename(installer)));
console.log(JSON.stringify({ file: basename(installer), bytes: file.length, sha256: createHash('sha256').update(file).digest('hex'), verified: true }));