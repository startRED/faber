// Opening a conversation's thread on the shared server: start, resume or fork, and every way it can fail before its first
// turn. A server already holding the saved thread ignores new settings, so a resume lets go of it first (unsubscribe).
import { theirNames } from '../../core/own_servers.ts';
import { guarded } from '../contract.ts';
import type { ConversationIdentity } from '../contract.ts';
import { refusedWith } from './args.ts';
import { at, has, isObject, list, str, text } from '../json.ts';
import { take } from '../text.ts';
import { int } from './fields.ts';
import { holdHooks, hooksIn, serversIn, skillsIn } from './outside.ts';
import type { Outside, Question } from './outside.ts';
import type { Json } from '../json.ts';
import { addServers, addWords, configOf, holdProjectConfig, skipSkills, threadParams } from './params.ts';
import type { Asked } from './params.ts';
import type { CodexDelivery, ReadRules } from './rules.ts';
import {
  dropThread,
  HEALTH_GRACE,
  now,
  publish,
  removeThread,
  request,
  startCompaction,
  startTurn,
  stopNative,
  stopServer,
  write,
} from './service.ts';
import type { ForkCopy, Service, Waiting } from './service.ts';
import { settleRelease } from './release.ts';
import { failed, type Thread } from './thread.ts';

const START_GRACE = 30_000;
const RESTORE_GRACE = 90_000;
const CONFIG_GRACE = 30_000;
export const OPEN_TIMEOUT = 'reason.codexThreadOpenTimeout';
/** Internal: this protected resume stayed queued and the driver never sent its turn. */
export const IDLE_RESUME_UNCONFIRMED = 'reason.codexIdleResumeUnconfirmed';

// ------------------------------------------------------------------------------------------------------------ what is sent

/** Goes into the thread's shell environment, beside the sandbox's own variables: never in the process or its arguments. */
const tokenEnv = ({ id, token }: ConversationIdentity): Json => ({
  FABER_AGENT_TOKEN: token,
  FABER_AGENT_AUTH: token,
  FABER_CONVERSATION: id,
  FABER_AGENT_DEPTH: '1',
});

/** Faber's own sandbox names what is inside the folder, so an isolated thread or a side question has it read once, now. */
const readRules = async ({ params: { cwd, permissions, instructions }, ownCopy }: Pick<Thread, 'params' | 'ownCopy'>, { options: { rules }, greeting }: Pick<Service, 'options' | 'greeting'>): Promise<ReadRules> => {
  const sandboxed = permissions === 'isolated' || instructions !== undefined;
  const sandbox = sandboxed ? await rules.access.sandboxConfig(cwd, instructions === undefined) : {};
  // The backend of an older release takes no writable folder inside a closed one.
  const copied = greeting.guardedMxc && guarded(permissions) && (await ownCopy?.()) !== undefined;
  return { ...rules, access: { ...rules.access, sandboxConfig: () => sandbox, dataSandboxConfig: (root, writable) => rules.access.dataSandboxConfig(root, writable, copied) } };
};
export const openParams = async (t: Pick<Thread, 'params' | 'opening' | 'identity' | 'ownCopy'>, svc: Pick<Service, 'options' | 'greeting'>): Promise<Asked> => {
  const { area } = svc.options;
  const rules = await readRules(t, svc);
  const asked = threadParams(area, t.params, rules);
  const { params } = asked;
  let { method } = asked;
  const { fork, goal } = t.opening;
  if (svc.greeting.releases) {
    // A protected resume waits for this runtime to release its old identity.
    configOf(params)['thread_unload_delay_secs'] = 2;
    // Faber has its own transcript and only needs the native id and model from this reply.
    if (method === 'thread/resume') params['excludeTurns'] = true;
  }
  if (goal === 'hold') configOf(params)['features.goals'] = false;
  else if (goal === 'rearmConfirmed') configOf(params)['features.goals'] = true;
  // The person's "never touch" rules: a guarded sandbox keeps them read-only, for commands too.
  if (guarded(t.params.permissions) && t.params.instructions === undefined && isObject(params['config'])) {
    rules.access.keepReadOnly(params['config'], t.params.tuning.protected ?? []);
  }
  if (fork) {
    method = 'thread/fork';
    params['threadId'] = fork.point.session;
    params['lastTurnId'] = fork.point.cursor.turn;
    params['excludeTurns'] = true;
    delete params['dynamicTools'];
  }
  const identity = t.identity?.identity;
  if (identity?.token !== undefined) {
    const config = configOf(params);
    const set = config['shell_environment_policy.set'];
    config['shell_environment_policy.set'] = { ...(isObject(set) ? set : {}), ...tokenEnv(identity) };
  }
  return { method, params };
};

