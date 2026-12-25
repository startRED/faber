// Short-lived servers that answer one question about the account and end: limits, models, and the terminal's own sessions.
// None of them starts a conversation, and all run with every integration off.
import { codexArgs } from './args.ts';
import type { ModelInfo } from '../../shared/engine.ts';
import type { CliSession } from '../../shared/model.ts';
import type { EngineEvent } from '../contract.ts';
import { at, list, parse, str, text, uint } from '../json.ts';
import { splitWhitespace } from '../text.ts';
import { parseCodexNotification } from './notifications.ts';
import type { ReaderRules } from './notifications.ts';
import type { ServerProcess } from './process.ts';
import { systemTimers } from '../runner.ts';
import type { ServerSpawner } from './server.ts';
import type { Clock } from './service.ts';
import { turnState } from './turn-state.ts';

export interface ControlOptions {
  readonly command: string;
  readonly cwd: string;
  readonly windows: boolean;
  readonly spawn: ServerSpawner;
  /** Starts it below the person's own work; used for the readings nobody waits for. */
  readonly spawnBackground?: ServerSpawner;
  readonly timeoutMs: number;
  readonly rules: ReaderRules;
  readonly clock?: Clock;
}

const INITIALIZE = { id: 1, method: 'initialize', params: { clientInfo: { name: 'faber', title: 'Faber', version: '0.0.0' } } };

/** Sends `asks` once greeted and hands each answer to `heard`, until it says it is done, time is up or the server ends. */
const converse = async (
  options: ControlOptions,
  spawn: ServerSpawner,
  asks: readonly object[],
  heard: (id: unknown, message: unknown) => boolean,
): Promise<void> => {
  let server: ServerProcess;
  try {
    server = await spawn(options.command, codexArgs('chat', options.windows, false, 'isolated'), options.cwd);
  } catch {
    return;
  }
  let cancel = (): void => {};
  await new Promise<void>((resolve) => {
    cancel = (options.clock ?? systemTimers).after(options.timeoutMs, resolve);
    const send = (message: object): void => void server.stdin.write(`${JSON.stringify(message)}\n`).catch(resolve);
    let greeted = false;
    server.onExit(resolve);
    server.onLine((line) => {
      const message = parse(line)?.value;
      const id = at(message, 'id');
      if (greeted) return heard(id, message) ? resolve() : undefined;
      if (id !== 1) return;
      if (at(message, 'error') !== null) return resolve();
      greeted = true;
      for (const ask of [{ method: 'initialized' }, ...asks]) send(ask);
    });
    send(INITIALIZE);
  });
  cancel();
  await server.kill();
};

const modelsOf = (message: unknown): ModelInfo[] =>
  list(at(message, 'result', 'data'))
    .filter((model) => at(model, 'hidden') !== true)
    .map((model) => {
      const id = text(at(model, 'id'));
      const description = str(at(model, 'description'));
      return {
        id,
        label: str(at(model, 'displayName')) ?? id,
        ...(description === undefined ? {} : { description }),
        isDefault: at(model, 'isDefault') === true,
      };
    });

/**
 * Dressed as the notifications the server sends later, so they go through the same reader; the rest of the answers (the
 * account's email and other details) is dropped unread.
 */
const accountEvents = (id: 2 | 3, message: unknown, rules: ReaderRules): EngineEvent[] => {
  if (at(message, 'error') !== null) return [];
  const result = at(message, 'result');
  const account = at(result, 'account');
  const note =
    id === 2
      ? { method: 'account/rateLimits/updated', params: { rateLimits: at(result, 'rateLimits') } }
      : // `chatgpt`, `apiKey`, ...: the names `account/updated` uses, in lower case.
        { method: 'account/updated', params: { authMode: str(at(account, 'type'))?.toLowerCase() ?? null, planType: at(account, 'planType') } };
  return parseCodexNotification(note, turnState(false), rules);
};

const LIMITS = { id: 2, method: 'account/rateLimits/read' };
const ACCOUNT = { id: 3, method: 'account/read', params: { refreshToken: false } };
const models = (id: number): object => ({ id, method: 'model/list', params: {} });

/** The account's evidence, then its models. A failed answer does not discard the other's evidence. */
const readControl = async (options: ControlOptions, onAccount: (events: EngineEvent[]) => void, wantModels: boolean): Promise<ModelInfo[]> => {
  const pending = new Set<unknown>([2, 3, ...(wantModels ? [4] : [])]);
  let events: EngineEvent[] = [];
  let found: ModelInfo[] = [];
  let published = false;
  const publish = (): void => {
    if (!published) onAccount(events);
    published = true;
  };
  await converse(options, options.spawnBackground ?? options.spawn, [LIMITS, ACCOUNT, ...(wantModels ? [models(4)] : [])], (id, message) => {
    if (!pending.delete(id)) return false;
    if (id === 4) found = modelsOf(message);
    else events = [...events, ...accountEvents(id as 2 | 3, message, options.rules)];
    if (!pending.has(2) && !pending.has(3)) publish();
    return pending.size === 0;
  });
  publish();
  return found;
};

/** The account's limits and plan, so the first reading does not wait for a turn. */
export const readCodexLimits = async (options: ControlOptions): Promise<EngineEvent[]> => {
  let events: EngineEvent[] = [];
  await readControl(options, (read) => (events = read), false);
  return events;
};
/**
 * The account and its models from one server. The account's evidence is published once its two answers settle, or on
 * timeout, even if the model list is still to come.
 */
export const readCodexAccountModels = (options: ControlOptions, onAccount: (events: EngineEvent[]) => void): Promise<ModelInfo[]> =>
  readControl(options, onAccount, true);

/** Which models this account can use. Empty on any failure: the picker then offers just the account's default. */
export const listCodexModels = async (options: ControlOptions): Promise<ModelInfo[]> => {
  let found: ModelInfo[] = [];
  await converse(options, options.spawn, [models(2)], (id, message) => {
    if (id !== 2) return false;
    found = modelsOf(message);
    return true;
  });
  return found;
};

/**
 * The sessions started in a terminal in the folder (`options.cwd`), newest first. Faber's own come from the app server and
 * are left out. Empty on any failure.
 */
export const listCodexThreads = async (options: ControlOptions): Promise<CliSession[]> => {
  let found: CliSession[] = [];
  const ask = { id: 2, method: 'thread/list', params: { cwd: options.cwd, limit: 30, sourceKinds: ['cli'] } };
  await converse(options, options.spawn, [ask], (id, message) => {
    if (id !== 2) return false;
    found = list(at(message, 'result', 'data')).flatMap((thread): CliSession[] => {
      const native = str(at(thread, 'id'));
      if (native === undefined || at(thread, 'ephemeral') === true) return [];
      const titles = [at(thread, 'name'), at(thread, 'preview')].map((words) => splitWhitespace(text(words)).join(' '));
      const model = str(at(thread, 'model'));
      const title = titles.find((words) => words !== '') ?? '';
      const updatedAt = (uint(at(thread, 'updatedAt')) ?? 0) * 1000;
      return [{ vendor: 'codex', id: native, title, updatedAt, ...(model === undefined ? {} : { model }) }];
    });
    return true;
  });
  return found;
};
