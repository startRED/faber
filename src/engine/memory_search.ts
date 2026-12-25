// `memory_search`, the tool of a project's agent: where the words are looked for. The conversation is read again at each
// call: Codex keeps the tool list of a thread, so being offered the tool proves nothing about where it works now.
import type { CallAnswerer, Services } from '../contract/ports.ts';
import { ASKED, NO_QUERY, answer, query } from '../projects/memory_search.ts';
import type { MemoryList } from '../shared/store.ts';
import { listFaber, markKept, markLearning } from '../store/project_memory.ts';
import { projectOf, trusted } from './memory/trusted.ts';

export const MEMORY_SEARCH_TOOL = 'memory_search';
const NOT_HERE = "Faber searches a memory only for a project's own agent.";
const FAILED = "Faber could not search the project's memory.";

async function notesOf(s: Services, project: string): Promise<MemoryList> {
  const store = trusted(s);
  const list = await listFaber(projectOf(s, project).path);
  markKept(list, await store.decisions.read(project));
  markLearning(list, await store.approvedLearning(project));
  return list;
}

export const memorySearch = (s: Services): CallAnswerer => (turn, call, done) => {
  const asked = query(call.input);
  if (asked === undefined) return done(false, NO_QUERY);
  const c = s.conversations.get(turn.conversation);
  const project = c?.area === 'project' ? c.projectId : undefined;
  if (project === undefined || !s.projects.get(project)) return done(false, NOT_HERE);
  const found = trusted(s).search.queryProject(asked, project, turn.conversation, ASKED);
  // A half that cannot be read says so in the answer.
  void Promise.allSettled([found, notesOf(s, project)])
    .then(([hits, notes]) => answer(asked, hits.status === 'fulfilled' ? hits.value : undefined, notes.status === 'fulfilled' ? notes.value : undefined, s.clock.now()))
    .then((text) => done(true, text), () => done(false, FAILED));
};