const withStartCard = (svc: Service, t: Thread, params: Json, delivery: CodexDelivery | undefined): void => {
  if (svc.options.area === 'project' && t.params.instructions === undefined && delivery?.startCard !== undefined) addWords(params, delivery.startCard);
};
const sendOpen = (svc: Service, t: Thread, { method, params }: Asked): Promise<void> => {
  const by = now(svc) + (method === 'thread/start' ? START_GRACE : RESTORE_GRACE);
  return request(svc, method, params, { for: 'thread', key: t.key, by });
};

/** What depends on the folder itself. One that cannot be read opens nothing: this conversation alone hears it. */
const readFolder = async (svc: Service, t: Thread): Promise<{ readonly asked: Asked; readonly folders: readonly string[] } | undefined> => {
  try {
    return { asked: await openParams(t, svc), folders: await svc.options.rules.launch.codexFolders(t.params.cwd) };
  } catch (error) {
    console.error('faber: the rules of a Codex thread could not be prepared:', error);
    failBeforeOpen(svc, t.key, 'error.projectSandbox');
    return undefined;
  }
};

/** Isolated, or a question of Faber's own: no tool server of the account may start. */
const bare = ({ params }: Thread): boolean => params.permissions === 'isolated' || params.instructions !== undefined;

/** Only names the config has are turned off: Codex refuses the thread over another. */
const openPlainly = async (svc: Service, t: Thread, outside: Outside): Promise<void> => {
  const read = await readFolder(svc, t);
  if (!read) return;
  const { asked, folders } = read;
  const { method, params } = asked;
  if (svc.greeting.guardedMxc && guarded(t.params.permissions)) configOf(params)['windows.sandbox'] = 'mxc';
  const delivery = t.delivery ?? svc.greeting.tools;
  withStartCard(svc, t, params, delivery);
  // Extra skill roots are process-wide; discovery and bounded instructions belong only to this thread. The guide's line goes
  // into a new thread only: a resumed one keeps what it was started with.
  const guide = method === 'thread/start' ? delivery.guideNote : undefined;
  const words = [delivery.projectSkillDescriptions, delivery.skillInstructions, guide].filter((part) => part !== undefined).join('\n\n');
  if (words !== '') addWords(params, words);
  // The project's own stay, but for the ones the person switched off in it.
  const kept = outside.project.filter((name) => !theirNames(delivery.disabledServers, 'codex').includes(name));
  addServers(params, delivery.launches, outside.servers.filter((name) => !kept.includes(name)), delivery.disabledServers);
  for (const [key, value] of delivery.agentOverrides) configOf(params)[key] = value;
  skipSkills(params, delivery, outside.skills);
  holdHooks(configOf(params), outside.hooks);
  holdProjectConfig(params, folders, delivery, false);
  return sendOpen(svc, t, asked);
};

/** No tool server at all, the project's included. */
const openWithoutServers = async (svc: Service, t: Thread, { servers, skills }: Outside): Promise<void> => {
  const read = await readFolder(svc, t);
  if (!read) return;
  const { asked, folders } = read;
  const { params } = asked;
  withStartCard(svc, t, params, t.delivery);
  addServers(params, [], servers, []);
  skipSkills(params, t.delivery, skills);
  holdProjectConfig(params, folders, t.delivery, t.params.instructions !== undefined);
  return sendOpen(svc, t, asked);
};

// --------------------------------------------------------------------------------------------------------- one step onwards

/** Another conversation has the saved thread loaded, or is on its way to it. */
const heldByPeer = (svc: Service, t: Thread, saved: string): boolean => {
  const { openings, threads } = svc;
  if ([...threads.values()].some((old) => old !== t && old.id === saved && old.end.release.kind !== 'unloaded')) return true;
  const onTheWay = [...svc.waiting.values()].flatMap((w) =>
    w.for === 'unsubscribe' || w.for === 'goal' || w.for === 'thread' || w.for === 'revert' ? [w.key] : [],
  );
  return [...onTheWay, ...openings.exposure.keys(), ...openings.reopening.keys()].some(
    (key) => key !== t.key && threads.get(key)?.params.resume === saved,
  );
};

