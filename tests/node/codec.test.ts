// The file format: what the Rust engine wrote must come back byte for byte, and what it refused must still be refused.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { byteOrder, DecodeError, f32, f64, floatText, json, list, map, numberMap, str } from '../../src/shared/codec/codec.ts';
import { decode, encode, encodePretty, toWire, valueText } from '../../src/shared/codec/json.ts';
import { conversation, message, parked, plan, project, settings, waitingOn } from '../../src/shared/codec/model.ts';
import { globalMemory, localModel } from '../../src/shared/codec/store.ts';

test('floats are written as serde_json wrote them', () => {
  const cases: [number, string][] = [[1, '1.0'], [0, '0.0'], [-0, '-0.0'], [0.1, '0.1'], [100, '100.0'], [1e15, '1000000000000000.0'], [1e16, '1e+16'], [1.5e-6, '1.5e-6'], [0.00001, '0.00001'], [1.2345e20, '1.2345e+20'], [Number.NaN, 'null']];
  for (const [value, text] of cases) {
    assert.equal(floatText(value), text);
    assert.equal(encode(f64, value), text);
  }
});

test('a single-precision number keeps its short text', () => {
  assert.equal(encode(f32, Math.fround(0.8)), '0.8');
  assert.equal(encode(f32, 0.8), '0.8');
  assert.equal(encode(f32, 1), '1.0');
});

test('maps are written in byte order, also with keys JavaScript would move to the front', () => {
  const mapped = map(str);
  assert.equal(encode(mapped, { b: '1', a: '2', B: '3' }), '{"B":"3","a":"2","b":"1"}');
  assert.equal(encode(mapped, { b: 'x', 10: 'y', 9: 'z', '-1': 'w' }), '{"-1":"w","10":"y","9":"z","b":"x"}');
  assert.equal(encodePretty(mapped, { b: 'x', 10: 'y' }), '{\n  "10": "y",\n  "b": "x"\n}');
  assert.equal(encode(numberMap(str), { 10: 'a', 9: 'b' }), '{"9":"b","10":"a"}');
  assert.ok(byteOrder('\u{1F600}', '\uFFFD') > 0, 'a code point above the plane sorts last');
});

test('any JSON is written with its keys sorted at every level', () => {
  assert.equal(valueText({ b: [{ d: 1, c: null }], a: undefined }), '{"b":[{"c":null,"d":1}]}');
  assert.equal(encode(list(json), []), '[]');
  assert.equal(encodePretty(json, { a: [], b: {} }), '{\n  "a": [],\n  "b": {}\n}');
});

test('half of a surrogate pair never reaches a file', () => {
  assert.equal(encode(str, 'a\uD800b'), '"a\uFFFDb"');
});

test('a message keeps the order and the omissions of the file', () => {
  const text = '{"id":"m1","role":"assistant","text":"Hi","at":5,"vendor":"claude","tools":[{"id":"t","name":"Read","input":{"b":1,"a":2},"ok":true}],"status":"done","costUsd":1.0}';
  const read = decode(message, text);
  assert.equal(encode(message, read), text.replace('{"b":1,"a":2}', '{"a":2,"b":1}'));
  assert.equal('thinking' in read, false, 'an omitted field is an absent property');
  assert.equal(encode(message, { ...read, commits: [] }).includes('commits'), false, 'empty is left out');
});

test('runtime marks of a reply are sent but never read back', () => {
  const read = decode(message, '{"id":"m","role":"user","text":"","at":1,"openingSession":true}');
  assert.equal(read.openingSession, undefined);
  assert.equal(encode(message, { ...read, openingSession: true }).includes('"openingSession":true'), true);
});

test('what is required is required, and unknown words are refused', () => {
  assert.throws(() => decode(message, '{"id":"m","text":"","at":1}'), DecodeError);
  assert.throws(() => decode(message, '{"id":"m","role":"robot","text":"","at":1}'), (e: DecodeError) => e.at === 'role');
  assert.throws(() => decode(message, '{"id":"m","role":"user","text":"","at":-1}'), DecodeError);
  assert.throws(() => decode(message, '[]'), DecodeError);
});

test('a project keeps fields a newer Faber wrote, after its own and sorted', () => {
  const text = '{"id":"p","name":"N","path":"C:/x","separateCopies":false,"paused":true,"schedules":{"b":1.5},"zeta":1,"proof":[]}';
  const read = decode(project, text);
  assert.equal(encode(project, read), '{"id":"p","name":"N","path":"C:/x","separateCopies":false,"paused":true,"proof":[],"schedules":{"b":1.5},"zeta":1}');
  assert.equal(decode(project, '{"id":"p","name":"N","path":"C:/x"}').separateCopies, true);
});

test('old spellings are read as what they became', () => {
  assert.equal(decode(waitingOn, '{"since":1000}').until, 301_000);
  assert.equal(decode(waitingOn, '{"since":1000,"until":null}').until, 301_000);
  assert.equal(decode(waitingOn, '{"since":1000,"until":5}').until, 5);
  const held = '{"toolUseId":"t","tool":"Bash","label":"","at":1';
  assert.equal(decode(parked, `${held},"kind":""}`).kind, 'other');
  assert.equal(decode(parked, `${held}}`).kind, 'other');
});

test('defaults that are not zero', () => {
  assert.equal(decode(globalMemory, '{}').version, 1);
  const model = decode(localModel, '{"id":"a","name":"A","file":"a.gguf"}');
  assert.deepEqual([model.context, model.parallel, model.idleMinutes], [65_536, 1, 10]);
});

test('empty settings are an empty object, and a switch that is off stays when it is an option', () => {
  assert.equal(encodePretty(settings, decode(settings, '{}')), '{}');
  assert.equal(encode(settings, decode(settings, '{"notifications":false}')), '{"notifications":false}');
});

test('a conversation round-trips through the value that crosses to the screen', () => {
  const text = '{"id":"c","area":"chat","title":"T","createdAt":2,"updatedAt":3,"messages":[]}';
  const read = decode(conversation, text);
  assert.deepEqual(toWire(conversation, read), JSON.parse(encode(conversation, read)));
});

test('a small plan leaves its size out', () => {
  assert.throws(() => decode(plan, '{"steps":3}'), DecodeError);
});
