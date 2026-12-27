// The file format: what the Rust engine wrote must come back byte for byte, and what it refused must still be refused.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Codec, byteOrder, DecodeError, f32, f64, floatText, json, list, map, numberMap, str, u16, u64 } from '../../src/shared/codec/codec.ts';
import { decode, encode, encodePretty, encodeSorted, fromWire, toWire, valueText } from '../../src/shared/codec/json.ts';
import { conversation, message, modelProfile, parked, plan, project, settings, waitingOn } from '../../src/shared/codec/model.ts';
import { adoptions, globalMemory, learningRecords, localModel, vendorLedger } from '../../src/shared/codec/store.ts';
import { storageChoiceSaved } from '../../src/shared/codec/host.ts';
import { PROFILES } from '../../src/core/route.ts';
import type { ModelProfile } from '../../src/shared/model.ts';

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

test('a single-precision number crosses to the screen as the double Rust sent, and comes back short', () => {
  const profile = { ...PROFILES[0]!, secs: 0.7, cost: 11.003 };
  const wire = toWire(modelProfile, profile) as ModelProfile;
  assert.deepEqual([wire.secs, wire.cost], [0.699999988079071, 11.003000259399414]);
  assert.deepEqual(fromWire(modelProfile, wire), profile);
  assert.match(encode(modelProfile, wire), /"secs":0\.7,"cost":11\.003[,}]/);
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

const again = <T>(codec: Codec<T>, text: string): string => encode(codec, decode(codec, text));
const talk = (reply: string, more = ''): string => `{"id":"c","area":"chat","title":"T","createdAt":2,"updatedAt":3,"messages":[{"id":"m","role":"assistant","text":"Hi","at":5${reply}}]${more}}`;

test('a value that no longer counts leaves the message, and the conversation still opens', () => {
  const running = ',"checks":{"state":"running","passed":0}';
  assert.equal(again(conversation, talk(running)), again(conversation, talk('')));
  const box = (more: string): string => `,"wrapUp":{"recap":"r",${more}}`;
  assert.equal(
    again(conversation, talk(`${running}${box('"done":true,"outcome":"done"')}`)),
    again(conversation, talk(box('"done":false,"outcome":"needsYou","proof":{"confirmed":0,"total":0,"labelled":true}'))),
    'a done whose checks the close cut off is not verified, never a plain done',
  );
  assert.match(again(conversation, talk(`,"checks":{"state":"passed","passed":1}${box('"done":true')}`)), /"done":true/);
  const wrap = ',"wrapUp":{"recap":"r","done":true';
  assert.equal(again(conversation, talk(`${wrap},"present":"hologram"}`)), again(conversation, talk(`${wrap}}`)));
});

test('any JSON keeps its numbers as they were written', () => {
  const input = '{"a":1234567890123456789,"b":5.0,"c":1e+16,"d":-0.0,"e":[1.0,18446744073709551615,2],"f":{"g":2.50}}';
  const read = again(conversation, talk(`,"tools":[{"id":"t","name":"Read","input":${input},"ok":true}]`));
  assert.ok(read.includes('"input":{"a":1234567890123456789,"b":5.0,"c":1e+16,"d":-0.0,"e":[1.0,18446744073709551615,2],"f":{"g":2.5}}'), read);
  assert.equal(again(project, '{"id":"p","name":"N","path":"x","zeta":3.0}').endsWith('"zeta":3.0}'), true);
});

test('a small number in any JSON is written as serde writes it', () => {
  assert.equal(again(json, '{"a":0.000001,"b":0.5}'), '{"a":1e-6,"b":0.5}');
});

test('a number that changed is written as it is now', () => {
  const read = decode(json, '{"a":5.0,"b":5.0}') as { a: number };
  read.a = 6;
  assert.equal(encode(json, read), '{"a":6,"b":5.0}');
  assert.deepEqual(toWire(json, read), { a: 6, b: 5 });
});

test('settings with a number out of its range are refused whole, so no permission in them is believed', () => {
  assert.throws(() => decode(settings, '{"permissions":{"claude":"dontAsk"},"terminalFontSize":300}'), DecodeError);
  assert.throws(() => decode(settings, '{"terminalFontSize":12.0}'), DecodeError);
  assert.equal(again(settings, '{"terminalFontSize":12}'), '{"terminalFontSize":12}');
});

test('a whole number fits its type, both ways', () => {
  assert.throws(() => decode(u16, '70000'), DecodeError);
  assert.throws(() => encode(u16, -1), TypeError);
  assert.throws(() => decode(u64, '9007199254740993'), DecodeError);
  assert.throws(() => decode(list(u16), '[5.0]'), DecodeError);
  assert.equal(fromWire(u16, 5), 5, 'a refusal leaves nothing behind for the next value');
});

test('a time with a fraction, as Windows gives one, is written whole and never refuses its record', () => {
  assert.equal(encode(u64, 1798346142251.7354), '1798346142251');
  assert.equal(encode(u16, 0.4), '0');
  assert.equal(toWire(u64, 5.9), 5, 'the screen gets it too');
  for (const wrong of [Number.NaN, Number.POSITIVE_INFINITY, -1.5, 65_536.2]) assert.throws(() => encode(u16, wrong), TypeError);
});

test('the head of a big conversation has every key sorted and its floats kept', () => {
  const read = decode(conversation, talk(',"costUsd":1.0,"tools":[{"id":"t","name":"Read","input":{"z":2.0,"y":1},"ok":true}]'));
  assert.equal(encodeSorted(conversation, read), '{"area":"chat","createdAt":2,"id":"c","messages":[{"at":5,"costUsd":1.0,"id":"m","role":"assistant","text":"Hi","tools":[{"id":"t","input":{"y":1,"z":2.0},"name":"Read","ok":true}]}],"sessions":{},"title":"T","updatedAt":3}');
  assert.equal(encodeSorted(f32, 0.7), '0.699999988079071');
});

test('a map keyed by an enum follows the order Rust declares', () => {
  assert.equal(again(learningRecords, '{"lessons":["b"],"taste":["a"]}'), '{"taste":["a"],"lessons":["b"]}');
  assert.deepEqual(Object.keys(decode(adoptions, '{}')), []);
});

test('two spellings of one folder are one, in the order of their parts', () => {
  const saved = again(storageChoiceSaved, JSON.stringify({ folder: null, roots: ['F:\\a-b', 'F:\\a\\b', 'f:/a/b/'] }));
  assert.deepEqual(JSON.parse(saved).roots, ['F:\\a\\b', 'F:\\a-b']);
});

test('an unknown field may have any name', () => {
  assert.equal(again(project, '{"id":"p","name":"n","path":"x","__proto__":{"k":1},"a":1,"7":1}'), '{"id":"p","name":"n","path":"x","separateCopies":true,"7":1,"__proto__":{"k":1},"a":1}');
});

test('a ledger that never learned starts with one zero per hour of the week', () => {
  assert.equal(decode(vendorLedger, '{}').learned.mass.length, 168);
});