const unsubscribe = async (svc: Service, t: Thread, saved: string): Promise<void> => {
  // A subscribed loaded thread ignores a resume's settings, a newly minted token included.
  const id = `faber-unsubscribe-${t.key}`;
  svc.waiting.set(id, { for: 'unsubscribe', key: t.key, by: now(svc) + START_GRACE });
  const sent = await write(svc, { id, method: 'thread/unsubscribe', params: { threadId: saved } });
  if (sent !== 'ok') await stopServer(svc);
};
/** Asks Codex for what it has of its own, all at once; `outsideAnswer` opens the thread with the last reply. */
const readOutside = async (svc: Service, t: Thread): Promise<void> => {
  svc.openings.exposure.set(t.key, now(svc) + CONFIG_GRACE);
  t.opening.outside = {};
  const { cwd } = t.params;
  const ownConfig = (t.delivery ?? svc.greeting.tools).ownConfig;
  const asked: [Question, string, Json][] = [
    // A folder whose own config stays out of the thread has no server to name.
    ['config', 'config/read', { includeLayers: false, ...((bare(t) || ownConfig) && { cwd }) }],
    // Read again each time: one installed since this server started counts.
    ['skills', 'skills/list', { cwds: [cwd], forceReload: true }],
    ...(hooksMatter(svc, t) ? [['hooks', 'hooks/list', { cwds: [cwd] }] as [Question, string, Json]] : []),
  ];
  for (const [what, method, params] of asked) {
    if ((await write(svc, { id: `faber-outside-${what}-${t.key}`, method, params })) !== 'ok') return stopServer(svc);
  }
};
/** Only a trusted project's hooks may run, and only where this process runs any. */
const hooksMatter = (svc: Service, t: Thread): boolean =>
  !bare(t) && (t.delivery ?? svc.greeting.tools).ownConfig && (!guarded(t.params.permissions) || svc.options.userHooks);

/** Takes the opening one step further: let go of the saved thread, ask for its goal, read the config, then open it. */
export const openThread = async (svc: Service, t: Thread): Promise<void> => {
  const { opening, identity, params } = t;
  const saved = params.resume;
  const itsOwn = identity !== undefined && (identity.identity.token !== undefined || opening.nativeGoal !== 'ordinary');
  if (!opening.fork && !opening.unsubscribed && itsOwn && saved !== undefined) {
    if (heldByPeer(svc, t, saved)) {
      // Reloading a live runtime kills its terminals. Once its unload is confirmed the successor loads the thread again.
      if (!svc.openings.resuming.has(t.key)) svc.openings.resuming.set(t.key, now(svc) + RESTORE_GRACE);
      return;
    }
    svc.openings.resuming.delete(t.key);
    return unsubscribe(svc, t, saved);
  }
  if (opening.goal === 'check' && saved !== undefined) {
    return request(svc, 'thread/goal/get', { threadId: saved }, { for: 'goal', key: t.key, by: now(svc) + HEALTH_GRACE });
  }
  return readOutside(svc, t);
};
export const openIfLive = async (svc: Service, key: number): Promise<void> => {
  const t = svc.threads.get(key);
  if (t && !t.end.closing) await openThread(svc, t);
};

// -------------------------------------------------------------------------------------------------------------- it failed

/** No thread or turn was sent, even if another conversation still uses this server. */
export const failBeforeOpen = (svc: Service, key: number, reason: string): void => {
  const t = removeThread(svc, key);
  if (!t) return;
  // Even after a stop settled its reply, the engine must retire this handle before another send can use it.
  if (!t.end.closing) failed(t, reason);
  t.sink({ type: 'writerExit', confirmed: true });
};

/** The provider may have opened a runtime even though it never took a turn: the thread stays until its late answer. */
export const abandonOpen = (svc: Service, key: number, message: string): void => {
  const t = svc.threads.get(key);
  if (!t) return;
  const report = !t.end.closing;
  const unsent = t.turn.queued;
  Object.assign(t.end, { closing: true, stopChildren: true, release: { kind: 'unconfirmedOpen' } });
  t.turn.queued = [];
  t.turn.compact = { kind: 'none' };
  t.identity?.identity.revoke();
  publish(svc, t);
  if (report) failed({ ...t, turn: { ...t.turn, queued: unsent } }, message);
};

