// One line from Codex: is it an answer, a request or news, and does it prove that the server is alive?
import { answered } from './answers.ts';
import { at, has, isObject, parse, str, text } from '../json.ts';
import { take, trim } from '../text.ts';
import { idText } from './fields.ts';
import { outsideAnswer } from './opening.ts';
import { settleRelease } from './release.ts';
import { patchNews, serverRequest } from './requests.ts';
import { HEALTH_GRACE, now } from './service.ts';
import type { Service } from './service.ts';
import { shut } from './thread.ts';
import { classifyTurn, requestResolved, turnNews } from './turns.ts';
import { skillsIn } from './outside.ts';
import { skillCommands } from './words.ts';

/** Any protocol message is a sign of life. Text that is no message is not. */
const isMessage = (message: unknown): boolean => {
  if (typeof at(message, 'method') === 'string') return true;
  const id = at(message, 'id');
  return (typeof id === 'number' || typeof id === 'string') && (has(message, 'result') || isObject(at(message, 'error')));
};
const heard = (svc: Service): void => {
  const { health } = svc;
  health.lastWire = now(svc);
  const probed = health.until !== undefined;
  delete health.until;
  if (!probed || health.lastCheck === undefined) return;
  for (const t of svc.threads.values()) {
    const { stopBy, grace, id } = t.turn;
    if (shut(t) || id === undefined || stopBy === undefined || stopBy > health.lastCheck || grace?.original === stopBy) continue;
    // The server answered. Allow the separate end of the turn to follow, once per stop.
    t.turn.grace = { original: stopBy, extended: health.lastWire + HEALTH_GRACE };
  }
};

export const readLine = async (svc: Service, raw: string): Promise<void> => {
  const line = svc.tokens.redact(raw);
  if (trim(line) === '') return;
  const parsed = parse(line);
  if (!parsed) {
    const message = `Unexpected output from Codex: ${take(line, 200)}`;
    for (const t of [...svc.threads.values()]) t.sink({ type: 'error', message, fatal: false });
    return;
  }
  const message = parsed.value;
  if (isMessage(message)) heard(svc);
  await readMessage(svc, message);
};

const readMessage = async (svc: Service, message: unknown): Promise<void> => {
  const method = str(at(message, 'method'));
  const params = at(message, 'params');
  if (method === undefined) return readAnswer(svc, message);
  await patchNews(svc, method, params);
  if (method === 'thread/closed') {
    const key = svc.byId.get(text(at(params, 'threadId')));
    if (key !== undefined) settleRelease(svc, key, { kind: 'unloaded' });
    return;
  }
  classifyTurn(svc, method, params);
  if (has(message, 'id')) return serverRequest(svc, method, at(message, 'id'), params);
  if (method === 'serverRequest/resolved') return requestResolved(svc, idText(at(params, 'requestId')));
  await turnNews(svc, message);
};

const readAnswer = async (svc: Service, message: unknown): Promise<void> => {
  if (!has(message, 'id')) return;
  const id = idText(at(message, 'id'));
  if (await outsideAnswer(svc, message)) return;
  const commands = /^faber-commands-(\d+)$/.exec(id)?.[1];
  if (commands !== undefined) return skillsListed(svc, Number(commands), message);
  if (id === 'faber-skills') return skillsTaken(svc, message);
  const waiting = svc.waiting.get(id);
  if (!waiting) return;
  svc.waiting.delete(id);
  await answered(svc, waiting, message);
};

const skillsListed = (svc: Service, key: number, message: unknown): void => {
  const t = svc.threads.get(key);
  const result = at(message, 'result');
  const commands = t && skillCommands(result, t.params.cwd, [...(skillsIn(result, svc.greeting.tools.skills) ?? []), ...(t.delivery?.skillsOff ?? [])]);
  if (commands) t.sink({ type: 'commands', commands });
};
const skillsTaken = (svc: Service, message: unknown): void => {
  const { seen } = svc.greeting;
  if (!seen) return;
  const error = at(message, 'error');
  seen.skills = str(at(error, 'message')) ?? (isObject(error) ? 'error' : true);
};
