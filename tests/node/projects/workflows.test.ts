import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claim, complete, newBook, newRun, readBook, recover, resume, saveWorkflow, startRun, stop, withBook, type Workflow } from '../../../src/projects/project/workflows.ts';
import type { Project } from '../../../src/shared/model.ts';

const plan = (): Workflow => ({
  id: 'weekly', title: 'Weekly report', revision: 1,
  steps: [{ kind: 'check', title: 'Run checks', confirmed: 'check' }, { kind: 'approval', title: 'Send', question: 'Is it ready?' }],
});
const attempt = (id: string) => ({ id, conversation: null });
const receipt = (id: string) => ({ attempt: id, detail: 'Finished', evidence: ['proof'] });
const project = { id: 'p', name: 'P', path: '/p' } as Project;

test('reloading a checkpoint keeps finished steps and the original revision', () => {
  const spec = plan();
  const run = newRun('run', spec) ?? assert.fail('no run');
  assert.ok(claim(run, attempt('first')) && complete(run, receipt('first')) && claim(run, attempt('question')));
  spec.revision = 2;
  spec.steps.length = 0;
  const book = { ...newBook(), runs: [run] };
  const saved = readBook(JSON.parse(JSON.stringify(withBook(project, book)))).runs[0] ?? assert.fail('not saved');
  recover(saved);
  assert.deepEqual([saved.status, saved.workflow.revision], ['waiting', 1]);
  assert.equal(complete(saved, receipt('first')), false);
  assert.ok(complete(saved, receipt('question')));
  assert.equal(saved.status, 'done');
});

test('a check interrupted by a restart requires a new explicit attempt', () => {
  const run = newRun('run', plan()) ?? assert.fail('no run');
  assert.ok(claim(run, attempt('first')));
  recover(run);
  assert.equal(run.status, 'interrupted');
  assert.equal(claim(run, attempt('new')), false);
  assert.ok(resume(run) && claim(run, attempt('new')));
  assert.equal(complete(run, receipt('first')), false);
  assert.equal(stop(run)?.id, 'new');
  assert.equal(resume(run), false);
});

test('saving raises the revision, a run starts once, and a book that cannot be read is never replaced', () => {
  const book = newBook();
  saveWorkflow(book, { ...plan(), revision: 9 });
  assert.equal(book.workflows[0]?.revision, 1);
  saveWorkflow(book, plan());
  assert.equal(book.workflows[0]?.revision, 2);
  assert.throws(() => saveWorkflow(book, { ...plan(), steps: [] }), { message: 'error.workflow.invalid' });
  assert.ok(startRun(book, 'r', 'weekly'));
  assert.equal(startRun(book, 'r', 'weekly'), false);
  assert.throws(() => startRun(book, 's', 'other'), { message: 'error.workflow.unknown' });
  assert.throws(() => readBook({ ...project, workflows: { version: 2, workflows: [], runs: [] } } as Project), { message: 'error.store.corrupt' });
  assert.throws(() => readBook({ ...project, workflows: 'x' } as Project), { message: 'error.store.corrupt' });
});
