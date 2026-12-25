// What Faber remembers: the global preferences, the notes of a project and the rules learned from work that ended well.
import type { Built, LeafFactory, Services } from '../contract/ports.ts';
import { globalMemoryPart } from './global_memory.ts';
import { type Lessons, createLessons } from './lessons.ts';
import { editProjectMemory, projectMemory, refreshNotes } from './memory/notes.ts';
import { type ProjectSkillFiles, reasonOf } from './memory/trusted.ts';
import { MEMORY_SEARCH_TOOL, memorySearch } from './memory_search.ts';

/**
 * The module with its lessons, which the retry of a request and the Skills list have to call. Without `files` the lessons
 * are kept and listed, and each says that it reaches no AI yet.
 */
// contract-request: a port `memory` with `retried`, `skillTurn`, `offWithSkill` and `skillStaysOff` for the lanes turns and tools.
export function buildMemory(s: Services, files?: ProjectSkillFiles): { readonly lessons: Lessons; readonly module: Omit<Built<'memory'>, 'port'> } {
  const lessons = createLessons(s, files);
  const soft = (what: string, work: Promise<void>): void => void work.catch((e: unknown) => s.log(`${what}: ${reasonOf(e)}`));
  s.news.on('turnEnded', ({ conversation, end }) => {
    soft('the lessons of a finished answer', lessons.afterWork(conversation, end));
    // A conclusion was given in this answer: the notes about files that are gone say so.
    if (s.conversations.get(conversation)?.messages.at(-1)?.wrapUp) soft('the notes after a conclusion', refreshNotes(s, conversation));
  });
  s.news.on('gone', ({ conversation }) => lessons.forget(conversation));
  return {
    lessons,
    module: {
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
      stop: lessons.stop,
    },
  };
}

export const memory: LeafFactory<'memory'> = (services) => buildMemory(services).module;
