// What Codex asks of Faber: a tool call, an approval, a question, a form. Every request gets an answer, and a refusal is
// always safe: with no live conversation to ask, nothing is allowed.
import { approvalAction, approvalDetails, sandboxRetry, withFolder } from './approvals.ts';
import { FILE_CHANGE, noteChange, withChanges } from './changes.ts';
import type { AskedPatch } from './changes.ts';
import { guarded } from '../contract.ts';
import { at, str, text } from '../json.ts';
import { idText } from './fields.ts';
import { questionAnswers, questionCard } from './questions.ts';
import { ELICITATION, elicitationCard, PERMISSIONS, refusal } from './replies.ts';
import type { CardReply } from './replies.ts';
import { COMMAND_EXIT_PREFIX } from './items.ts';
import type { CommandOutput } from './runner.ts';
import { answer, publish, write } from './service.ts';
import type { Service } from './service.ts';
import { ownerOf } from './subagents.ts';
import { shut, stopping } from './thread.ts';
import type { Thread } from './thread.ts';
import { offeredTool, REVIEWER_ALONE } from './tool-calls.ts';
import { dynamicResult } from './words.ts';

const CALL = 'item/tool/call';
const QUESTION = 'item/tool/requestUserInput';
const FILES_AND_COMMANDS = ['item/commandExecution/requestApproval', FILE_CHANGE];

const accepts = (t: Thread | undefined): Thread | undefined =>
  t && !shut(t) && !stopping(t.turn) && t.turn.notice !== 'suppressed' ? t : undefined;

export const serverRequest = async (svc: Service, method: string, id: unknown, params: unknown): Promise<void> => {
  const named = text(at(params, 'threadId'));
  const key = svc.byId.get(named);
  if (method === CALL) return toolCall(svc, accepts(svc.threads.get(key ?? -1)), id, params);
  const t = key === undefined ? subagentOwner(svc, named) : accepts(svc.threads.get(key));
  if (method.endsWith('requestApproval')) return approval(svc, t, method, { id, params, times: 1 });
  // An internal question has nobody to ask.
  const asks = t?.params.instructions === undefined ? t : undefined;
  if (method === QUESTION) return question(svc, asks, id, params);
  if (method === ELICITATION) return form(svc, asks, id, params);
  await write(svc, { id, error: { code: -32601, message: `Faber does not handle ${method} yet` } });
};

/**
 * A subagent's request is its conversation's: the person answers it on the same card, by the same rules. Only while the turn
 * it serves is under way: a late one reaches no other reply, and is refused.
 */
const subagentOwner = (svc: Service, thread: string): Thread | undefined => {
  const owner = ownerOf(svc.subagents, thread);
  const t = accepts(svc.threads.get(owner?.key ?? -1));
  return owner?.turn !== undefined && t?.turn.id === owner.turn ? t : undefined;
};

// ------------------------------------------------------------------------------------------------------------- tool calls

const toolCall = async (svc: Service, t: Thread | undefined, id: unknown, params: unknown): Promise<void> => {
  const { tools } = svc.options.rules;
  const name = text(at(params, 'tool'));
  const offered = offeredTool(name, tools);
  if (!offered) return runCommand(svc, t, name, id, params);
  if (!t || !offered.may(t.params)) {
    const alone = offered.event === 'teamCall' && t?.params.helper === 'reviewer';
    await answer(svc, id, dynamicResult(false, alone ? REVIEWER_ALONE : offered.refusal));
    return;
  }
  const call = text(at(params, 'callId'));
  t.asks.calls.set(call, id);
  t.sink({ type: offered.event, id: call, input: at(params, 'arguments'), ...(offered.tool === undefined ? {} : { tool: offered.tool }) });
};

const COULD_NOT_START: CommandOutput = { success: false, text: 'error.projectSandbox', confirmed: true };
/** An isolated conversation's only way to run something: the policy decides, and Faber's own sandbox holds it. */
const runCommand = async (svc: Service, t: Thread | undefined, name: string, id: unknown, params: unknown): Promise<void> => {
  const isolated = t?.params.permissions === 'isolated' && t.params.instructions === undefined && name === 'run_command';
  const runner = t?.identity?.runner ?? svc.options.runner;
  const plan = isolated ? await runner.plan(t.params.cwd, at(params, 'arguments')) : undefined;
  if (!t || !plan) {
    await answer(svc, id, dynamicResult(false, 'The working-folder policy declined this command.'));
    return;
  }
  const identity = t.identity?.identity;
  const clean = (words: string): string => (identity?.token === undefined ? words : words.replaceAll(identity.token, '[redacted]'));
  const running = runner.start(plan, t.params.cwd, identity);
  t.writers.commands.set(JSON.stringify(id), { cancel: () => running.cancel(), running: true });
  running.done.then(
    (output) => svc.commandDone(t.key, id, { ...output, text: clean(output.text) }),
    () => svc.commandDone(t.key, id, COULD_NOT_START),
  );
  publish(svc, t);
};

