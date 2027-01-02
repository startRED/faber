// How far an action reaches, read from its request and from the links on its way: what the plan of a project must cover, and
// what "Always allow" never answers for a model on this PC.
import { field } from '../../lib/json.ts';
import type { Services } from '../../contract/ports.ts';
import type { PlanSize } from '../../shared/model.ts';
import { linkTarget } from '../../store/permissions/disk.ts';
import { storeRoots } from '../../store/permissions/ports.ts';
import { type Demand, leavesFolder, planBoundary, planProbe, relocatedCredentials, type Var } from '../../store/permissions.ts';
import { isCommand, reach } from '../parked/reading.ts';
import { homeOf } from '../side.ts';

export const environment: Var = (name) => process.env[name] ?? null;
/** The folder the conversation works in, checked now; null when it is gone or leads elsewhere. */
export const folderOf = (s: Services, id: string): Promise<string | null> => s.conversations.folder(id).catch(() => null);

const SIZES: readonly PlanSize[] = ['small', 'normal', 'risky'];
export const sizeRank = (size: PlanSize): number => SIZES.indexOf(size);
const FILE_WRITES = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const FAR = new Set(['credentials', 'data', 'outside', 'publish', 'delete']);

/** A place that is a link weighs as much as a place outside: nobody read where it leads. */
const linked = (path: string): PlanSize | 'missing' | 'failed' => {
  const found = linkTarget(path);
  if (!found.ok) return found.why;
  return found.value === null ? 'small' : 'risky';
};
const boundary = (s: Services, id: string, tool: string, input: unknown, folder: string | null): Demand => {
  const c = s.conversations.get(id);
  if (!c) return ['risky', 'unknown'];
  if (folder === null) return ['risky', 'unknown'];
  const demand = planBoundary({
    root: folder,
    cwd: folder,
    data: storeRoots().dataRoots(),
    credentials: relocatedCredentials(environment).map(([path]) => path),
    // A chat's own folder may lie in Faber's data, as a copy does.
    inCopy: homeOf(s, c).copy !== undefined || c.area === 'chat',
    tool,
    input,
    throughLink: false,
  });
  if (demand[0] === 'risky' && ['credentials', 'data', 'unknown'].includes(demand[1] ?? '')) return demand;
  const probed = planProbe(folder, tool, input, linked);
  return sizeRank(probed[0]) >= sizeRank(demand[0]) ? probed : demand;
};

const onThisPc = (s: Services, id: string): boolean => s.sessions.live(id)?.vendor === 'local';
const READS = new Set(['Read', 'Grep', 'Glob', 'LS']);
/**
 * What an action asks of the plan, which only a project has. A model on this PC has no tool to state one with, so nothing
 * waits for it: what it asks goes to the person's card. A plan says what will change, so opening a file outside the folder
 * asks for none: a reviewer sent to look at pictures there was held at the first one. Sign-ins and Faber's data still do.
 * Full access asks for none either: it runs without asking, and Antigravity, alone in asking there, took the pause for a no.
 */
export const planDemand = (s: Services, id: string, tool: string, input: unknown, folder: string | null): Demand => {
  if (onThisPc(s, id) || s.sessions.live(id)?.permissions === 'dontAsk' || s.conversations.get(id)?.area !== 'project') return ['small', null];
  const demand = boundary(s, id, tool, input, folder);
  return READS.has(tool) && demand[0] === 'normal' && demand[1] === 'outside' ? ['small', null] : demand;
};

/** Whether the plan the agent stated covers an action of this size. */
export const planCovers = (s: Services, id: string, size: PlanSize): boolean => {
  if (size === 'small') return true;
  const contract = s.conversations.get(id)?.plan?.contract;
  return contract !== undefined && sizeRank(contract.size ?? 'small') >= sizeRank(size) && (contract.extends !== undefined || contract.newBecause !== undefined) && contract.proof !== undefined;
};
export const planAllows = (s: Services, id: string, tool: string, input: unknown, folder: string | null): boolean => planCovers(s, id, planDemand(s, id, tool, input, folder)[0]);

/**
 * An action of a model on this PC that "Always allow" does not answer, because no plan came before it: a command that deletes,
 * rewrites history, publishes or goes online, a file outside the folder, a change to `.git`, sign-ins or Faber's own data.
 * Read from the command's words like the card's: what a script it runs does is not looked into.
 */
export const riskyOnThisPc = (s: Services, id: string, tool: string, input: unknown, folder: string | null): boolean => {
  if (!onThisPc(s, id)) return false;
  const [, why] = boundary(s, id, tool, input, folder);
  const { reaches, places } = isCommand(tool) ? reach(tool, input) : { reaches: false, places: [] };
  const files = ['file_path', 'path', 'notebook_path'].map((key) => field(input, key)).filter((path) => typeof path === 'string');
  return reaches || [...places, ...files].some((place) => leavesFolder(folder ?? '', place)) || (why !== null && (FAR.has(why) || FILE_WRITES.has(tool)));
};
