// contract-request: these are engine-core/src/model.rs and batch.rs, as their JSON. Import them from src/shared once the
// contract lane commits it, and delete this file. A field the file leaves out is an absent property here.

export type PlanSize = 'small' | 'normal' | 'risky';
export type StepState = 'pending' | 'active' | 'done';
export type PartState = 'missing' | 'now' | 'done' | 'redo';
export type Outcome = 'done' | 'blocked' | 'needsYou';
export type Present = 'comparison' | 'media' | 'sites' | 'summary';

export interface Estimate {
  cents: number;
  base: number;
  economy: boolean;
}
export interface StepWorker {
  conversation: string;
  branch?: string;
  base?: string;
  joining?: boolean;
}
export interface PlanStep {
  id?: string;
  text: string;
  state: StepState;
  conversation?: string;
  member?: 'running' | 'waiting' | 'done' | 'failed' | 'stopped';
  evidence?: string;
  check?: string;
  files?: string[];
  waits?: string[];
  read?: boolean;
  worker?: StepWorker;
}
export interface PlanPart {
  id: string;
  area: string;
  name: string;
  state: PartState;
  example?: string;
  why?: string;
  evidence?: string;
  since: number;
  removed: boolean;
  pictures: string[];
  before?: string;
  tries?: number;
  tries_passed?: boolean;
  /** Never saved: the store leaves it out. */
  tries_epoch?: number;
}
export interface BatchAccess {
  requiredTools?: string[];
  requiredAccounts?: string[];
  repeatedPattern?: boolean;
  failureCostHigh?: boolean;
}
export interface PlanBatch {
  integratedCheck: string;
  items: Record<string, BatchAccess>;
  changedAfter: Record<string, number>;
}
export interface PlanContract {
  size?: PlanSize;
  extends?: string;
  newBecause?: string;
  proof?: string;
  target?: string;
  batch?: PlanBatch;
}
export interface Plan {
  steps: PlanStep[];
  parts?: PlanPart[];
  size?: PlanSize;
  raisedBecause?: string;
  contract?: PlanContract;
  at: number;
  partsAt?: number;
  earlier?: number;
  estimate?: Estimate;
}
export interface Requirement {
  asked: string;
  proof?: string;
  confirmed?: boolean;
}
export interface ConclusionSummary {
  did: string;
  result: string;
  notDone?: string;
  verified?: string;
  requirements?: Requirement[];
  assumed?: string;
  couldNotReach?: string;
  leftOut?: string;
}
export interface WrapUp {
  recap: string;
  ask?: string;
  actions?: string[];
  done?: boolean;
  answered?: string;
  outcome?: Outcome;
  summary?: ConclusionSummary;
  proof?: unknown;
  present?: Present;
}
