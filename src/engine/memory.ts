// What Faber remembers: the global preferences, the notes of a project and the rules learned from work that ended well.
import type { LeafFactory } from '../contract/ports.ts';
import { MEMORY_SEARCH_TOOL } from '../projects/toolbox.ts';
import { globalMemoryPart } from './global_memory.ts';
import { lessonsOf } from './lessons.ts';
import { editProjectMemory, projectMemory, refreshNotes } from './memory/notes.ts';
import { reasonOf } from './memory/trusted.ts';
import { memorySearch } from './memory_search.ts';

// contract-request: a port `memory` with `retried` for the lane turns. The Skills list takes its part from `lessonsOf`.
export const memory: LeafFactory<'memory'> = (s) => {
  const lessons = lessonsOf(s);
  const soft = (what: string, work: Promise<void>): Promise<void> => work.catch((e: unknown) => s.log(`${what}: ${reasonOf(e)}`));
  /** The notes being marked now: Faber closes after the one under way, and the next conclusion does the rest. */
  const notes = new Set<Promise<void>>();
  const closing = new AbortController();
  s.news.on('turnEnded', ({ conversation, end }) => {
    void soft('the lessons of a finished answer', lessons.afterWork(conversation, end));
    // A conclusion was given in this answer: the notes about files that are gone say so.
    if (!s.conversations.get(conversation)?.messages.at(-1)?.wrapUp) return;
    const work = soft('the notes after a conclusion', refreshNotes(s, conversation, closing.signal)).finally(() => notes.delete(work));
    notes.add(work);
  });
  s.news.on('gone', ({ conversation }) => lessons.forget(conversation));
  return {
    handlers: {
      ...globalMemoryPart(s).handlers,
      project_memory: ({ projectId }) => projectMemory(s, projectId),
      edit_project_memory: ({ projectId, edit }) => editProjectMemory(s, projectId, edit),
      project_lessons: ({ projectId }) => lessons.list(projectId),
      change_lesson: ({ projectId, id, change }) => lessons.change(projectId, id, change),
      answer_lesson: ({ id, lessonId, keep }) => lessons.answer(id, lessonId, keep),
      learn_from_answer: ({ id, messageId }) => lessons.learn(id, messageId),
    },
    tools: { [MEMORY_SEARCH_TOOL]: memorySearch(s) },
    stop: async () => {
      closing.abort();
      await lessons.stop();
      await Promise.all(notes);
    },
  };
};
