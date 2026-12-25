import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { MAX_PER_HOUR, turnGuard } from '../../../src/channel/guard.ts';
import { dataFolder, fnv1a, pipeOf, secretFile } from '../../../src/channel/place.ts';
import { freshSecret, writeSecret } from '../../../src/channel/secret.ts';
import { eventLine, parseFromFaber, parseRequest, readLines, replyLine } from '../../../src/channel/wire.ts';
import { temporaryFolder } from '../temp.ts';

// ---- The wire

test('the channel echoes unsigned 64-bit ids as numbers', () => {
  const request = parseRequest('{"id":18446744073709551615,"cmd":"state"}');
  assert.ok(request);
  const line = replyLine(request.id, { ok: true });
  assert.equal(line, '{"id":18446744073709551615,"ok":true}');
  assert.deepEqual(parseFromFaber(line), { id: 18446744073709551615n, answer: { ok: true } });
  assert.equal(parseRequest('{"id":18446744073709551616,"cmd":"state"}'), undefined);
});

test('replies and events read back as written', () => {
  assert.deepEqual(parseFromFaber(replyLine(3, { ok: { a: 1 } })), { id: 3, answer: { ok: { a: 1 } } });
  assert.deepEqual(parseFromFaber(replyLine(4, { error: { key: 'error.x' } })), { id: 4, answer: { error: { key: 'error.x' } } });
  const whole = { error: { key: 'error.reach.ask', detail: 'context', data: { request: 'r1' } } };
  assert.equal(replyLine(5, whole), '{"id":5,"err":"error.reach.ask","detail":"context","data":{"request":"r1"}}');
  assert.deepEqual(parseFromFaber(replyLine(5, whole)), { id: 5, answer: whole });
  assert.deepEqual(parseFromFaber(eventLine('{"type":"list"}')), { event: { type: 'list' } });
  for (const none of ['{"id":1}', 'not json', 'null', '[]']) assert.equal(parseFromFaber(none), undefined);
  assert.deepEqual(parseRequest('{"id":1,"cmd":"state"}'), { id: 1, cmd: 'state', args: null });
});

const linesOf = async (parts: readonly (string | Buffer)[], limit = 1000): Promise<string[]> => {
  const source = async function* () {
    for (const part of parts) yield Buffer.from(part as string);
  };
  const lines: string[] = [];
  for await (const line of readLines(source(), limit)) lines.push(line);
  return lines;
};
test('a request of too many values is none, and the largest honest ones are read', () => {
  const asks = (args: unknown): string => JSON.stringify({ id: 1, cmd: 'tools_replace', args });
  const named = (count: number): string => asks(Object.fromEntries(Array.from({ length: count }, (_, i) => [`k${i}`, 1])));
  assert.ok(!parseRequest(named(10_001)));
  assert.ok(parseRequest(named(9_000)));
  assert.ok(!parseRequest(asks({ x: Array(60_000).fill({}) })));
  assert.ok(parseRequest(asks({ plan: { selection: Array(40_000).fill(255) } })), 'a file as its bytes');
  assert.ok(parseRequest(asks({ req: { text: ',:{'.repeat(300_000) } })), 'a long text is one value');
});

test('lines end at a line feed, drop the carriage return and keep the last one without an end', async () => {
  assert.deepEqual(await linesOf(['one\r\ntwo\nthr', 'ee']), ['one', 'two', 'three']);
  assert.deepEqual(await linesOf(['a\u2028b\n\n']), ['a\u2028b', '']);
  const word = Buffer.from('é');
  assert.deepEqual(await linesOf([word.subarray(0, 1), word.subarray(1), '\n']), ['é']);
  await assert.rejects(linesOf([Buffer.from([0xc3, 0x0a])]));
});
test('a line past the limit is refused as soon as it is, however small its pieces', async () => {
  assert.deepEqual(await linesOf(['x'.repeat(10), '\n'], 10), ['x'.repeat(10)]);
  await assert.rejects(linesOf(Array.from({ length: 11 }, () => 'x'), 10), RangeError);
});

// ---- The place

test('the pipe is named with FNV-1a, which never changes, and one folder written two ways is one pipe', () => {
  assert.equal(fnv1a(''), 0xcbf29ce484222325n);
  assert.equal(fnv1a('a'), 0xaf63dc4c8601ec8cn);
  const one = pipeOf('C:\\Users\\A\\AppData\\Roaming\\Faber');
  assert.equal(one, pipeOf('c:/users/a/appdata/roaming/faber/'));
  assert.notEqual(one, pipeOf('C:\\Users\\B\\AppData\\Roaming\\Faber'));
  assert.match(one, /^\\\\\.\\pipe\\faber-[0-9a-f]{16}$/);
});
test('the data folder is the one the app uses', () => {
  assert.equal(dataFolder({ APPDATA: 'C:\\R' }, 'win32'), join('C:\\R', 'Faber'));
  assert.equal(dataFolder({ APPDATA: 'C:\\R', FABER_DATA_DIR: 'D:\\x' }, 'win32'), 'D:\\x');
  assert.equal(dataFolder({}, 'win32'), undefined);
});

// ---- The secret and the tokens