/** Remembers how a command of Faber's own ended. Its processes stay owned until nothing of them is left. */
export const settleCommand = (svc: Service, t: Thread, request: unknown, output: CommandOutput): void => {
  const { commands, unconfirmed } = t.writers;
  const command = JSON.stringify(request);
  const known = commands.get(command);
  if (known) known.running = false;
  if (output.confirmed) {
    commands.delete(command);
    unconfirmed.delete(command);
  } else if (output.unresolved) unconfirmed.set(command, output.unresolved);
  else t.end.blocked = true;
  publish(svc, t);
};
export const commandEnded = async (svc: Service, key: number, request: unknown, output: CommandOutput): Promise<void> => {
  const t = svc.threads.get(key);
  const retried = t?.writers.unconfirmed.has(JSON.stringify(request)) === true;
  if (t) {
    settleCommand(svc, t, request, output);
    if (!output.confirmed) t.sink({ type: 'error', message: 'error.rewind.stopUnconfirmed', fatal: false });
  }
  if (retried) return;
  const code = output.exitCode === undefined ? [] : [{ type: 'inputText', text: `${COMMAND_EXIT_PREFIX}${output.exitCode}` }];
  await answer(svc, request, { success: output.success, contentItems: [{ type: 'inputText', text: output.text }, ...code] });
};

// ------------------------------------------------------------------------------------------------- approvals and questions

const show = (t: Thread, id: unknown, tool: string, input: unknown, reply?: CardReply, times = 1): void => {
  // Asked again it is another request to the engine, so that an answer to the first card on its way reaches nothing.
  const requestId = times === 1 ? idText(id) : `${idText(id)}#${times}`;
  t.asks.approvals.set(requestId, id);
  if (reply) t.asks.cards.set(requestId, reply);
  t.sink({ type: 'permission', requestId, tool, input });
};

/**
 * Full access shows no card of its own: Codex does not ask under the "never" policy, and if it still does, the engine
 * answers with the mode in force at that moment, so a switch to Ask is never raced. An isolated or internal thread is
 * refused outright.
 */
const mayAsk = ({ params }: Thread, method: string): boolean =>
  params.instructions === undefined &&
  (guarded(params.permissions) || (params.permissions === 'dontAsk' && FILES_AND_COMMANDS.includes(method)));

/** The conversation's own copy lies in Faber's data and is its to change, but for Plan. Not without the sandbox, which keeps the rest closed. */
const ownPlaces = async (svc: Service, { ownCopy, params: { cwd, permissions } }: Thread, params: unknown): Promise<readonly string[]> => {
  const folder = svc.greeting.guardedMxc && permissions !== 'plan' && !sandboxRetry(params) ? await ownCopy?.() : undefined;
  return folder === undefined ? [] : [folder, cwd];
};

/** The guards read the action alone, never the explanation, and the folder it runs in: `auth.json` says nothing without it. */
const forbidden = async (svc: Service, t: Thread, method: string, params: unknown): Promise<boolean> => {
  const { access } = svc.options.rules;
  const action = approvalAction(params);
  const named = str(at(params, 'cwd'));
  const cwd = named ?? t.params.cwd;
  try {
    return (
      (await access.touchesCredentials(action, method === FILE_CHANGE ? cwd : named, (name) => process.env[name])) ||
      (await access.namesProtected(method, action, cwd, t.params.tuning.protected ?? [])) ||
      (await access.deniesDataWrite(t.params.permissions, method, action, cwd, await ownPlaces(svc, t, params)))
    );
  } catch (error) {
    // A guard that cannot judge refuses, and the shared server goes on for everybody else.
    console.error('faber: a permission check failed:', error);
    return true;
  }
};

const approval = async (svc: Service, t: Thread | undefined, method: string, asked: AskedPatch): Promise<void> => {
  const { id, times } = asked;
  const params = withChanges(svc.patches, method, asked);
  if (!t || !mayAsk(t, method) || (await forbidden(svc, t, method, params))) {
    await answer(svc, id, refusal(method));
    return;
  }
  const { tool, input } = approvalDetails(method, params);
  const reply: CardReply | undefined = method === PERMISSIONS ? { kind: 'grant', permissions: at(params, 'permissions') } : undefined;
  show(t, id, tool, withFolder(input, str(at(params, 'cwd')), t.params.cwd), reply, times);
};

/** A patch's news. When its files change while its cards wait, those cards go and the new list is judged and asked instead. */
export const patchNews = async (svc: Service, method: string, params: unknown): Promise<void> => {
  const changed = noteChange(svc.patches, method, params);
  if (changed.length === 0) return;
  for (const t of [...svc.threads.values()]) {
    for (const [requestId, id] of [...t.asks.approvals]) {
      const asked = changed.find((one) => idText(one.id) === idText(id));
      if (!asked) continue;
      t.asks.approvals.delete(requestId);
      t.sink({ type: 'permissionWithdrawn', requestId });
      await approval(svc, accepts(t), FILE_CHANGE, { ...asked, times: asked.times + 1 });
    }
  }
};

/** A question is a card in every mode, like Claude Code's `AskUserQuestion`; nobody there, it goes on unanswered. */
const question = async (svc: Service, t: Thread | undefined, id: unknown, params: unknown): Promise<void> => {
  const card = t ? questionCard(params) : undefined;
  if (t && card) show(t, id, 'AskUserQuestion', { questions: card.questions }, { kind: 'questions', asked: card.asked });
  else await answer(svc, id, questionAnswers([], undefined));
};
const form = async (svc: Service, t: Thread | undefined, id: unknown, params: unknown): Promise<void> => {
  const card = t ? elicitationCard(params) : undefined;
  if (t && card) show(t, id, card.tool, card.input, card.reply);
  else await answer(svc, id, refusal(ELICITATION));
};
