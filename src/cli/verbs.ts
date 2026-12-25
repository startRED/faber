// What `faber` does with each of its words, for a person at a terminal and for a program alike.
import { type Client, connect as connectTo, type Events } from '../channel/client.ts';
import { stateEvent } from '../channel/wire.ts';
import { type Clock, systemClock } from '../lib/clock.ts';
import type { Args } from './args.ts';
import { call, connect, dataOf, greeting } from './connect.ts';
import { at, DONE, type Io, isObject, jsonText, listOf, type Out, PERSON, REFUSED, Stop, textOf, TIMEOUT, UNREACHED, usage } from './out.ts';

interface Verb {
  /** The commands it sends, for its page of the help. */
  readonly calls: readonly string[];
  /** The fewest and most words, its own included. */
  readonly words: readonly [min: number, max: number];
  readonly flags?: readonly string[];
}
const alone = [1, 1] as const;
const one = [2, 2] as const;
export const VERBS: Readonly<Record<string, Verb>> = {
  help: { calls: [], words: [0, 2] },
  status: { calls: ['conversations'], words: alone },
  list: { calls: ['conversations'], words: alone, flags: ['state', 'archived', 'all', 'project', 'family', 'query', 'limit'] },
  read: { calls: ['conversation'], words: one, flags: ['last', 'from', 'limit'] },
  export: { calls: ['conversation_markdown'], words: one },
  search: { calls: ['search_messages'], words: [2, Infinity], flags: ['area'] },
  open: { calls: ['show_conversation'], words: one },
  send: { calls: ['send', 'conversation'], words: one, flags: ['to', 'project', 'vendor', 'model', 'effort', 'wait', 'timeout'] },
  start: { calls: ['start_conversation'], words: [3, 3], flags: ['ai', 'model', 'effort', 'step', 'keep-going', 'kind', 'difficulty', 'scope'] },
  message: { calls: ['message_conversation'], words: [3, 3] },
  resume: { calls: ['resume_conversation'], words: [2, 3] },
  'mark-waiting': { calls: ['mark_waiting'], words: alone, flags: ['on', 'note'] },
  stop: { calls: ['interrupt'], words: one },
  continue: { calls: ['conversation', 'continue_closed'], words: one },
  wake: { calls: ['wake_wait'], words: one, flags: ['since', 'until'] },
  archive: { calls: ['archive'], words: one },
  unarchive: { calls: ['archive'], words: one },
  pin: { calls: ['pin'], words: one },
  unpin: { calls: ['pin'], words: one },
  rename: { calls: ['rename'], words: [3, 3] },
  projects: { calls: ['projects'], words: alone },
  quota: { calls: ['quota'], words: alone },
  settings: { calls: ['settings'], words: alone },
  asks: { calls: ['asks'], words: alone },
  watch: { calls: ['conversations', 'conversation'], words: alone, flags: ['id', 'family', 'project'] },
  wait: { calls: ['conversation'], words: one, flags: ['timeout'] },
  call: { calls: [], words: [2, 3] },
};

const oneOf = (value: string | undefined, allowed: readonly string[]): boolean => value === undefined || allowed.includes(value);
/** Everything that can be said about the arguments before anybody is asked. */
const valid = (args: Args, name: string): boolean => {
  const verb = Object.hasOwn(VERBS, name) ? VERBS[name] : undefined;
  if (!verb || args.words.length < verb.words[0] || args.words.length > verb.words[1]) return false;
  if ((args.on('archived') && args.on('all')) || !args.only(verb.flags ?? [])) return false;
  if (['limit', 'last', 'timeout'].some((flag) => args.number(flag, 0) === undefined)) return false;
  if (name === 'read') {
    if (args.value('from') === undefined) {
      if (args.value('limit') !== undefined) return false;
    } else {
      const limit = args.number('limit', 1) ?? 0;
      if (!args.number('from') || args.value('last') !== undefined || limit < 1 || limit > 10) return false;
    }
  }
  if (name === 'wake') {
    const [since, until] = [args.number('since'), args.number('until')];
    if (since === undefined || until === undefined || until <= since) return false;
  }
  if (name === 'send' && !oneOf(args.value('effort'), ['low', 'medium', 'high'])) return false;
  return oneOf(args.value('area'), ['chat', 'projects']) && oneOf(args.value('vendor'), ['auto', 'claude', 'codex']);
};