test('a secret is new on every run and replaces the last one whole in its file', { skip: process.platform !== 'win32' }, async () => {
  const data = temporaryFolder('secret');
  const [one, two] = [freshSecret(), freshSecret()];
  assert.notEqual(one.hex, two.hex);
  await writeSecret(data, one);
  await writeSecret(data, two);
  assert.equal(readFileSync(secretFile(data), 'utf8'), two.hex);
  assert.deepEqual(readdirSync(dirname(secretFile(data))), ['secret'], 'no part is left behind');
});
test('a secret that cannot be put in place leaves no copy of itself', { skip: process.platform !== 'win32' }, async () => {
  const data = temporaryFolder('secret');
  mkdirSync(join(secretFile(data), 'in the way'), { recursive: true });
  writeFileSync(join(secretFile(data), 'in the way', 'x'), '');
  await assert.rejects(writeSecret(data, freshSecret()));
  assert.deepEqual(readdirSync(dirname(secretFile(data))), ['secret']);
});
test('nothing but the exact secret is said', () => {
  const secret = freshSecret();
  assert.ok(secret.saidBy(secret.hex.toUpperCase()));
  for (const wrong of ['', '00', '0'.repeat(64), `${secret.hex.slice(1)}x`, `${secret.hex}0`, `${secret.hex}\n0`]) assert.equal(secret.saidBy(wrong), false, wrong);
});
test('a token names its conversation only under the secret that made it', () => {
  const [secret, other] = [freshSecret(), freshSecret()];
  const token = secret.token('c-1.é/x');
  assert.equal(secret.sessionOf(token)?.conversation, 'c-1.é/x');
  assert.equal(other.sessionOf(token), undefined);
  assert.equal(other.made(token), false);
  const [, payload = '', tag = ''] = token.split('.');
  assert.equal(Buffer.from(payload, 'base64url').length, 32);
  assert.notEqual(token, secret.token('c-1.é/x'));
  for (const bad of ['', 'fa1', 'fa1..', 'fa2.YQ.YQ', `${token}.x`, token.replace('fa1', 'fa0'), `fa1.${Buffer.from('c-2').toString('base64url')}.${tag}`, `fa1.${payload}=.${tag}`]) {
    assert.equal(secret.sessionOf(bad), undefined, bad);
    assert.equal(secret.made(bad), false, bad);
  }
});
test('a tag made with the secret alone opens nothing: only a token given in this run does', () => {
  const secret = freshSecret(Buffer.alloc(32, 0x0b));
  const payload = Buffer.alloc(32, 7).toString('base64url');
  const tag = createHmac('sha256', Buffer.alloc(32, 0x0b)).update(`faber agent\0${payload}`).digest('base64url');
  assert.ok(secret.made(`fa1.${payload}.${tag}`), 'the tag is HMAC-SHA256 with the label');
  assert.equal(secret.sessionOf(`fa1.${payload}.${tag}`), undefined);
});
test('revoking one session never brings it back, and leaves the next one of its conversation', () => {
  const secret = freshSecret();
  const [first, next] = [secret.token('one'), secret.token('one')];
  const session = secret.sessionOf(first);
  secret.revoke(first);
  secret.revoke(first);
  assert.equal(session?.revoked.aborted, true);
  assert.deepEqual([secret.made(first), secret.sessionOf(first), secret.sessionOf(next)?.conversation], [true, undefined, 'one']);
});

// ---- The limits on turns

const START = 1000;
test('an AI runs two turns at once, and a third waits until one ends', () => {
  const guard = turnGuard();
  guard.answered(guard.admit(START)!, 'start_conversation', { req: {} }, 'c1');
  guard.answered(guard.admit(START)!, 'start_conversation', { id: 'c2' }, null);
  assert.equal(guard.admit(START), undefined);
  guard.running(['c2', 'person']);
  assert.ok(guard.admit(START), 'c1 ended, and the person\'s own turn does not count');
});
test('a turn that a message starts counts for the conversation it went to, whatever else the request says', () => {
  const guard = turnGuard();
  guard.answered(guard.admit(START)!, 'message_conversation', { id: 'c1', conversationId: 'none' }, 'Sent. Its answer comes later.');
  guard.answered(guard.admit(START)!, 'resume_conversation', { id: 'c2' }, 'It goes on.');
  guard.running(['c1', 'c2']);
  assert.equal(guard.admit(START), undefined, 'both still run');
  guard.running(['c2']);
  assert.ok(guard.admit(START));
});
test('turns sent together count before their answers, and a refused one frees its place', () => {
  const guard = turnGuard();
  const one = guard.admit(START)!;
  guard.admit(START);
  assert.equal(guard.admit(START), undefined);
  guard.answered(one, 'start_conversation', {});
  assert.ok(guard.admit(START));
});
test('at most twenty turns start in an hour, and a refused request gives back its place', () => {
  const guard = turnGuard();
  for (let i = 0; i < MAX_PER_HOUR * 2; i++) {
    const ticket = guard.admit(START)!;
    guard.refund(ticket);
    guard.answered(ticket, 'start_conversation', {});
  }
  for (let i = 0; i < MAX_PER_HOUR; i++) guard.answered(guard.admit(START)!, 'start_conversation', {});
  assert.equal(guard.admit(START + 60_000), undefined);
  assert.ok(guard.admit(START + 3_600_000));
});
test('a turn that ended before its answer came does not count, and a list from before it began frees nothing', () => {
  const guard = turnGuard();
  const quick = guard.admit(START)!;
  guard.running(['c1']);
  guard.running([]);
  guard.answered(quick, 'start_conversation', {}, 'c1');
  guard.answered(guard.admit(START)!, 'start_conversation', {}, 'c2');
  const third = guard.admit(START);
  assert.ok(third, 'only c2 runs');
  guard.running(['person', 'c2']);
  guard.answered(third, 'start_conversation', {}, { id: 'c3' });
  assert.equal(guard.admit(START), undefined, 'c2 and c3 still run');
});
