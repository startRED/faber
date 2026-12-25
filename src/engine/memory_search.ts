// `memory_search`, the tool of a project's agent: where the words are looked for. The conversation is read again at each
// call: Codex keeps the tool list of a thread, so being offered the tool proves nothing about where it works now.
import type { CallAnswerer, Services } from '../contract/ports.ts';
import { ASKED, type FoundNotes, NO_QUERY, answer, query } from '../projects/memory_search.ts';
import { projectOf, trusted } from './memory/trusted.ts';

const NOT_HERE = "Faber searches a memory only for a project's own agent.";
const FAILED = "Faber could not search the project's memory.";

async function notesOf(s: Services, project: string, asked: string): Promise<FoundNotes> {
  const store = trusted(s);
  return s.workers.run('searchNotes', projectOf(s, project).path, await store.decisions.read(project), await store.approvedLearning(project), asked);
}

export const memorySearch = (s: Services): CallAnswerer => (turn, call, done) => {
  const asked = query(call.input);
  if (asked === undefined) return done(false, NO_QUERY);
  const c = s.conversations.get(turn.conversation);
  const project = c?.area === 'project' ? c.projectId : undefined;
  if (project === undefined || !s.projects.get(project)) return done(false, NOT_HERE);
  const found = trusted(s).search.queryProject(asked, project, turn.conversation, ASKED);
  // A half that cannot be read says so in the answer.
  void Promise.allSettled([found, notesOf(s, project, asked)])
    .then(([hits, notes]) => answer(asked, hits.status === 'fulfilled' ? hits.value : undefined, notes.status === 'fulfilled' ? notes.value : undefined, s.clock.now()))
    .then((text) => done(true, text), () => done(false, FAILED));
};
