import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { hearErrors, recordCrashes } from '../../../src/desktop/crashes.ts';
import { temporaryFolder } from '../temp.ts';

const EVENTS = ['unhandledRejection', 'uncaughtException', 'uncaughtExceptionMonitor'] as const;
/** What Faber listens with, called as Node would; the listeners go with the test. */
function heard(t: TestContext, dir: string): (event: (typeof EVENTS)[number], error: unknown) => void {
  const before = new Map(EVENTS.map((event) => [event, new Set<unknown>(process.listeners(event as 'exit'))]));
  const added = (event: string) => process.listeners(event as 'exit').filter((one) => !before.get(event as (typeof EVENTS)[number])?.has(one)) as unknown as ((error: unknown) => void)[];
  hearErrors();
  recordCrashes(dir, '3.0.0', 'abc');
  t.after(() => EVENTS.forEach((event) => added(event).forEach((one) => process.off(event as 'exit', one))));
  return (event, error) => added(event).forEach((one) => one(error));
}
const lines = (dir: string) => readFileSync(join(dir, 'crashes.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>);

test("the desktop's crashes, and promises nobody waited for, are recorded without what they quote", (t) => {
  const dir = temporaryFolder('crashes');
  const tell = heard(t, dir);
  tell('uncaughtExceptionMonitor', new TypeError('no such thing: "words of the person"'));
  tell('unhandledRejection', new Error('left alone'));
  assert.deepEqual(lines(dir).map(({ kind, version, commit, message }) => [kind, version, commit, message]), [
    ['panic', '3.0.0', 'abc', 'TypeError: no such thing: '], ['panic', '3.0.0', 'abc', 'Error: left alone'],
  ]);
});

test('nothing is recorded through a link, and Faber goes on to say why', (t) => {
  const dir = temporaryFolder('crashes-link');
  mkdirSync(join(dir, 'real'));
  symlinkSync(join(dir, 'real'), join(dir, 'link'), 'junction');
  heard(t, join(dir, 'link'))('uncaughtExceptionMonitor', new Error('x'));
  assert.equal(existsSync(join(dir, 'real', 'crashes.jsonl')), false);
});

test("an error nobody caught is heard here, so Electron opens no box with the person's folders in it", (t) => {
  const said: unknown[][] = [];
  t.mock.method(console, 'error', (...words: unknown[]) => void said.push(words));
  const before = process.listenerCount('uncaughtException');
  heard(t, temporaryFolder('crashes-box'))('uncaughtException', new Error('nobody caught it'));
  assert.equal(process.listenerCount('uncaughtException'), before + 1);
  assert.match(String(said[0]), /an error nobody caught:.*nobody caught it/);
});