/** A late open can only give an id for cleanup. It claims no peer's runtime. */
export const cleanupLateOpen = async (svc: Service, key: number, native: string | undefined): Promise<void> => {
  const t = svc.threads.get(key);
  if (!t) return;
  if (native === undefined || svc.byId.has(native) || svc.subagents.has(native)) {
    t.end.release = { kind: 'unconfirmedOpen' };
    publish(svc, t);
    return;
  }
  svc.byId.set(native, key);
  t.id = native;
  t.end.release = { kind: svc.greeting.releases ? 'lateOpen' : 'unconfirmedOpen' };
  await stopNative(svc, key);
};
export const discardFork = (svc: Service, key: number, copy: string): Promise<void> => {
  abandonOpen(svc, key, OPEN_TIMEOUT);
  return cleanupLateOpen(svc, key, copy);
};

// ------------------------------------------------------------------------------------------------------------- the answers

/** A reply to `readOutside`. True when the line was one. Never opened with what cannot be told: the message waits, and says so. */
export const outsideAnswer = async (svc: Service, message: unknown): Promise<boolean> => {
  const [, what, number] = /^faber-outside-(config|skills|hooks)-(\d+)$/.exec(text(at(message, 'id'))) ?? [];
  if (number === undefined) return false;
  const key = Number(number);
  const t = svc.threads.get(key);
  if (!svc.openings.exposure.has(key)) return true;
  const found = t?.opening.outside;
  if (!t || !found) {
    svc.openings.exposure.delete(key);
    return true;
  }
  const result = at(message, 'result');
  // Without the list of hooks none runs, which is safe; the other two have no such answer.
  const read = what === 'config' ? serversIn(result) : what === 'skills' ? skillsIn(result, svc.greeting.tools.skills) : (hooksIn(result) ?? 'unread');
  if (read === undefined) {
    svc.openings.exposure.delete(key);
    failBeforeOpen(svc, key, bare(t) ? 'error.projectSandbox' : 'reason.codexServersUnread');
    return true;
  }
  const { config, skills, hooks } = Object.assign(found, { [what as Question]: read });
  if (!config || !skills || (hooksMatter(svc, t) && !hooks)) return true;
  svc.openings.exposure.delete(key);
  const outside: Outside = { ...config, skills, ...(Array.isArray(hooks) && { hooks }) };
  await (bare(t) ? openWithoutServers(svc, t, outside) : openPlainly(svc, t, outside));
  return true;
};

export const unsubscribed = async (svc: Service, w: Extract<Waiting, { for: 'unsubscribe' }>, message: unknown): Promise<void> => {
  const t = svc.threads.get(w.key);
  const status = text(at(message, 'result', 'status'));
  if (w.by <= now(svc)) failBeforeOpen(svc, w.key, OPEN_TIMEOUT);
  else if (at(message, 'error') !== null || !['unsubscribed', 'notSubscribed', 'notLoaded'].includes(status)) {
    failBeforeOpen(svc, w.key, 'error.channel.token');
  } else if (t) t.opening.unsubscribed = true;
  if (t?.opening.unsubscribed) await openIfLive(svc, w.key);
};

const UNFINISHED_GOALS = ['active', 'paused', 'budgetLimited', 'usageLimited'];
/** A missing or finished goal must not keep the next one from starting. When it cannot be told, the hold stays. */
export const goalAnswered = async (svc: Service, key: number, message: unknown): Promise<void> => {
  const t = svc.threads.get(key);
  if (!t || t.end.closing) return;
  const result = at(message, 'result');
  const goal = at(result, 'goal');
  const status = text(at(goal, 'status'));
  const safe = has(result, 'goal') && (goal === null || status === 'complete');
  if (safe) t.opening.goal = 'allow';
  else if (t.opening.nativeGoal !== 'rearm') t.opening.goal = 'hold';
  else t.opening.goal = UNFINISHED_GOALS.includes(status) ? 'rearmConfirmed' : 'rearm';
  if (safe && t.params.resume !== undefined) t.sink({ type: 'nativeGoalHoldCleared', sessionId: t.params.resume, afterRearm: false });
  await openThread(svc, t);
};
export const goalOverdue = async (svc: Service, key: number): Promise<void> => {
  const t = svc.threads.get(key);
  if (!t || t.end.closing) return;
  t.opening.goal = t.opening.nativeGoal === 'rearm' ? 'rearm' : 'hold';
  await openThread(svc, t);
};

