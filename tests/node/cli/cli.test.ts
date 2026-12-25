import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { test } from 'node:test';
import { ChannelError } from '../../../src/channel/client.ts';
import { pipeOf } from '../../../src/channel/place.ts';
import { freshSecret, writeSecret } from '../../../src/channel/secret.ts';
import { parseArgs } from '../../../src/cli/args.ts';
import { START_WAIT, waitForStarted } from '../../../src/cli/connect.ts';
import { jsonText, Stop } from '../../../src/cli/out.ts';
import { VERBS } from '../../../src/cli/verbs.ts';
import { LANGUAGES, wordsIn } from '../../../src/cli/words.ts';
import { exportedCommands } from '../../../src/contract/info.ts';
import { testClock } from '../../../src/lib/clock.ts';
import { listenUserPipe } from '../../../src/native/index.ts';
import { temporaryFolder } from '../temp.ts';
import { type Answers, faber, type Json, once, refuse, serve, windows } from './support.ts';

test('flags may come anywhere, take a value as they always did, and an unknown one is refused', () => {
  const args = parseArgs(['send', '--to=c1', 'hi', '--wait', '--timeout', '5', '--', '--human'])!;
  assert.deepEqual([args.words, args.value('to'), args.on('wait'), args.number('timeout')], [['send', 'hi', '--human'], 'c1', true, 5]);
  assert.ok(parseArgs(['-h'])!.on('help'));
  for (const wrong of [['--bad'], ['--id'], ['--id='], ['--id', '--json'], ['--json=1']]) assert.equal(parseArgs(wrong), undefined, wrong.join(' '));
  for (const wrong of ['x', '-1', '1.5', '1e3', '99999999999999999999']) assert.equal(parseArgs([`--limit=${wrong}`])!.number('limit', 7), undefined, wrong);
});

test('JSON comes out with its names in order, whatever they look like', () => {
  assert.equal(jsonText({ b: 1, a: [{ 9: null, 10: 'é"\n' }], gone: undefined }), '{"a":[{"10":"é\\"\\n","9":null}],"b":1}');
});

test('every language of the screen speaks here, and each has the words of the command line', async () => {
  const files = readdirSync(new URL('../../../ui/locales/', import.meta.url)).filter((name) => name.endsWith('.ts')).map((name) => name.slice(0, -3));
  assert.deepEqual([...LANGUAGES].sort(), files.sort());
  const { en } = await import('../../../ui/locales/en.ts');
  for (const language of LANGUAGES) {
    const words = await wordsIn(language);
    for (const key of Object.keys(en).filter((name) => name.startsWith('cli.'))) assert.notEqual(words(key), key, `${language}: ${key}`);
  }
  const [german, english] = [await wordsIn('de-AT'), await wordsIn('ja')];
  assert.notEqual(german('cli.done'), english('cli.done'));
  assert.equal(english('cli.done'), 'Done.');
  assert.equal(english('nothing.like.it'), 'nothing.like.it');
});

test('each verb sends commands of the table', () => {
  const table = new Set(exportedCommands().map(({ name }) => name));
  for (const [verb, { calls }] of Object.entries(VERBS)) for (const name of calls) assert.ok(table.has(name), `${verb}: ${name}`);
});

test('a start that never opens the channel is not running; a greeting that never ends gets no more time', async () => {
  const run = async (dial: () => Promise<unknown>, clock = testClock()) => {
    const ended = waitForStarted(dial, clock).then(() => 'reached', (e: unknown) => (e as Stop).key);
    let answer: string | undefined;
    void ended.then((key) => (answer = key));
    while (answer === undefined && clock.now() < 2 * START_WAIT) {
      await new Promise((done) => setImmediate(done));
      if (answer === undefined) clock.tick(50);
    }
    return [answer, clock.now()];
  };
  const [key, at] = await run(() => Promise.reject(new ChannelError('NotFound')));
  assert.deepEqual([key, at], ['cli.error.noFaber', START_WAIT]);
  const clock = testClock();
  assert.deepEqual(await run(() => (clock.now() < 9000 ? Promise.reject(new ChannelError('NotFound')) : new Promise(() => {})), clock), ['cli.error.channel', START_WAIT]);
  assert.deepEqual((await run(() => Promise.reject(new ChannelError('Refused', 'error.channel.revoked'))))[0], 'error.channel.revoked');
  // The new Faber listens a moment before its secret takes the place of the last run's.
  const said = [new ChannelError('NotFound'), new ChannelError('Refused', 'error.channel.secret')];
  assert.equal((await run(() => (said.length ? Promise.reject(said.shift()!) : Promise.resolve('client'))))[0], 'reached');
});