const NEEDS_PERSON = ['error.reach.ask', 'error.reach.person', 'error.reach.screen'];
const unreached = (): Stop => new Stop('cli.error.channel', UNREACHED);
const ask = async (client: Client, command: string, args: unknown): Promise<unknown> => {
  const answer = await call(client, command, args).catch(() => {
    throw unreached();
  });
  if (!('error' in answer)) return answer.ok;
  const { key, detail, data } = answer.error;
  const request = key === 'error.reach.ask' ? at(data, 'request') : undefined;
  throw new Stop(key, NEEDS_PERSON.includes(key) ? PERSON : REFUSED, typeof request === 'string' ? { request } : { detail });
};

/** A text given as a word, or everything on standard input for `-`. */
const input = async (word: string, { stdin }: Io): Promise<string> => {
  if (word !== '-') return word;
  const parts: Uint8Array[] = [];
  for await (const part of stdin) parts.push(part as Uint8Array);
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(parts));
  } catch {
    throw usage();
  }
};

const help = async (args: Args, io: Io, out: Out): Promise<number> => {
  const target = args.words[1];
  const data = dataOf(args, io);
  const live = data === undefined ? undefined : await connectTo(data, greeting('faber', io), io.env).catch(() => undefined);
  live?.close();
  const offered = at(live?.offer, 'commands');
  // With no Faber to ask, this program's own table: read only here, for it takes longer than the rest of the command.
  const table = Array.isArray(offered) ? (offered as unknown[]) : (await import('../contract/info.ts')).exportedCommands();
  const words = out.json ? (key: string) => key : await out.words();
  const names = Object.keys(VERBS).filter((name) => target === undefined || target === name);
  const calls = target !== undefined && Object.hasOwn(VERBS, target) ? VERBS[target]!.calls : [];
  const commands = table.filter((command) => target === undefined || at(command, 'name') === target || calls.includes(textOf(at(command, 'name'))));
  if (target !== undefined && names.length === 0 && commands.length === 0) throw usage();
  const verbs = names.map((name) => ({ name, description: words(`cli.help.${name}`) }));
  if (out.json) await out.line({ verbs, commands });
  else {
    const lines = commands.map((c) => `${textOf(at(c, 'name'))} ${jsonText(at(c, 'args') ?? null)} [${textOf(at(c, 'kind'))} / ${textOf(at(c, 'reach'))}] ${textOf(at(c, 'about'))}\n`);
    await out.text([...verbs.map(({ name, description }) => `${name}  ${description}\n`), ...lines].join(''));
  }
  return DONE;
};

const RUNS = ['working', 'waiting', 'new'];
const nextState = async (events: Events): Promise<void> => {
  for (;;) {
    const event = await events.next();
    if (event === undefined) throw unreached();
    // An older Faber sends every event.
    if (stateEvent(event)) return;
  }
};
const states = (client: Client): Promise<Events> =>
  client.subscribe(true).catch(() => {
    throw unreached();
  });
/** Its state once it no longer runs. `latest` hears each state on the way. */
const ended = async (client: Client, id: string, latest: (view: unknown) => void): Promise<unknown> => {
  // The events first: a change during the read is then never missed.
  const events = await states(client);
  for (;;) {
    const view = await ask(client, 'conversation', { id, last: 1 });
    if (!RUNS.includes(textOf(at(view, 'state')))) return view;
    latest(view);
    await nextState(events);
    // The next read covers what already came.
    events.drain();
  }
};
const wait = async (client: Client, out: Out, id: string, seconds: number, clock: Clock): Promise<number> => {
  let latest: unknown;
  const late = Promise.withResolvers<'late'>();
  const cancel = seconds === 0 ? () => {} : clock.after(seconds * 1000, () => late.resolve('late'));
  try {
    const end = await Promise.race([late.promise, ended(client, id, (view) => void (latest = view)).then((view) => ({ view }))]);
    if (end !== 'late') return await out.result(end.view).then(() => DONE);
  } finally {
    cancel();
  }
  if (latest === undefined) throw new Stop('cli.error.waitTimeout', TIMEOUT);
  await out.result(latest);
  return TIMEOUT;
};

