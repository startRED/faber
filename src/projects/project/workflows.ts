// A saved plan and its checkpoints. Run records own a snapshot so edits never change work in flight.
import { DecodeError } from '../../shared/codec/codec.ts';
import { fromWire, toWire } from '../../shared/codec/json.ts';
import { workflowBook } from '../../shared/codec/projects.ts';
import { byteLength, isBlank } from '../../lib/text.ts';
import { field } from '../../lib/json.ts';
import { Fail } from '../../shared/failure.ts';
import type { Project } from '../../shared/model.ts';
import type { Workflow, WorkflowAttempt, WorkflowBook, WorkflowReceipt, WorkflowRun, WorkflowStep } from '../../shared/projects.ts';

export type { Workflow, WorkflowAttempt, WorkflowBook, WorkflowReceipt, WorkflowRun, WorkflowStep };

const KEY = 'workflows';
const VERSION = 1;
const MAX_STEPS = 24;
const MAX_WORKFLOWS = 24;
const MAX_RUNS = 60;

const said = (text: string, most: number): boolean => !isBlank(text) && byteLength(text) <= most;
function validStep(step: WorkflowStep): boolean {
  const detail = step.kind === 'agent' ? step.prompt : step.kind === 'check' ? step.confirmed : step.kind === 'approval' ? step.question : null;
  return said(step.title, 240) && (detail === null || said(detail, 32_000));
}
const validSteps = (steps: readonly WorkflowStep[]): boolean => steps.length > 0 && steps.length <= MAX_STEPS && steps.every(validStep);

// ----- One run -----

/** A run over a copy of the workflow, or null when it could not run. */
export const newRun = (id: string, workflow: Workflow): WorkflowRun | null =>
  id === '' || workflow.id === '' || isBlank(workflow.title) || !validSteps(workflow.steps)
    ? null
    : { id, workflow: structuredClone(workflow), status: 'ready', attempt: null, finished: [] };

export const currentStep = (run: WorkflowRun): WorkflowStep | undefined => run.workflow.steps[run.finished.length];

/** A caller persists this attempt before launching a conversation, a confirmed check or a question. */
export function claim(run: WorkflowRun, attempt: WorkflowAttempt): boolean {
  const step = currentStep(run);
  if (!step || run.status !== 'ready' || attempt.id === '' || run.finished.some((row) => row.attempt === attempt.id)) return false;
  run.status = step.kind === 'approval' ? 'waiting' : 'running';
  run.attempt = attempt;
  return true;
}

export function complete(run: WorkflowRun, receipt: WorkflowReceipt): boolean {
  if ((run.status !== 'running' && run.status !== 'waiting') || run.attempt?.id !== receipt.attempt || receipt.evidence.length > 32) return false;
  run.finished.push(receipt);
  run.attempt = null;
  run.status = currentStep(run) ? 'ready' : 'done';
  return true;
}

/** Recover by consulting the previously recorded attempt. The caller can find an agent by conversation id. A check that
 * stopped mid-step may already have written files or sent something outside Faber. */
export function recover(run: WorkflowRun): void {
  if (run.status === 'running') run.status = 'interrupted';
}

export function resume(run: WorkflowRun): boolean {
  if (run.status !== 'interrupted' && run.status !== 'failed') return false;
  run.attempt = null;
  run.status = 'ready';
  return true;
}

/** Stops the run; the attempt that was under way, when one was. */
export function stop(run: WorkflowRun): WorkflowAttempt | null {
  if (run.status === 'done' || run.status === 'stopped') return null;
  const { attempt } = run;
  run.status = 'stopped';
  run.attempt = null;
  return attempt;
}

// ----- The project's workflows and runs, kept on its record -----

export const newBook = (): WorkflowBook => ({ version: VERSION, workflows: [], runs: [] });

/** Throws `error.store.corrupt`: a book this version cannot read is never replaced by an empty one. */
export function readBook(project: Project): WorkflowBook {
  const saved = field(project, KEY);
  if (saved === undefined) return newBook();
  let book: WorkflowBook;
  try {
    book = fromWire(workflowBook, saved);
  } catch (e) {
    if (e instanceof DecodeError || e instanceof TypeError) throw new Fail('error.store.corrupt');
    throw e;
  }
  if (book.version !== VERSION || book.workflows.length > MAX_WORKFLOWS || book.runs.length > MAX_RUNS) throw new Fail('error.store.corrupt');
  return book;
}
export const withBook = (project: Project, book: WorkflowBook): Project => ({ ...project, [KEY]: toWire(workflowBook, book) }) as Project;

/** Adds the workflow, or puts it in the place of the one with its id under the next revision. */
export function saveWorkflow(book: WorkflowBook, workflow: Workflow): void {
  const { id, title, steps } = workflow;
  if (id === '' || byteLength(id) > 64 || !said(title, 240) || !validSteps(steps)) throw new Fail('error.workflow.invalid');
  const at = book.workflows.findIndex((old) => old.id === id);
  const old = book.workflows[at];
  if (old) {
    if (old.revision >= Number.MAX_SAFE_INTEGER) throw new Fail('error.workflow.invalid');
    book.workflows[at] = { ...workflow, revision: old.revision + 1 };
    return;
  }
  if (book.workflows.length >= MAX_WORKFLOWS) throw new Fail('error.workflow.full');
  book.workflows.push({ ...workflow, revision: 1 });
}

/** Adds a stable invocation key once; false when it was there. Active and interrupted records stay when retired history is
 * trimmed. */
export function startRun(book: WorkflowBook, id: string, workflow: string): boolean {
  if (book.runs.some((run) => run.id === id)) return false;
  const definition = book.workflows.find((row) => row.id === workflow);
  if (!definition) throw new Fail('error.workflow.unknown');
  const run = newRun(id, definition);
  if (!run) throw new Fail('error.workflow.invalid');
  if (book.runs.length === MAX_RUNS) {
    const retired = book.runs.findIndex((row) => row.status === 'done' || row.status === 'stopped');
    if (retired < 0) throw new Fail('error.workflow.full');
    book.runs.splice(retired, 1);
  }
  book.runs.push(run);
  return true;
}
