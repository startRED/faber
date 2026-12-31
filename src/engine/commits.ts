// What the files of a conversation changed (`commits/changes.ts`), and committing it (`commit.ts`). `changes` is the module
// that can take changes back.
import type { LeafFactory } from '../contract/ports.ts';
import { commitsOf } from './commit.ts';
import { changeReads } from './commits/changes.ts';

export const commits: LeafFactory<'commits'> = (s) => {
  const reads = changeReads(s);
  const saves = commitsOf(s);
  return {
    handlers: {
      changes: ({ id, cursor }) => reads.page(id, cursor ?? undefined),
      change_patch: ({ id, path }) => reads.patch(id, path),
      answer_changes: async ({ id, messageId, offset }) => s.changes.answerChanges(id, messageId, offset),
      answer_change_patch: async ({ id, messageId, path, offset }) => s.changes.answerChangePatch(id, messageId, path, offset),
      commit_files: ({ id }) => saves.files(id),
      commit_github: ({ id }) => saves.github(id),
      commit_local: ({ id, paths, message }) => saves.save(id, paths, message),
      commit_waiting: ({ id }) => saves.waiting(id),
      commit_bring: ({ id, branch }) => saves.bring(id, branch),
      commit_message: ({ id, paths }) => saves.message(id, paths),
    },
  };
};