/** The table is read at most this often, however fast states change. */
const BREATH = 250;
const watch = async (client: Client, out: Out, args: Args, clock: Clock): Promise<never> => {
  const events = await states(client);
  const [family, projectId, wanted] = [args.value('family'), args.value('project'), args.value('id')];
  const filter = { archived: false, ...(family === undefined ? {} : { family }), ...(projectId === undefined ? {} : { projectId }) };
  const before = new Map<string, { readonly state: string; readonly waits: string }>();
  for (let first = true; ; first = false) {
    const rows = await ask(client, 'conversations', filter);
    const read = clock.steady();
    for (const row of listOf(rows)) {
      const id = at(row, 'id');
      if (typeof id !== 'string' || (wanted !== undefined && wanted !== id)) continue;
      const state = textOf(at(row, 'state'));
      const runs = state === 'working' || state === 'waiting';
      const on = at(row, 'waitingOn');
      const problem = at(on, 'problem');
      const waitingOn = isObject(on) && runs ? { since: on.since ?? null, until: on.until ?? null, ...(typeof problem === 'string' ? { problem } : {}) } : undefined;
      const waits = jsonText(waitingOn);
      const was = before.get(id);
      if ((first && !runs) || (was?.state === state && was.waits === waits)) {
        before.set(id, { state, waits });
        continue;
      }
      const line: Record<string, unknown> = { type: 'state', id, title: at(row, 'title') ?? null, state, was: was?.state ?? null, family: at(row, 'family') ?? null, waitingOn };
      if (state === 'idle' && (was?.state === 'working' || was?.state === 'waiting')) {
        // How it ended is not in the row.
        const view = await ask(client, 'conversation', { id, last: 0 });
        line.state = at(view, 'state') ?? null;
        if (line.state === 'concluded') line.conclusion = at(view, 'conclusion') ?? undefined;
      }
      await out.result(line);
      before.set(id, { state, waits });
    }
    await nextState(events);
    const left = BREATH - (clock.steady() - read);
    if (left > 0) await new Promise<void>((done) => void clock.after(left, done));
  }
};

const search = async (client: Client, args: Args): Promise<unknown> => {
  const only = args.value('area');
  const areas = only === undefined ? ['chat', 'project'] : [only === 'chat' ? 'chat' : 'project'];
  const found = { ready: true, hits: [] as unknown[] };
  for (const area of areas) {
    const part = await ask(client, 'search_messages', { query: args.words.slice(1).join(' '), area });
    found.ready &&= at(part, 'ready') === true;
    found.hits.push(...listOf(at(part, 'hits')));
  }
  return found;
};

