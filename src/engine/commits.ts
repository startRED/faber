// What the files of a conversation changed (`commits/changes.ts`), and committing it (`commit.ts`). `changes` is the module
// that can take changes back.
import type { Changes, LeafFactory } from '../contract/ports.ts';
import type { AnswerChangePatch, AnswerChanges } from '../shared/projects.ts';
import { commitsOf } from './commit.ts';
import { changeReads } from './commits/changes.ts';

// contract-request: what one reply changed is read from its rewind point, so these belong to `Changes` (lane rewind).
export interface AnswerReads extends Changes {
  answerChanges(conversation: string, message: string, offset: number): Promise<AnswerChanges>;
  answerChangePatch(conversation: string, message: string, path: string, offset: number): Promise<AnswerChangePatch>;
}

export const commits: LeafFactory<'commits'> = (s) => {
  const reads = changeReads(s);
  const saves = commitsOf(s);
  const answers = (): AnswerReads => s.changes as AnswerReads;
  return {
    handlers: {
      changes: ({ id, cursor }) => reads.page(id, cursor ?? undefined),
      change_patch: ({ id, path }) => reads.patch(id, path),
      answer_changes: async ({ id, messageId, offset }) => answers().answerChanges(id, messageId, offset),
      answer_change_patch: async ({ id, messageId, path, offset }) => answers().answerChangePatch(id, messageId, path, offset),
      commit_files: ({ id }) => saves.files(id),
      commit_local: ({ id, paths, message }) => saves.save(id, paths, message),
      commit_message: ({ id, paths }) => saves.message(id, paths),
    },
  };
};