/** A thread answered after its conversation closed or gave up on it. */
const lateThread = async (svc: Service, t: Thread, message: unknown): Promise<void> => {
  const code = int(at(message, 'error', 'code'));
  // These protocol errors reject the call before running the opening method.
  if (!has(message, 'result') && (code === -32601 || code === -32602)) {
    removeThread(svc, t.key);
    t.sink({ type: 'writerExit', confirmed: true });
    return;
  }
  const { fork, beforeTurn } = t.opening;
  const id = text(at(message, 'result', 'thread', 'id'));
  const usable =
    at(message, 'error') === null && id !== '' && fork?.point.session !== id && (beforeTurn === undefined || t.params.resume === id);
  await cleanupLateOpen(svc, t.key, usable ? id : undefined);
};

const RETRIES = [/^thread (.+?) is closing; retry (?:thread\/resume )?after the thread is closed$/s, /^thread (.+) already has an active writer$/s];
const RESUME_GRACE = 90_000;
const RESUME_DELAY = 100;
/** Another access level is another server, and the one before keeps the thread's file until it ends: some seconds. */
const HELD_GRACE = 15_000;
const HELD_DELAY = 500;
/**
 * The saved thread is still held: by a runtime this server is closing, or by a writer whose lock outlives its unload notice.
 * Both are asked once more, which only helps a short-lived lock; a writer still running ends in a fresh thread from the
 * engine. The server refused the open before taking any input.
 */
const retryHeld = (svc: Service, key: number, message: unknown, detail: string): boolean => {
  if (at(message, 'error', 'code') !== -32600) return false;
  const [closing, held] = RETRIES.map((words) => words.exec(detail)?.[1]);
  const id = (svc.greeting.releases ? closing : undefined) ?? held;
  const t = svc.threads.get(key);
  if (id === undefined || !t || t.end.closing || (t.opening.retryHeldUntil ?? Infinity) <= now(svc) || t.opening.fork || t.params.resume !== id) return false;
  const first = t.opening.retryHeldUntil === undefined;
  t.opening.retryHeldUntil ??= now(svc) + HELD_GRACE;
  const owner = svc.threads.get(svc.byId.get(id) ?? -1);
  const wait = owner?.end.release.kind === 'pending' ? RESUME_GRACE : first ? RESUME_DELAY : HELD_DELAY;
  svc.openings.reopening.set(key, now(svc) + wait);
  return true;
};

const failedOpen = (svc: Service, key: number, detail: string): void => {
  const t = svc.threads.get(key);
  const message = `Codex thread failed: ${detail}`;
  if (t?.opening.fork || t?.opening.beforeTurn !== undefined) dropThread(svc, key, message);
  else t?.sink({ type: 'error', message, fatal: true });
};

export const threadAnswered = async (svc: Service, w: Extract<Waiting, { for: 'thread' | 'revert' }>, message: unknown): Promise<void> => {
  if (w.by !== undefined && w.by <= now(svc)) abandonOpen(svc, w.key, OPEN_TIMEOUT);
  const t = svc.threads.get(w.key);
  if (!t) return;
  if (t.end.closing) return lateThread(svc, t, message);
  const detail = refusedWith(message);
  if (detail === undefined) return opened(svc, t, message, false);
  if (!retryHeld(svc, w.key, message, detail)) failedOpen(svc, w.key, detail);
};

export const revertAnswered = async (svc: Service, w: Extract<Waiting, { for: 'thread' | 'revert' }>, message: unknown): Promise<void> => {
  const t = svc.threads.get(w.key);
  if (!t) return;
  const original = t.params.resume;
  const error = at(message, 'error');
  const valid = error === null && original !== undefined && at(message, 'result', 'thread', 'id') === original;
  const late = t.end.closing || (w.by !== undefined && w.by <= now(svc));
  if (valid && !late) return opened(svc, t, message, true);
  const detail = str(at(error, 'message'));
  abandonOpen(svc, w.key, late ? OPEN_TIMEOUT : detail === undefined ? 'error.sessionLost' : `Codex thread failed: ${detail}`);
  // The cut can still rewrite and reload this runtime after it was cancelled. Let go of it only after its reply, and only
  // of the original thread, if no peer owns it.
  const rejected = !has(message, 'result') && isObject(error);
  await cleanupLateOpen(svc, w.key, valid || rejected ? original : undefined);
};