/** The commands that end in one answer. `send` too: its wait comes after. */
const answerOf = async (verb: string, client: Client, args: Args, io: Io): Promise<unknown> => {
  const id = args.words[1] ?? '';
  const second = args.words[2];
  const value = (flag: string): string | null => args.value(flag) ?? null;
  const given = (flags: Readonly<Record<string, string>>): Record<string, string> =>
    Object.fromEntries(Object.entries(flags).flatMap(([flag, name]) => (args.value(flag) === undefined ? [] : [[name, args.value(flag)!]])));
  switch (verb) {
    case 'status': {
      const running = await ask(client, 'conversations', { state: ['running'] });
      const [version, protocol, caller] = ['version', 'protocol', 'caller'].map((name) => at(client.offer, name) ?? null);
      return { version, protocol, caller, running };
    }
    case 'list': {
      const state = args.value('state')?.split(',');
      const archived = args.on('archived') ? { archived: true } : args.on('all') ? { archived: false } : {};
      return ask(client, 'conversations', { limit: args.number('limit', 50), ...given({ project: 'projectId', family: 'family', query: 'query' }), ...(state ? { state } : {}), ...archived });
    }
    case 'read':
      return ask(client, 'conversation', args.value('from') === undefined ? { id, last: args.number('last', 20) } : { id, from: args.number('from'), limit: args.number('limit', 1) });
    case 'export':
      return ask(client, 'conversation_markdown', { id });
    case 'search':
      return search(client, args);
    case 'open':
      return ask(client, 'show_conversation', { id });
    case 'send': {
      const text = await input(id, io);
      const area = args.value('project') === undefined ? 'chat' : 'project';
      const choice = { vendor: args.value('vendor') ?? 'auto', ...given({ model: 'model', effort: 'effort' }) };
      return ask(client, 'send', { req: { text, area, images: [], files: [], choice, ...given({ to: 'conversationId', project: 'projectId' }) } });
    }
    case 'start': {
      const brief = await input(second!, io);
      const [ai, model, effort, step, kind, difficulty, scope] = ['ai', 'model', 'effort', 'step', 'kind', 'difficulty', 'scope'].map(value);
      return ask(client, 'start_conversation', { title: id, brief, ai, model, effort, step, keepGoing: args.on('keep-going'), kind, difficulty, scope });
    }
    case 'message':
      return ask(client, 'message_conversation', { id, message: await input(second!, io) });
    case 'resume':
      return ask(client, 'resume_conversation', { id, message: second === undefined ? null : await input(second, io) });
    case 'mark-waiting':
      return ask(client, 'mark_waiting', { on: args.value('on')?.split(',') ?? null, note: value('note') });
    case 'stop':
      return ask(client, 'interrupt', { id });
    case 'continue': {
      const turnId = at(await ask(client, 'conversation', { id, last: 1 }), 'interruptedTurn');
      if (typeof turnId !== 'string') throw new Stop('cli.error.noTurn', REFUSED);
      return ask(client, 'continue_closed', { id, turnId });
    }
    case 'wake':
      return ask(client, 'wake_wait', { id, since: args.number('since'), until: args.number('until') });
    case 'archive':
    case 'unarchive':
      return ask(client, 'archive', { id, on: verb === 'archive' });
    case 'pin':
    case 'unpin':
      return ask(client, 'pin', { id, on: verb === 'pin' });
    case 'rename':
      return ask(client, 'rename', { id, title: second });
    case 'call': {
      let given: unknown = {};
      if (second !== undefined) {
        const text = await input(second, io);
        try {
          given = JSON.parse(text);
        } catch {
          throw usage();
        }
      }
      if (!isObject(given)) throw usage();
      return ask(client, id, given);
    }
    // projects, quota, settings and asks: the command of the same name.
    default:
      return ask(client, verb, {});
  }
};

const show = async (verb: string, id: string, answer: unknown, out: Out): Promise<void> => {
  if (typeof answer === 'string' && (verb === 'start' || (verb === 'call' && id === 'start_conversation'))) {
    // The same line in both modes: a CLI that ran this in a shell is read for it.
    await out.line({ event: 'conversation_started', childId: answer });
    if (!out.json) await out.result(answer);
  } else if (!out.json && verb === 'export') await out.text(textOf(at(answer, 'markdown')));
  else if (!out.json && verb === 'search') {
    await out.text(listOf(at(answer, 'hits')).map((hit) => `${['conversationId', 'title', 'snippet'].map((name) => textOf(at(hit, name))).join('  ')}\n`).join(''));
  } else await out.result(answer);
};

/** Runs one command to its exit code, or throws the `Stop` that ends it. */
export const runVerb = async (args: Args, io: Io, out: Out, clock: Clock = systemClock): Promise<number> => {
  const verb = args.on('help') ? 'help' : (args.words[0] ?? 'help');
  if (!valid(args, verb)) throw usage();
  if (verb === 'help') return help(args, io, out);
  const client = await connect(args, io);
  const id = args.words[1] ?? '';
  const patience = args.number('timeout', 300)!;
  try {
    if (verb === 'wait') return await wait(client, out, id, patience, clock);
    if (verb === 'watch') return await watch(client, out, args, clock);
    const answer = await answerOf(verb, client, args, io);
    await show(verb, id, answer, out);
    if (verb !== 'send' || !args.on('wait')) return DONE;
    if (typeof answer !== 'string') throw unreached();
    return await wait(client, out, answer, patience, clock);
  } finally {
    client.close();
  }
};