test('each verb sends its arguments as they always were', windows, async () => {
  const cases: [string[], string, string, unknown][] = [
    [['list', '--state', 'working,waiting', '--all', '--project', 'p1', '--family', 'c1', '--query', 'site', '--limit', '3'], '', 'conversations', { state: ['working', 'waiting'], archived: false, projectId: 'p1', family: 'c1', query: 'site', limit: 3 }],
    [['read', 'c1'], '', 'conversation', { id: 'c1', last: 20 }],
    [['read', 'c1', '--from', '2'], '', 'conversation', { id: 'c1', from: 2, limit: 1 }],
    [['read', 'c1', '--from', '2', '--limit', '5'], '', 'conversation', { id: 'c1', from: 2, limit: 5 }],
    [['start', 'Work', '-', '--ai', 'auto', '--kind', 'research', '--difficulty', 'hard', '--scope', 'open', '--keep-going'], 'brief', 'start_conversation', { title: 'Work', brief: 'brief', ai: 'auto', model: null, effort: null, step: null, keepGoing: true, kind: 'research', difficulty: 'hard', scope: 'open' }],
    [['message', 'c1', 'hello'], '', 'message_conversation', { id: 'c1', message: 'hello' }],
    [['resume', 'c1'], '', 'resume_conversation', { id: 'c1', message: null }],
    [['mark-waiting', '--on', 'c1,c2', '--note', 'checks'], '', 'mark_waiting', { on: ['c1', 'c2'], note: 'checks' }],
    [['wake', 'c1', '--since', '5', '--until', '300005'], '', 'wake_wait', { id: 'c1', since: 5, until: 300005 }],
    [['stop', 'c1'], '', 'interrupt', { id: 'c1' }],
    [['archive', 'c1'], '', 'archive', { id: 'c1', on: true }],
    [['unpin', 'c1'], '', 'pin', { id: 'c1', on: false }],
    [['send', '--', '--human'], '', 'send', { req: { text: '--human', area: 'chat', images: [], files: [], choice: { vendor: 'auto' } } }],
    [['send', 'go', '--project', 'p1', '--to', 'c1', '--effort', 'low'], '', 'send', { req: { text: 'go', area: 'project', images: [], files: [], choice: { vendor: 'auto', effort: 'low' }, conversationId: 'c1', projectId: 'p1' } }],
    [['call', 'anything', '-'], '{"x":1}', 'anything', { x: 1 }],
    [['asks'], '', 'asks', {}],
  ];
  const served = await serve({ continue_closed: () => null });
  try {
    for (const [args, stdin, command, expected] of cases) {
      served.calls.length = 0;
      const ran = await faber(served.data, args, { stdin });
      assert.equal(ran.code, 0, ran.stdout);
      assert.deepEqual(served.calls, [[command, expected]], args.join(' '));
    }
  } finally {
    served.close();
  }
});

test('what cannot be right is refused before anybody is asked', async () => {
  const folder = temporaryFolder('cli');
  const wrong = [
    ['list', '--bad'], ['list', '--archived', '--all'], ['list', '--limit', 'x'], ['list', '--wait'], ['read'], ['read', 'c1', '--limit', '3'], ['read', 'c1', '--from', '0'],
    ['read', 'c1', '--from', '2', '--last', '1'], ['read', 'c1', '--from', '2', '--limit', '11'], ['wake', 'c1', '--since', '5'], ['wake', 'c1', '--since', '5', '--until', '5'],
    ['search', 'x', '--area', 'everywhere'], ['send', 'x', '--effort', 'max'], ['send', 'x', '--vendor', 'other'], ['nothing'], ['toString'], ['mcp', 'x'], ['call', 'x', '{}', 'y'],
  ];
  for (const args of wrong) {
    const ran = await faber(folder, args);
    assert.deepEqual([ran.code, ran.lines], [2, [{ error: 'cli.error.usage', message: 'Invalid command or arguments.' }]], args.join(' '));
  }
  assert.equal((await faber(folder, ['status'])).code, 3);
  assert.equal((await faber(folder, ['status'])).lines[0].error, 'cli.error.noFaber');
  assert.equal((await faber(folder, ['status'], { start: true, env: { FABER_AGENT_DEPTH: '1' } })).lines[0].error, 'cli.error.noFaber', 'an AI starts no Faber');
  assert.equal((await faber(folder, ['status'], { start: true })).lines[0].error, 'cli.error.noFaber', 'there is no program to start');
});

