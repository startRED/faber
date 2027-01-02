// What the request that just ended gives a lesson to stand on, from Faber's own records.
import type { Services } from '../../contract/ports.ts';
import type { Read } from '../../contract/state.ts';
import { resultKind } from '../../core/conversation_state.ts';
import { said } from '../../core/model.ts';
import { checkRuns, hasSourceEdits, request } from '../../core/proof.ts';
import { valueText } from '../../shared/codec/json.ts';
import type { Conversation, EndKind, Message } from '../../shared/model.ts';
import type { Run } from '../../store/lessons.ts';

export interface Source {
  readonly project: string;
  readonly folder: string;
  /** The person's message this work answers. */
  readonly request: string;
  readonly reply: string;
  /** The reply already has its line or its card. */
  readonly noted: boolean;
  readonly runs: readonly Run[];
  readonly said: readonly string[];
  readonly answered: string;
  /** A check passed and none was left failing. */
  readonly checked: boolean;
  /** A check was left failing, or the turn failed. */
  readonly failed: boolean;
  readonly edited: boolean;
  /** What the tools of this request were given, as text. */
  readonly inputs: () => string[];
}

const byPerson = (message: Readonly<Message>): boolean => message.role === 'user' && !message.wake;

/** The finished answer a lesson may come from: the person's own project conversation, not a helper's, not a standing goal's fix. */
function finished(c: Read | undefined): Readonly<Message> | undefined {
  if (!c || c.area !== 'project' || c.temporary || c.startedBy !== undefined || c.sideOf !== undefined || c.goalFix !== undefined) return undefined;
  const last = c.messages.at(-1);
  return last?.role === 'assistant' && last.status === 'done' ? last : undefined;
}

export async function sourceOf(s: Services, conversation: string): Promise<Source | undefined> {
  if (!finished(s.conversations.get(conversation))) return undefined;
  const folder = await s.conversations.folder(conversation).catch(() => undefined);
  const c = s.conversations.get(conversation);
  const reply = finished(c);
  if (folder === undefined || !c || !reply || c.projectId === undefined) return undefined;
  const record = c as Conversation;
  const runs = checkRuns(record, folder).map(([command, passed]) => ({ command, passed }));
  // A check is settled by its last run: one that failed and then passed is a pass.
  const settled = [...new Map(runs.map((run) => [run.command, run.passed])).values()];
  const gate = reply.checks?.state;
  const failed = settled.includes(false) || gate === 'failed' || resultKind(record) === 'failed';
  const mine = c.messages.filter(byPerson);
  return {
    project: c.projectId,
    folder,
    request: mine.at(-1)?.id ?? '',
    reply: reply.id,
    noted: reply.lesson !== undefined,
    runs,
    said: mine.map((message) => message.text),
    answered: said(reply as Message),
    checked: !failed && (settled.includes(true) || gate === 'passed') && gate !== 'running' && gate !== 'needsYou',
    failed,
    edited: hasSourceEdits(record, folder),
    inputs: () => request(record).flatMap((message) => message.tools ?? []).map((tool) => valueText(tool.input)),
  };
}

/** The request ended done, with a check that passed. */
export const endedWell = (source: Source, end: EndKind | null): boolean => source.checked && end === 'done';
