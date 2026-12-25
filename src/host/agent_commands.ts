// The command table as a conversation's agent reaches it through the `faber` tool (R585). `find` and `run` share one rule,
// `refusedIn`: what an agent may never send, what a conversation that changes nothing may not, and what a Chat may not is
// neither listed nor run. The rest goes through the dispatcher as that conversation's agent, so every command keeps its
// reach (R499), its family rule and the person's yes, exactly as from the command line.
import { type Commands, MAX_FOUND, type Scope } from '../core/commands.ts';
import { type CommandInfo, commandList } from '../contract/info.ts';
import { Fail } from '../shared/failure.ts';
import type { Dispatch } from './dispatch.ts';
import { PERSON_ONLY, READ_ONLY, SCREEN_ONLY } from './reach.ts';

/** Their kind is `read`, but they run a program, prepare files or open something on the person's screen. */
export const READS_IN_NAME_ONLY: readonly string[] = ['setup_check', 'tools_list', 'tools_prepare_replacement', 'project_memory', 'show_file', 'show_project', 'cli_sessions'];
/** A project's own commands beyond the `project_` ones. */
export const PROJECT_ONLY: readonly string[] = [
  'cli_sessions',
  'pick_up',
  'start_conversation',
  'message_conversation',
  'resume_conversation',
  'mark_waiting',
  'wake_wait',
  'mcp_servers',
  'remove_project',
  'unfollow_pr',
  'save_environment',
  'forget_environment',
  'start_environment',
];

/** Why an agent in this scope may not send the command, before the host's own rule; undefined when it may. */
export const refusedIn = ({ name, reach, kind }: Pick<CommandInfo, 'name' | 'reach' | 'kind'>, { readOnly, project }: Scope): string | undefined => {
  if (reach === 'person') return PERSON_ONLY;
  if (reach === 'screen') return SCREEN_ONLY;
  // It speaks in its own conversation by answering, and to another through `message_conversation`.
  if (name === 'send') return 'error.session.useSession';
  if (readOnly && (kind !== 'read' || READS_IN_NAME_ONLY.includes(name))) return READ_ONLY;
  if (!project && (name.startsWith('project_') || PROJECT_ONLY.includes(name))) return 'error.reach.projectOnly';
  return undefined;
};

const wordsOf = (text: string): string[] =>
  text
    .split(/[^\p{Alphabetic}\p{N}]+/u)
    .filter((word) => [...word].length >= 2)
    .map((word) => word.toLowerCase());

/** A whole word of its name counts most, the start of one next, its description least. */
const matches = (name: readonly string[], about: readonly string[], word: string): number => {
  if (name.includes(word)) return 4;
  if (name.some((part) => (word.length >= 3 && part.startsWith(word)) || (part.length >= 4 && word.startsWith(part)))) return 2;
  return word.length >= 3 && about.some((part) => part.startsWith(word)) ? 1 : 0;
};

/** As the agent reads it. `by` is left out: the host sets it to the agent's own conversation whatever is sent. */
const shown = ({ name, about = '', kind, reach, inputSchema }: CommandInfo): unknown => {
  const { by: _, ...properties } = inputSchema.properties as Record<string, unknown>;
  const required = (inputSchema.required as string[]).filter((arg) => arg !== 'by');
  return { about, inputSchema: { ...inputSchema, properties, required }, kind, name, reach };
};

export const agentCommands = (dispatch: Dispatch, testHooks = false): Commands => {
  let table: { readonly info: CommandInfo; readonly name: string[]; readonly about: string[] }[] | undefined;
  const commands = () => (table ??= commandList(testHooks).map((info) => ({ info, name: info.name.split('_'), about: wordsOf(info.about ?? '') })));
  return {
    // A word few commands match weighs more than one many match, so "rename a conversation" finds `rename` first.
    find(words, scope) {
      const offered = commands().filter(({ info }) => refusedIn(info, scope) === undefined);
      const scores = offered.map(() => 0);
      for (const word of wordsOf(words)) {
        const hits = offered.map(({ name, about }) => matches(name, about, word));
        const matching = Math.max(1, hits.filter((hit) => hit > 0).length);
        hits.forEach((hit, at) => (scores[at]! += Math.floor((hit * 256) / matching)));
      }
      return offered
        .map(({ info }, at) => ({ info, score: scores[at]! }))
        .filter(({ score }) => score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, MAX_FOUND)
        .map(({ info }) => shown(info));
    },
    async run(conversation, command, args, scope) {
      const known = commands().find(({ info }) => info.name === command);
      const refused = known && refusedIn(known.info, scope);
      if (refused !== undefined) throw new Fail(refused);
      return dispatch({ kind: 'agent', conversation }, command, args);
    },
  };
};
