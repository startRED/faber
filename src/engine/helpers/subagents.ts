// The CLI's own subagents (Claude Code's Agent tool, Codex's spawned agents) of a project's agent. They run on its CLI, so
// they mix models and never makers. Without a model of their own, each one would run on the lead's.
import type { EngineEvent, Subagents } from '../../contract/driver.ts';
import type { LiveSession, Services } from '../../contract/ports.ts';
import { candidates, type FactorOf, type Profile, PROFILES } from '../../core/route.ts';
import { select } from '../../drivers/helper.ts';
import { asText, field } from '../../lib/json.ts';
import type { Area, RunsOn, Vendor } from '../../shared/model.ts';
import { codexIds, factorOf, strongestOf, subscribed } from './choice.ts';

/** contract-request: `LiveSession.subagents`, as its session was started with. */
export interface WithSubagents {
  readonly subagents?: Subagents;
}

/** Whether an agent has the helper tool: a model on this PC hands work to a subscription, so without one there is nobody. */
export const offersHelper = (s: Services, area: Area, vendor: Vendor): 'offers' | 'off' =>
  area === 'project' && (vendor !== 'local' || s.routing.vendors().some((v) => subscribed(s, v))) ? 'offers' : 'off';

/** The reading subagent and every other, chosen as helpers are, from the models of one AI only. */
export const subagentsOf = (lead: Profile | null, vendor: Vendor, from: readonly Profile[], factor: FactorOf, economy: boolean): Subagents | undefined => {
  const own = from.filter((p) => p.vendor === vendor);
  const pick = (job: 'build' | 'read', difficulty: 'medium' | 'easy'): RunsOn | undefined => {
    const found = select({ job, kind: 'code', difficulty, scope: 'tight' }, { lead, leadVendor: vendor, candidates: own, makers: [vendor], factor, economy });
    return found ? { model: found.model, effort: found.effort } : undefined;
  };
  const build = pick('build', 'medium');
  // Codex takes one model for every agent it spawns.
  const read = vendor === 'codex' ? build : pick('read', 'easy');
  if (!build || !read) return undefined;
  // Claude Code's default for subagents names no effort, so none is claimed.
  return { read, build: vendor === 'claude' ? { model: build.model } : build };
};
export const subagentModels = (s: Services, conversation: string, vendor: Vendor, model: string | null): Subagents | undefined => {
  const lead = strongestOf(PROFILES.filter((p) => p.vendor === vendor && p.model === model));
  const able = candidates([vendor], codexIds(s)).filter((p) => s.routing.whyNot(p.vendor, p.model, false, 'turn') === null);
  return subagentsOf(lead, vendor, able, factorOf(s), s.plans.economy(conversation));
};

/** What a call of a subagent starts on. One of the person's own may name a model Faber does not read, so nothing is claimed. */
export const startsOn = ({ read, build }: Subagents, input: unknown): RunsOn | undefined => {
  const model = asText(field(input, 'model'));
  if (model && model !== 'inherit') return { model };
  switch ((asText(field(input, 'subagent_type')) ?? asText(field(input, 'agent_type')) ?? '').toLowerCase()) {
    case 'explore':
    case 'explorer':
      return read;
    case '':
    case 'general-purpose':
    case 'default':
    case 'worker':
      return build;
    default:
      return undefined;
  }
};
/** The same for a step of the agent itself, on the session that runs it. */
export const stepRunsOn = (live: LiveSession | undefined, { name, input, parent }: Extract<EngineEvent, { type: 'tool' }>): RunsOn | undefined => {
  const { subagents } = (live ?? {}) as WithSubagents;
  return subagents && parent === undefined && (name === 'Agent' || name === 'Task') ? startsOn(subagents, input) : undefined;
};