test('text that is not text, or arguments that are no object, are refused', windows, async () => {
  const served = await serve();
  try {
    assert.equal((await faber(served.data, ['send', '-'], { stdin: new Uint8Array([0xff]) })).code, 2);
    for (const given of ['[1]', 'null', '{']) assert.equal((await faber(served.data, ['call', 'x', given])).code, 2, given);
    assert.deepEqual(served.calls, []);
  } finally {
    served.close();
  }
});

test('each refusal has its exit code, its reason and the request that waits', windows, async () => {
  const answers: Answers = { ask: refuse('error.reach.ask', undefined, { request: 'abcd1234' }), person: refuse('error.reach.person'), refuse: refuse('error.test.refused', 'The request cannot go ahead.') };
  const [ask, person, refused] = [await once(answers, ['call', 'ask']), await once(answers, ['call', 'person']), await once(answers, ['call', 'refuse'])];
  assert.deepEqual([ask.code, ask.stdout], [4, '{"error":"error.reach.ask","request":"abcd1234"}\n']);
  assert.equal(person.code, 4);
  assert.deepEqual([refused.code, refused.stdout], [1, '{"detail":"The request cannot go ahead.","error":"error.test.refused","message":"Faber refused the request."}\n']);
  const [told, waits] = [await once(answers, ['call', 'refuse', '--human']), await once(answers, ['call', 'ask'], { terminal: true })];
  assert.deepEqual([told.code, told.stdout], [1, '']);
  assert.ok(told.stderr.includes('\nThe request cannot go ahead.\n'));
  assert.match(waits.stderr, /: abcd1234\n$/);
});

test('a person reads words, a program reads JSON, and --human wins', windows, async () => {
  const wake = ['wake', 'c1', '--since', '5', '--until', '300005'];
  const answers: Answers = { wake_wait: () => ({ state: 'blocked', reason: 'reason.wait.stopped' }), send: () => 'c1', archive: () => null, conversation_markdown: () => ({ markdown: '# Example\n' }) };
  assert.equal((await once(answers, wake)).stdout, '{"reason":"reason.wait.stopped","state":"blocked"}\n');
  const human = (await once(answers, [...wake, '--human'])).stdout;
  assert.ok(!human.includes('reason.wait.stopped') && !human.includes('blocked') && human.split('\n').length === 3, human);
  assert.equal((await once(answers, ['send', 'hello', '--json', '--human'])).stdout, 'c1\n');
  assert.equal((await once(answers, ['archive', 'c1'])).stdout, 'null\n');
  assert.equal((await once(answers, ['export', 'c1'])).stdout, '{"markdown":"# Example\\n"}\n');
  assert.equal((await once(answers, ['export', 'c1', '--human'])).stdout, '# Example\n');
});

test('what an AI wrote cannot steer the person\'s terminal', windows, async () => {
  const evil = 'a\x1b[2J\x1b]52;c;eA==\x07\x9b1m\u202eb\rc';
  const mark = '\ufffd';
  const safe = `a${mark}[2J${mark}]52;c;eA==${mark}${mark}1m${mark}b${mark}c`;
  const answers: Answers = {
    conversations: () => [{ id: 'c1', title: evil }],
    conversation_markdown: () => ({ markdown: `${evil}\r\n\tend\n` }),
    search_messages: () => ({ ready: true, hits: [{ conversationId: 'c1', title: evil, snippet: 's' }] }),
    pin: refuse('error.session.refused', evil),
  };
  assert.ok((await once(answers, ['list', '--human'])).stdout.includes(`: ${safe}\n`));
  assert.equal((await once(answers, ['export', 'c1', '--human'])).stdout, `${safe}\r\n\tend\n`);
  assert.ok((await once(answers, ['search', 'x', '--human'])).stdout.includes(`c1  ${safe}  s\n`));
  assert.ok((await once(answers, ['call', 'pin', '{"id":"c1","on":false}', '--human'])).stderr.includes(`${safe}\n`));
  assert.equal(JSON.parse((await once(answers, ['export', 'c1'])).stdout).markdown, `${evil}\r\n\tend\n`, 'a program gets the text as it is');
});

