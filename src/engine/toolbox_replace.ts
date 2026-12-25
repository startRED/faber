// Updates and repairs an agent asks for: the person's own word each time, for exactly the copy that was there when they gave
// it, and to the pin Faber ships, never a newer one. The old files are kept.
import type { Services } from '../contract/ports.ts';
import type { TurnRef } from '../contract/state.ts';
import * as box from '../projects/toolbox.ts';
import { isComputer, serves } from '../projects/tools/kits.ts';
import type { ReplacementPlan } from '../shared/projects.ts';
import { serverReplaced } from './kits.ts';
import type { Answer, Desk, How } from './toolbox.ts';

type Kind = 'update' | 'repair';
const MOVED = 'The turn or its permission changed.';

export function replacement(s: Services, desk: Desk): (turn: TurnRef, call: string, kind: Kind, id: unknown, answer: Answer) => Promise<void> {
  const { installer } = desk;
  /** The conversations with one under way. */
  const running = new Set<string>();

  /** Undefined when it is done, else what the agent hears. */
  const publish = async (turn: TurnRef, plan: ReplacementPlan): Promise<string | undefined> => {
    let downloaded;
    try {
      downloaded = await installer.download(plan);
    } catch {
      s.log(`the replacement of ${plan.item.id} could not be downloaded`);
      return 'Could not download the pinned replacement. The current copy was kept.';
    }
    const allowed = (): boolean => typeof desk.target(turn, plan.item.id) !== 'string';
    try {
      if (!allowed()) return `${MOVED} Nothing was replaced.`;
      await downloaded.replace(allowed);
      return undefined;
    } catch {
      return 'Could not finish replacement. Check the tool in Catalog.';
    } finally {
      await downloaded.discard();
    }
  };
  const run = async (turn: TurnRef, kind: Kind, plan: ReplacementPlan, how: How, answer: Answer): Promise<void> => {
    const { conversation } = turn;
    if (desk.held()) return answer(false, box.UPDATING);
    if (running.has(conversation)) return answer(false, box.BUSY);
    const change = { kind, item: plan.item, from: plan.old_commit, how, conversation };
    running.add(conversation);
    try {
      const failed = await desk.working(async () => {
        const same = await installer.check(plan).then(() => true, () => false);
        if (!same) return 'The stored copy changed. Request confirmation again; nothing was replaced.';
        if (!(await desk.record({ ...change, result: 'allowed' }))) return box.NO_RECORD;
        return publish(turn, plan);
      });
      await desk.record({ ...change, result: failed === undefined ? 'replaced' : 'failed' });
      if (failed !== undefined) return answer(false, failed);
      serverReplaced(s, plan.item);
      answer(true, `${kind === 'repair' ? 'Repaired' : 'Updated'} ${plan.item.id} to the catalog pin. The prior files were retained. ${serves(plan.item) ? 'Every conversation receives the change with its next turn.' : 'New conversations receive the change; this conversation keeps its tools.'}`);
    } finally {
      running.delete(conversation);
    }
  };

  return async (turn, call, kind, id, answer) => {
    const item = desk.target(turn, id);
    if (typeof item === 'string') return answer(false, item);
    // It puts the program in place again: the person's alone, like installing it.
    if (isComputer(item)) return answer(false, box.PERSON_ONLY);
    if (await installer.lacksNode(item)) return answer(false, box.NO_NODE);
    let plan: ReplacementPlan;
    try {
      plan = await installer.capture(item.id);
    } catch {
      return answer(false, 'Its stored copy could not be read. The person can check it in Catalog.');
    }
    if (kind === 'update' && plan.old_commit === plan.item.commit) return answer(false, 'This tool already has the current catalog pin. Use repair only if the person requested a repair.');
    if (typeof desk.target(turn, id) === 'string') return answer(false, MOVED);
    const tool = box.changeTool(kind);
    const how = desk.standing(turn.conversation, tool);
    if (how) return run(turn, kind, plan, how, answer);
    const input = { ...box.installCard(item, desk.pluginOf(item)), from: plan.old_commit, repair: kind === 'repair' };
    desk.ask(turn, { call, tool, item, input }, answer, async (allow, by) => {
      if (allow) return run(turn, kind, plan, by, answer);
      await desk.record({ kind, item: plan.item, from: plan.old_commit, how: 'once', result: 'declined', conversation: turn.conversation });
      answer(false, 'The person said no. Do not retry; they can manage the tool in Catalog.');
    });
  };
}
