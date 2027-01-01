// The test of a model on this PC: it runs the model as the person set it, reads and writes with it, asks it to use a tool, and
// tries the one other way of placing it that may be faster here. Nothing of the person's is read and no file is touched.
// Cost: the model itself, for two or three minutes, once per click.
import { isDeepStrictEqual } from 'node:util';
import type { Services } from '../../contract/ports.ts';
import type { LocalTested } from '../../shared/engine.ts';
import { Fail } from '../../shared/failure.ts';
import type { LocalMeasured, LocalModel } from '../../shared/store.ts';
import { MIN_CONTEXT } from '../../store/local_models/gguf.ts';
import type { Runner } from '../../store/local_models/pc.ts';
import { argumentsOf, stepOf } from '../../store/local_models.ts';
import { type LocalList, valid } from './list.ts';
import { noRoomToLoad } from './log.ts';
import { type LocalServer, sameRun, type Served, type ServerParts } from './server.ts';

/** The longest one answer may take: past it the model is of no use here. */
const ANSWER_MS = 600_000;
/** Another way has to be this much faster to replace the person's own. */
const GAIN = 0.9;

/** Why a try has no result: it never loaded, it loaded and did not answer, or the person stopped the test. */
class Halt extends Error {
  readonly why: 'unloaded' | 'silent' | 'stopped';
  constructor(why: Halt['why']) {
    super(why);
    this.why = why;
  }
}
interface Trial {
  readonly id: string;
  readonly stop: AbortController;
}
type Speed = Pick<LocalMeasured, 'read' | 'write'>;

type Json = Readonly<Record<string, unknown>>;
const object = (value: unknown): Json => (typeof value === 'object' && value !== null ? (value as Json) : {});
const list = (value: unknown): readonly Json[] => (Array.isArray(value) ? value.map(object) : []);

/** Eighty short functions: about what an agent reads from one file. */
const code = (round: number): string =>
  Array.from({ length: 80 }, (_, i) => i + 1)
    .map((n) => `function step${n}(input) { return input * ${n * 7 + round} + ${n * n}; } // part ${n} of module ${round}\n`)
    .join('');
const QUESTION = 'How many boxes are in stock? The number is in the file stock.txt. Read it with the tool, then answer with the number.';
const TOOL = {
  name: 'read_file',
  description: 'Reads a text file and returns what it says.',
  input_schema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
};

