// The batch a plan's contract may declare: pieces done apart, each with its own check, and one check for them together.
import { splitWhitespace, longer, trim } from '../text.ts';
import { at, isObject, lean, refuse } from './common.ts';
import { MAX_FILES, MAX_STEPS } from './schema.ts';
import type { BatchAccess, Plan, PlanBatch, PlanStep } from './types.ts';
import { valueText, has } from '../json.ts';

const ID_CHARS = 24;
const CHECK_CHARS = 200;
export const validId = (id: string): boolean => id !== '' && !longer(id, ID_CHARS) && !/\p{White_Space}/u.test(id);

const SHAPE = 'contract.batch needs an integratedCheck and an items object keyed by step id';
const names = (v: unknown): string[] => (Array.isArray(v) && v.every((x): x is string => typeof x === 'string') ? v : refuse(SHAPE));
const flag = (v: unknown): boolean => (typeof v === 'boolean' ? v : refuse(SHAPE));

const access = (v: unknown): BatchAccess => {
  if (!isObject(v)) return refuse(SHAPE);
  const out: BatchAccess = {};
  for (const [key, value] of Object.entries(v)) {
    if (key === 'requiredTools' || key === 'requiredAccounts') out[key] = names(value);
    else if (key === 'repeatedPattern' || key === 'failureCostHigh') out[key] = flag(value);
    else refuse(SHAPE);
  }
  return lean(out);
};
const readBatch = (v: unknown): PlanBatch => {
  const check = at(v, 'integratedCheck');
  const items = at(v, 'items');
  if (typeof check !== 'string' || !isObject(items)) return refuse(SHAPE);
  if (has(v, 'changedAfter') && !isObject(at(v, 'changedAfter'))) return refuse(SHAPE);
  return { integratedCheck: trim(check), items: Object.fromEntries(Object.entries(items).map(([id, a]) => [id, access(a)])), changedAfter: {} };
};

const same = (a: unknown, b: unknown): boolean => valueText(a) === valueText(b);

const checkPiece = (id: string, access: BatchAccess, steps: readonly PlanStep[], integrated: string): PlanStep => {
  const step = steps.find((s) => s.id === id && !s.read) ?? refuse(`Batch piece ${id} needs a writable plan step.`);
  const check = step.check ?? refuse(`Batch piece ${id} needs its own check.`);
  if (splitWhitespace(check).join(' ') === splitWhitespace(integrated).join(' ') || ['check', 'checks', 'verify'].includes(check.toLowerCase())) {
    refuse(`Batch piece ${id} must have a check distinct from the integrated check.`);
  }
  const { requiredTools = [], requiredAccounts = [] } = access;
  if (requiredTools.length > MAX_FILES || requiredAccounts.length > MAX_FILES || ![...requiredTools, ...requiredAccounts].every(validId)) {
    refuse(`Batch piece ${id} has invalid prerequisites.`);
  }
  return step;
};

/** The batch after this call: the one declared before is kept as it was for the whole request. */
export const planBatch = (before: Plan | undefined, steps: readonly PlanStep[], input: unknown, now: number): PlanBatch | undefined => {
  const old = before?.contract?.batch;
  const contract = at(input, 'contract');
  let batch = old;
  if (has(contract, 'batch')) {
    batch = readBatch(at(contract, 'batch'));
    if (old && (old.integratedCheck !== batch.integratedCheck || !same(old.items, batch.items))) {
      return refuse('Keep the declared batch and its integrated check for this request.');
    }
  }
  if (!batch) return undefined;
  const ids = Object.keys(batch.items).sort();
  const check = batch.integratedCheck;
  if (check === '' || check.includes('&&') || longer(check, CHECK_CHARS - 1) || ids.length === 0 || ids.length > MAX_STEPS) {
    return refuse('A batch needs one integrated check (not a chain of checks) and at least one planned piece.');
  }
  const changedAfter: Record<string, number> = {};
  for (const id of ids) {
    const step = checkPiece(id, batch.items[id] as BatchAccess, steps, check);
    const prior = before?.steps.find((s) => s.id === id);
    const changed =
      !prior ||
      prior.text !== step.text ||
      prior.check !== step.check ||
      prior.state !== step.state ||
      !same(prior.files ?? [], step.files ?? []) ||
      !same(prior.waits ?? [], step.waits ?? []);
    changedAfter[id] = (changed ? undefined : old?.changedAfter[id]) ?? now;
  }
  return { integratedCheck: check, items: batch.items, changedAfter };
};
