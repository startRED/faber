// The engine's memory of a conversation: the record everybody reads, and which module may write each part of it.
//
// - One record for each conversation in memory, held by src/engine/conversations. Everybody reads the same object; nobody
//   keeps a copy past an `await`: read it again.
// - A change goes through `Conversations.edit(id, owner, change)`. The type below lets an owner write only its own fields, so
//   a module that wants another field asks that field's owner.
// - What only one module needs stays in that module, in a `Map` from the conversation's id to a small object of its own, and
//   goes when the news `gone` says so (src/contract/news.ts). Such state is never added to the record.
import type { AgentCommand, Conversation, Message, Vendor } from '../shared/model.ts';

/**
 * A conversation in memory. The fields added here live only while it is in memory: the codec writes the ones it knows, so
 * they never reach the disk or the screen.
 */
export interface LiveConversation extends Conversation {
  /** The person stopped it, and nothing was sent since. */
  stopped?: boolean;
  /** Its context is being compacted. */
  compacting?: boolean;
  /** The queued turn the person sent on right after Stop: it goes out when the stopped turn has ended. */
  sendAfterStop?: string;
  /** What its CLIs last said their commands are. */
  commands?: Partial<Record<Vendor, AgentCommand[]>>;
  /** The session and cost its CLI reported for the turn, until the turn ends. */
  reported?: { session?: string; costUsd?: number };
}

/**
 * Which fields of the record a module writes. `conversations` makes, moves, copies and branches whole records. One field has two
 * writers: `waits` sets `waitingOn`, and `turns` ends it in the same change as the turn, because a send that could not be saved
 * puts it back. A turn that begins deletes it; a Stop sets only its `problem`.
 */
export interface FieldsOf {
  conversations: keyof LiveConversation;
  turns: 'choice' | 'queued' | 'stopped' | 'sendAfterStop' | 'ended' | 'updatedAt' | 'projectStartPending' | 'reported' | 'waitingOn';
  sessions:
    | 'sessions'
    | 'sessionKits'
    | 'sessionStartCards'
    | 'sessionResourceDigests'
    | 'sessionGuideDigests'
    | 'sessionInstructionDigests'
    | 'tentative'
    | 'costBase'
    | 'codexGoalIntent'
    | 'context'
    | 'freshAfter'
    | 'nativeFork'
    | 'compacting'
    | 'commands'
    | 'commandGate';
  approvals: 'access' | 'allowAlways' | 'allowAlwaysEpochs' | 'codexPlan';
  waits: 'keepGoing' | 'waitingOn';
  tools: 'biggerOffered';
  siblings: 'startedBy' | 'delegatedSkills' | 'pendingParentReport' | 'emptyEnds';
  plans: 'plan' | 'estimate' | 'stuck' | 'spentUsd' | 'followUps';
  projects: 'copy' | 'workingFolder';
  goals: 'goalFix';
  browser: 'browser';
  library: 'pieceValues';
  changes: 'rewindNotice' | 'rewindSummary' | 'rewindNative';
}
export type Owner = keyof FieldsOf;

/** A conversation as everybody else sees it. */
export type Read = Readonly<Omit<LiveConversation, 'messages'>> & { readonly messages: readonly Readonly<Message>[] };
/** A conversation as its owner of these fields sees it: they may be set, or deleted when the field is optional. */
export type Editable<O extends Owner> = Omit<Read, FieldsOf[O]> & Pick<LiveConversation, FieldsOf[O]>;

/** A reply under way, named so that late work can tell it is no longer the one it was for. */
export interface TurnRef {
  readonly conversation: string;
  readonly reply: string;
  /** The session that answers it: numbers only grow, and a replaced session keeps its own. */
  readonly sid: number;
}