test('a started conversation says who the child is first, in both modes', windows, async () => {
  const answers: Answers = { start_conversation: () => 'c1' };
  for (const args of [['start', 'Work', 'brief'], ['call', 'start_conversation', '{"title":"Work","brief":"brief"}']]) {
    assert.equal((await once(answers, args)).stdout, '{"childId":"c1","event":"conversation_started"}\n');
    assert.equal((await once(answers, [...args, '--human'])).stdout, '{"childId":"c1","event":"conversation_started"}\nc1\n');
  }
});

test('a search reads both areas, and all of them must be ready', windows, async () => {
  const answers: Answers = { search_messages: ({ area }) => ({ ready: area === 'chat', hits: [{ conversationId: area, title: 'T', snippet: 's' }] }) };
  const both = await once(answers, ['search', 'hello', 'world']);
  assert.deepEqual([both.lines[0].ready, both.lines[0].hits.length], [false, 2]);
  const projects = await once(answers, ['search', 'hello', 'world', '--area', 'projects', '--human']);
  assert.deepEqual(projects.calls, [['search_messages', { query: 'hello world', area: 'project' }]]);
  assert.equal(projects.stdout, 'project  T  s\n');
});

test('continuing needs a turn that was cut', windows, async () => {
  const cut = await once({ conversation: () => ({ interruptedTurn: 't1' }) }, ['continue', 'c1']);
  assert.deepEqual(cut.calls[1], ['continue_closed', { id: 'c1', turnId: 't1' }]);
  const none = await once({ conversation: () => ({}) }, ['continue', 'c1']);
  assert.deepEqual([none.code, none.lines[0].error], [1, 'cli.error.noTurn']);
});

