import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mask } from '../../../src/core/browser/mask.ts';

test('cards that add up are hidden and other numbers stay', () => {
  assert.equal(mask('pay 4242 4242 4242 4242 now'), 'pay [card number hidden] now');
  assert.equal(mask('4111-1111-1111-1111.'), '[card number hidden].');
  assert.equal(mask('5555555555554444'), '[card number hidden]');
  assert.equal(mask('Card 1 4242 4242 4242 4242'), 'Card 1 [card number hidden]');
  assert.equal(mask('4242 4242 4242 4242 123'), '[card number hidden] 123');
  assert.equal(mask('4242\u00a04242  4242.4242'), '[card number hidden]');
  for (const plain of ['4242 4242 4242 4241', 'order 1234567890', 'id 12345678901234567890123', 'ref a4242424242424242', 'call +55 11 91234 5678']) {
    assert.equal(mask(plain), plain);
  }
});

test('adjacent cards do not rescan the same digit groups', () => {
  const masked = mask(`before: ${'42 '.repeat(170_000)}\nafter`);
  assert.ok(masked.startsWith('before: [card number hidden]'));
  assert.ok(masked.split('[card number hidden]').length > 10_000);
  assert.ok(masked.endsWith('\nafter'));
});

test('keys and tokens are hidden and hashes and words stay', () => {
  for (const [text, shown] of [
    ['key sk-live-4eC39HqLyjWDarjtT1zdp7dc ok', 'key [secret hidden] ok'],
    ['token=ghp_16C7e42F292c6912E7710c838347Ae178B4a.', 'token=[secret hidden].'],
    ['AKIAIOSFODNN7EXAMPLE', '[secret hidden]'],
    ['https://x.com/reset/ghp_16C7e42F292c6912E7710c838347Ae178B4a', 'https://x.com/reset/[secret hidden]'],
    ['key_sk-live-4eC39HqLyjWDarjtT1zdp7dc', 'key_[secret hidden]'],
    ['ghp_16C7e42F292c\u200b6912E7710c838347Ae178B4a', '[secret hidden]'],
    ['Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.dBjftJeZ4CVPmB92K27uhbUJU1p1r', 'Bearer [secret hidden]'],
    ['k: Zm9vYmFyQmF6UXV4MTIzNDU2Nzg5MGFiY2RlZkdISUpLTE1O', 'k: [secret hidden]'],
  ] as const) {
    assert.equal(mask(text), shown);
  }
  for (const plain of [
    'commit 3f786850e387550fdab836ed7e6dc881de23001b', 'sha256 2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae',
    'the sk-learn package', 'https://docs.example.org/guide/getting-started-with-the-configuration-file', 'ghp_short',
  ]) {
    assert.equal(mask(plain), plain);
  }
});

test('a private key block goes whole and a public one stays', () => {
  const pem = 'before\n-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\nabc\n-----END RSA PRIVATE KEY-----\nafter';
  assert.equal(mask(pem), 'before\n[private key hidden]\nafter');
  assert.equal(mask('-----BEGIN PRIVATE KEY-----\nMIIE'), '[private key hidden]');
  const open = '-----BEGIN PUBLIC KEY-----\nMIIB\n-----END PUBLIC KEY-----';
  assert.equal(mask(open), open);
  assert.equal(mask(mask(pem)), mask(pem));
});