/** Before a fork is used, its last turn must be the one it was cut at. */
export const forkAnswered = async (svc: Service, w: Extract<Waiting, { for: 'forkTail' }>, message: unknown): Promise<void> => {
  const t = svc.threads.get(w.key);
  if (w.by <= now(svc) || t?.end.closing) return discardFork(svc, w.key, w.copy.id);
  const detail = refusedWith(message);
  if (detail !== undefined) return failedOpen(svc, w.key, detail);
  const fork = t?.opening.fork;
  if (!t || !fork) return;
  const tail = list(at(message, 'result', 'data'));
  if (tail.length !== 1 || at(tail[0], 'id') !== fork.point.cursor.turn || at(tail[0], 'status') === 'inProgress') {
    return dropThread(svc, w.key, 'error.sessionLost');
  }
  fork.verified = true;
  await opened(svc, t, { result: { thread: w.copy, model: w.copy.model } }, false);
};

// ------------------------------------------------------------------------------------------------------------- it is open

const opened = async (svc: Service, t: Thread, message: unknown, reverted: boolean): Promise<void> => {
  const { opening, params, reading } = t;
  const result = at(message, 'result');
  const id = text(at(result, 'thread', 'id'));
  const { fork, beforeTurn } = opening;
  const wrong = (beforeTurn !== undefined && (id === '' || params.resume !== id)) || (fork !== undefined && (id === '' || id === fork.point.session));
  if (wrong) return dropThread(svc, t.key, 'error.sessionLost');
  const model = str(at(result, 'model')) ?? str(at(result, 'thread', 'model')) ?? '';
  if (fork && !fork.verified) {
    const asked = { threadId: id, limit: 1, sortDirection: 'desc', itemsView: 'summary' };
    const copy: ForkCopy = { id, ...(model === '' ? {} : { model }) };
    return request(svc, 'thread/turns/list', asked, { for: 'forkTail', key: t.key, by: now(svc) + RESTORE_GRACE, copy });
  }
  if (!reverted && beforeTurn !== undefined) {
    reading.model = text(at(result, 'model'));
    return request(svc, 'thread/revert', { threadId: id, beforeTurnId: beforeTurn }, { for: 'revert', key: t.key, by: now(svc) + RESTORE_GRACE });
  }
  if (model !== '') reading.model = model;
  delete opening.beforeTurn;
  if (svc.process.named) publish(svc, t);
  t.sink({ type: 'started', sessionId: id, model: reading.model === '' ? 'codex' : reading.model });
  reportStart(svc, t);
  const replaced = svc.byId.get(id);
  svc.byId.set(id, t.key);
  t.id = id;
  if ((opening.goal === 'rearm' || opening.goal === 'rearmConfirmed') && params.resume === id) {
    t.sink({ type: 'nativeGoalHoldCleared', sessionId: id, afterRearm: true });
  }
  await introduce(svc, t, id);
  if (t.turn.compact.kind === 'queued') await startCompaction(svc, t, id);
  for (const turn of t.turn.queued.splice(0)) await startTurn(svc, t, id, turn);
  // The loaded runtime is subscribed again, or this is a new runtime after unload.
  if (replaced !== undefined && replaced !== t.key) settleRelease(svc, replaced, { kind: 'settled' });
};

const reportStart = (svc: Service, t: Thread): void => {
  const { greeting } = svc;
  if (greeting.seenSent || !greeting.seen) return;
  t.sink({ type: 'startReport', seen: { vendor: 'codex', ...greeting.seen } });
  greeting.seenSent = greeting.tools.skills === undefined || greeting.seen.skills !== undefined;
};
/** Gives the thread the person's title and asks for its skills. Untracked: an older server's refusal stays silent. */
const introduce = async (svc: Service, t: Thread, id: string): Promise<void> => {
  const { title } = t.opening;
  if (t.params.instructions === undefined && title !== undefined) {
    delete t.opening.title;
    await write(svc, { id: `faber-name-${t.key}`, method: 'thread/name/set', params: { threadId: id, name: take(title, 60) } });
  }
  await write(svc, { id: `faber-commands-${t.key}`, method: 'skills/list', params: { cwds: [t.params.cwd] } });
};