test('the help needs no Faber, and shows the page of one verb', async () => {
  const folder = temporaryFolder('cli');
  const all = await faber(folder, ['help', '--json']);
  assert.equal(all.code, 0);
  assert.deepEqual(all.lines[0].commands, JSON.parse(JSON.stringify(exportedCommands())));
  assert.deepEqual(all.lines[0].verbs.map((verb: Json) => verb.name), Object.keys(VERBS));
  assert.deepEqual((await faber(folder, ['help', 'read'])).lines[0].commands.map((command: Json) => command.name), ['conversation']);
  assert.match((await faber(folder, ['help', 'read', '--human'])).stdout, /^read {2}\S.*\nconversation \[\["id","String"\]/);
  assert.equal((await faber(folder, ['help', 'nothing'])).code, 2);
});

test('an older Faber never answers something else than what was asked', windows, async () => {
  const older = await serve({}, [
    { name: 'conversation', inputSchema: { properties: { id: { type: 'string' }, last: { type: 'integer' } } } },
    { name: 'conversations', inputSchema: { properties: { state: { type: 'array', items: { type: 'string' } } } } },
    { name: 'conversation_command_results', inputSchema: { properties: {} } },
  ]);
  try {
    for (const args of [['read', 'c1', '--from', '2'], ['list', '--state', 'failed,interrupted'], ['call', 'conversation_command_results', '{"runningOnly":true}']]) {
      const ran = await faber(older.data, args);
      assert.deepEqual([ran.code, ran.lines[0].error], [1, 'cli.error.refused'], args.join(' '));
    }
    assert.deepEqual(older.calls, []);
    for (const args of [['read', 'c1', '--last', '1'], ['list', '--state', 'running'], ['call', 'conversation_command_results', '{"runningOnly":false}']]) assert.equal((await faber(older.data, args)).code, 0);
  } finally {
    older.close();
  }
  assert.equal((await once({ conversations: () => [] }, ['list', '--state', 'failed,interrupted'])).code, 0);
});

test('a Faber that is there but silent is told apart from none, and nothing is started', windows, async () => {
  const folder = temporaryFolder('cli');
  await writeSecret(folder, freshSecret());
  const listening = await listenUserPipe(pipeOf(folder), ({ socket }) => {
    socket.on('error', () => {});
    socket.once('data', () => socket.destroy());
  });
  try {
    const ran = await faber(folder, ['status'], { start: true, env: { FABER_APP: 'missing.exe' } });
    assert.deepEqual([ran.code, ran.lines[0].error], [3, 'cli.error.channel']);
  } finally {
    listening.close();
  }
});

test('send --wait prints the conversation, then how it ended', windows, async () => {
  let state = 'working';
  const served = await serve({
    send: () => 'c1',
    conversation: ({ id }) => {
      const now = state;
      if (now === 'working') setTimeout(() => ((state = 'concluded'), served.say({ type: 'running' })), 20);
      return { id, state: now };
    },
  });
  try {
    const ran = await faber(served.data, ['send', 'hello', '--wait']);
    assert.deepEqual([ran.code, ran.lines], [0, ['c1', { id: 'c1', state: 'concluded' }]]);
  } finally {
    served.close();
  }
});

test('a wait ends with each ending, and goes on for people and children until its time is over', windows, async () => {
  const answers: Answers = { conversation: ({ id }) => ({ id, state: id }) };
  for (const state of ['concluded', 'ended', 'interrupted', 'stopped', 'failed']) assert.equal((await once(answers, ['wait', state])).stdout, `{"id":"${state}","state":"${state}"}\n`);
  for (const state of ['working', 'waiting', 'new']) {
    const ran = await once(answers, ['wait', state, '--timeout', '1']);
    assert.deepEqual([ran.code, ran.lines, ran.calls.length], [5, [{ id: state, state }], 1], 'no new read while nothing changed');
  }
  const stalled = await once({ conversation: () => new Promise(() => {}) }, ['wait', 'c1', '--timeout', '1']);
  assert.deepEqual([stalled.code, stalled.lines.length, stalled.lines[0].error], [5, 1, 'cli.error.waitTimeout']);
});

test('a wait reads again for a change that came during its read, and says the last state when that read stalls', windows, async () => {
  for (const stalls of [false, true]) {
    let reads = 0;
    const served = await serve({
      conversation: ({ id }) => {
        reads += 1;
        if (reads > 1) return stalls ? new Promise(() => {}) : { id, state: 'concluded' };
        served.say({ type: 'lagged' });
        return { id, state: 'working' };
      },
    });
    try {
      const ran = await faber(served.data, ['wait', 'c1', '--timeout', '1']);
      assert.deepEqual([ran.code, ran.lines[0].state, reads], stalls ? [5, 'working', 2] : [0, 'concluded', 2]);
    } finally {
      served.close();
    }
  }
});

/** What `watch` says of one conversation, from one row to the next. */
const watched = async (first: Json, second: Json, view: Json = {}): Promise<any[]> => {
  let row = first;
  const served = await serve({ conversations: () => [{ id: 'c1', title: 'Example', family: 'c1', ...row }, { id: 'c2', title: 'Quiet', state: 'idle' }], conversation: () => view });
  let said = 0;
  const ran = await faber(served.data, ['watch', '--project', 'p1'], {
    heard: () => {
      said += 1;
      if (said > 1) return served.close();
      row = second;
      served.say({ type: 'other' });
      served.say({ type: 'list' });
    },
  });
  assert.equal(ran.code, 3, 'it ends with its Faber');
  assert.deepEqual(served.calls[0], ['conversations', { archived: false, projectId: 'p1' }]);
  assert.deepEqual(ran.lines[2].error, 'cli.error.channel');
  return ran.lines.slice(0, 2);
};
test('watch tells each change of a state, how it ended, and what a wait is about', windows, async () => {
  const [first, done] = await watched({ state: 'working' }, { state: 'idle' }, { state: 'concluded', conclusion: { recap: 'Done' } });
  assert.deepEqual(first, { type: 'state', id: 'c1', title: 'Example', state: 'working', was: null, family: 'c1' });
  assert.deepEqual([done.state, done.was, done.conclusion], ['concluded', 'working', { recap: 'Done' }]);
  const [, failed] = await watched({ state: 'working' }, { state: 'idle' }, { state: 'failed', conclusion: { recap: 'Old' } });
  assert.deepEqual([failed.state, 'conclusion' in failed], ['failed', false], 'an older success does not describe the new failure');
  const waits = (problem: string) => ({ state: 'waiting', waitingOn: { since: 123, until: 456, problem, note: 'mine' } });
  const [one, other] = await watched(waits('error.noSubscription'), waits('reason.budget.other'));
  assert.deepEqual(one.waitingOn, { since: 123, until: 456, problem: 'error.noSubscription' });
  assert.deepEqual([other.was, other.waitingOn.problem], ['waiting', 'reason.budget.other']);
});