export type LocalTrial = ReturnType<typeof localTrial>;
export const localTrial = (s: Services, parts: Pick<ServerParts, 'ask'>, models: LocalList, server: LocalServer) => {
  let current: Trial | undefined;
  const standing = (trial: Trial): void => {
    if (current !== trial) throw new Halt('stopped');
  };

  const ask = async (trial: Trial, { port, key }: Served, path: string, body: unknown): Promise<Json> => {
    let answer;
    try {
      answer = await parts.ask({ port, key, path, body, withinMs: ANSWER_MS, stop: trial.stop.signal });
    } catch {
      standing(trial);
      throw new Halt('silent');
    }
    standing(trial);
    if (answer.status < 200 || answer.status > 299) {
      s.log(`the model under test refused ${path}: ${answer.status}`);
      throw new Halt('silent');
    }
    try {
      return object(JSON.parse(answer.text));
    } catch {
      throw new Halt('silent');
    }
  };

  /** Loads `model` and times one reply of the size an agent asks for. The first one, not counted, brings the file into memory. */
  const measure = async (trial: Trial, model: LocalModel, runner: Runner): Promise<{ served: Served; speed: Speed }> => {
    standing(trial);
    const running = server.current();
    const served = running && sameRun(running, model, runner) ? running : server.start(model, runner);
    // First that it listens by itself: its log may say that the model is loaded before the system was asked who holds the port.
    const loaded = (await served.started.then(() => true, () => false)) && (await served.ready);
    standing(trial);
    if (!loaded) throw new Halt('unloaded');
    let speed: Speed = { read: 0, write: 0 };
    for (const [round, tokens] of [[1, 32], [2, 200]] as const) {
      const content = `${code(round)}\nSay in your own words what this module does and how you would test it.`;
      const { timings } = await ask(trial, served, '/v1/chat/completions', { messages: [{ role: 'user', content }], max_tokens: tokens, cache_prompt: false, stream: false });
      const rate = (name: string): number => {
        const value = object(timings)[name];
        if (typeof value !== 'number' || value <= 0) throw new Halt('silent');
        return value;
      };
      speed = { read: rate('prompt_per_second'), write: rate('predicted_per_second') };
    }
    return { served, speed };
  };

  /** Whether it does what every agent has to: ask for a file with the tool it was given, then answer from what came back. The file
   * does not exist. One miss may be chance, two are not. */
  const usesTools = async (trial: Trial, served: Served): Promise<boolean> => {
    const say = (messages: readonly unknown[]): Promise<Json> => ask(trial, served, '/v1/messages', { model: 'local', max_tokens: 1500, tools: [TOOL], messages });
    const question = { role: 'user', content: QUESTION };
    for (let round = 0; round < 2; round += 1) {
      const blocks = list((await say([question]))['content']);
      const call = blocks.find((block) => block['type'] === 'tool_use' && block['name'] === TOOL.name);
      const file = object(call?.['input'])['path'];
      if (!call || typeof file !== 'string' || !file.includes('stock.txt')) continue;
      const result = { type: 'tool_result', tool_use_id: call['id'], content: 'Boxes in stock: 4817' };
      const answer = await say([question, { role: 'assistant', content: blocks }, { role: 'user', content: [result] }]);
      // A small model may stop at its thoughts with the number in them: it did read what came back.
      const said = list(answer['content']).map((block) => [block['text'], block['thinking']].find((words) => typeof words === 'string') ?? '').join('');
      if (said.replace(/[,. ]/g, '').includes('4817')) return true;
    }
    return false;
  };

  /** Whether the last one ended because other programs hold the memory. */
  const crowded = (): boolean => noRoomToLoad(server.status()?.detail ?? '');

  /** The model as it runs best here, and whether it uses tools. */
  const best = async (trial: Trial, base: LocalModel, runner: Runner): Promise<{ model: LocalModel; measured: LocalMeasured }> => {
    let model = base;
    let first;
    while (!first) {
      try {
        first = await measure(trial, model, runner);
      } catch (e) {
        if (!(e instanceof Halt) || e.why !== 'unloaded') throw e;
        // Other programs have the memory now: no setting of the model is to blame, so none changes.
        if (crowded()) throw e;
        // It is the conversation, not the model, that a smaller context makes room for.
        if (Math.floor(model.context / 2) >= MIN_CONTEXT) model = { ...model, context: Math.floor(model.context / 2) };
        // Some files say they can guess ahead and come without the part that does it.
        else if (model.draft != null) model = { ...model, draft: null, context: base.context };
        else throw e;
      }
    }
    const measured = { ...first.speed, tools: await usesTools(trial, first.served) };
    if (model.expertCache || !(await models.look(model.file)).header?.experts) return { model, measured };
    const other = { ...model, expertCache: true };
    try {
      const { speed } = await measure(trial, other, runner);
      const cached = { ...speed, tools: measured.tools };
      if (stepOf(cached) < stepOf(measured) * GAIN) return { model: other, measured: cached };
    } catch (e) {
      // An older engine does not know the other way: the person's own stays.
      if (!(e instanceof Halt) || e.why === 'stopped') throw e;
    }
    return { model, measured };
  };

  /** The refusal of a test without a result. A server that only the test used goes with it. */
  const halted = (e: unknown): Fail => {
    if (!(e instanceof Halt)) return e instanceof Fail ? e : new Fail('error.localModel.testAnswer');
    if (e.why === 'stopped') return new Fail('error.localModel.testStopped');
    // Its last words stay for the page: `stop` would take them.
    if (server.current()) server.stop();
    if (e.why === 'unloaded' && crowded()) return new Fail('error.localModel.memory');
    return new Fail(e.why === 'unloaded' ? 'error.localModel.testLoad' : 'error.localModel.testAnswer');
  };

  /** Saves what was measured, unless the person changed the model meanwhile: then it is about something else. */
  const keep = async (base: LocalModel, model: LocalModel): Promise<void> => {
    const same = (a: LocalModel, b: LocalModel): boolean => isDeepStrictEqual(argumentsOf(a, 0), argumentsOf(b, 0));
    // The faster one may be the one that ended; the next message loads it.
    const running = server.current();
    if (running && !same(running.model, model) && !server.busy()) server.stop();
    server.forgive();
    await models.change((saved) => {
      const now = models.named(saved, model.id);
      return same(now, base) ? { ...saved, models: saved.models.map((m) => (m === now ? { ...model, name: now.name, briefOnly: now.briefOnly ?? false, effort: now.effort ?? null, ...(now.efforts && { efforts: now.efforts }) } : m)) } : saved;
    });
  };

  return {
    testing: (): string | undefined => current?.id,
    /** Ends the test under way without a result. False when there is none. */
    stop(): boolean {
      const trial = current;
      current = undefined;
      trial?.stop.abort();
      return trial !== undefined;
    },
    /** Tries a model as it is set and saves what it measured, with a faster way of placing it when there is one. */
    async test(id: string): Promise<LocalTested> {
      if (current) throw new Fail('error.localModel.testing');
      if (server.busy()) throw new Fail('error.localModel.busy');
      const base = valid(models.named(models.now(), id));
      const runner = models.runnerOf(base);
      if (!runner) throw new Fail('error.localModel.engine');
      const trial: Trial = { id, stop: new AbortController() };
      current = trial;
      // One that waits could still sum its conversation up on the server being timed.
      server.retireIdle();
      s.news.say('listed', {});
      let result;
      try {
        result = await best(trial, base, runner);
      } catch (e) {
        throw halted(e);
      } finally {
        if (current === trial) {
          current = undefined;
          s.news.say('listed', {});
        }
      }
      const model = { ...result.model, measured: result.measured };
      await keep(base, model);
      return { model, faster: Boolean(model.expertCache) !== Boolean(base.expertCache), smaller: model.context !== base.context, plain: (model.draft ?? null) !== (base.draft ?? null) };
    },
  };
};
