// A batch the lead declared: what its pieces still lack, and which may start now.
import { stat } from 'node:fs/promises';
import { chooseExecutionMode, preflightBatch } from '../../core/batch.ts';
import { batchCheckPassed } from '../../core/proof.ts';
import type { Services } from '../../contract/ports.ts';
import type { BatchMode, BatchPreflight, Conversation, Plan } from '../../shared/model.ts';
import { unlessMissing } from '../not_ported.ts';

export interface Batch {
  readonly preflight: BatchPreflight;
  readonly mode: BatchMode;
}
/** What only the disk knows, read before the plan is weighed. */
export interface Ground {
  readonly folder: boolean;
}
// contract-request: `Tools.installed()`, the ids of the catalog's installed tools. Without it a piece that names a tool is
// blocked: it never starts on a guess.
type Installed = { installed?(): readonly string[] };

export const groundOf = async (s: Services, id: string): Promise<Ground> => {
  const project = s.conversations.get(id)?.projectId;
  const path = project === undefined ? undefined : s.projects.get(project)?.path;
  return { folder: path !== undefined && (await stat(path).then((found) => found.isDirectory(), () => false)) };
};

export const batchOf = (s: Services, id: string, plan: Plan, ground: Ground): Batch | null => {
  const batch = plan.contract?.batch;
  if (!batch) return null;
  const items = Object.entries(batch.items);
  const projectId = s.conversations.get(id)?.projectId;
  const project = projectId === undefined ? undefined : s.projects.get(projectId);
  const tools = items.some(([, item]) => item.requiredTools?.length) && project ? unlessMissing(() => (s.tools as Installed).installed?.() ?? [], []) : [];
  const done = new Set(plan.steps.filter((step) => step.state === 'done').map((step) => step.id));
  const preflight = preflightBatch(
    plan.steps.flatMap((step) => {
      const access = step.id !== undefined && Object.hasOwn(batch.items, step.id) ? batch.items[step.id] : undefined;
      if (!access || step.id === undefined) return [];
      const open = step.state !== 'done';
      return {
        id: step.id,
        title: step.text,
        requiredTools: open ? [...(access.requiredTools ?? [])] : [],
        requiredAccounts: open ? [...(access.requiredAccounts ?? [])] : [],
        dependsOn: (step.waits ?? []).filter((wait) => !done.has(wait)),
        repeatedPattern: access.repeatedPattern ?? false,
        failureCostHigh: access.failureCostHigh ?? false,
      };
    }),
    {
      folderPresent: ground.folder,
      availableTools: tools.filter((tool) => !project?.disabledMcpServers?.includes(tool)),
      availableAccounts: s.routing.vendors().filter((vendor) => s.routing.snap(vendor).billing === 'subscription'),
    },
  );
  return { preflight, mode: chooseExecutionMode(preflight.ready) };
};

/** Why this piece may not start now, in words the agent reads, or null. */
export const batchHolds = (s: Services, id: string, plan: Plan, step: string, { preflight, mode }: Batch): string | null => {
  const batch = plan.contract?.batch;
  const c = s.conversations.get(id);
  if (!batch || !c || !Object.hasOwn(batch.items, step)) return null;
  if (preflight.blocked.includes(step)) return 'that batch piece has missing prerequisites; the plan lists the shared blockers';
  if (mode === 'serial') {
    const other = plan.steps.some((one) => one.id !== undefined && Object.hasOwn(batch.items, one.id) && one.id !== step && one.state !== 'done' && (one.worker !== undefined || one.conversation !== undefined));
    return other ? 'this batch runs one piece at a time' : null;
  }
  if (mode === 'parallel' || mode.pilotFirst.pilotId === step) return null;
  const { pilotId } = mode.pilotFirst;
  const pilot = plan.steps.find((one) => one.id === pilotId);
  const root = s.sessions.live(id)?.folder ?? '';
  const passed = pilot?.state === 'done' && pilot.check !== undefined && batchCheckPassed(c as Conversation, pilot.check, root, batch.changedAfter[pilotId] ?? plan.at);
  return passed ? null : 'join the batch pilot, mark it done and run its check before starting the rest';
};
