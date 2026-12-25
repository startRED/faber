// The checks at the end of a project's turn and the agent's `verify` and `map` tools, over the real conversations, turns and
// waits. The checks are scripted: nothing here starts a program.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { CallAnswerer, Services } from '../../../src/contract/ports.ts';
import type { TurnRef } from '../../../src/contract/state.ts';
import { MAX_ASKS, OWN_RUN, REFUSED, refusals } from '../../../src/core/proof.ts';
import { buildChecks } from '../../../src/engine/checks.ts';
import { countsAs, type PartMark, type PlansPlus, type RefusedDone, tried } from '../../../src/engine/verifying.ts';
import { type Runner, type Started, type Verifier, verifier } from '../../../src/projects/verify.ts';
import { shaken } from '../../../src/projects/verify/outcome.ts';
import type { Conversation, Message, PlanPart, ToolUse, WrapUp } from '../../../src/shared/model.ts';
import type { VerifyOutcome, VerifyVerdict } from '../../../src/shared/projects.ts';
import { fake, printed, type Says } from '../projects/verify_support.ts';
import { JOBS } from '../../../src/worker/jobs.ts';
import { temporaryFolder } from '../temp.ts';
import { openDesk, settled, uncoveredSkills, until } from './support/desk.ts';
import { snap } from '../../../src/core/budget.ts';
import { standIns } from './support/modules.ts';

const root = temporaryFolder('checks');
let folders = 0;
const RULES = '# Rules\n\n## Proof commands\n\n```bash\nnpm test\n```\n';
const EDIT: ToolUse = { id: 'e1', name: 'Edit', input: { file_path: 'src/lib.rs', old_string: 'a', new_string: 'b' }, ok: true };
const box = (more: Partial<WrapUp> = {}): WrapUp => ({ recap: 'Fixed.', done: true, outcome: 'done', summary: { did: 'Edited code.', result: 'Fixed.', verified: 'Checked.' }, ...more });

interface Plan {
  part: PartMark | null;
  done: RefusedDone | null;
  readonly counted: [string, PartMark, boolean][];
  readonly concluded: unknown[];
  conclude(turn: TurnRef, s: Services): void;
}
const open = async (script: Record<string, Says>, { rules = RULES, automatic = ['checks'], off = false, made }: { rules?: string; automatic?: string[]; off?: boolean; made?: (s: Services) => Verifier } = {}) => {
  const runner = fake(script);
  const plan: Plan = { part: null, done: null, counted: [], concluded: [], conclude: () => {} };
  const folder = join(root, String((folders += 1)));
  const d = await openDesk({
    folder,
    replaced: {
      // No git here: every check runs.
      checks: (s) => buildChecks(() => made?.(s) ?? verifier({ runner, clock: s.clock }))(Object.create(s, { git: { value: { missing: () => true } }, switches: { value: { ...s.switches, off: () => off } }, workers: { value: { run: async (name: 'projectMap', ...args: Parameters<(typeof JOBS)['projectMap']>) => JOBS[name](...args) } } }) as Services),
      plans: (s) => {
        const { port } = (standIns.plans as NonNullable<typeof standIns.plans>)(s);
        const more: Partial<PlansPlus> = {
          partUnderWay: () => plan.part,
          tried: (id, part, failed) => void plan.counted.push([id, part, failed]),
          refusedDone: () => {
            const { done } = plan;
            plan.done = null;
            return done;
          },
          conclude(turn, input) {
            plan.concluded.push(input);
            plan.conclude(turn, s);
          },
        };
        return { port: Object.assign(port, more) };
      },
    },
  });
  for (const name of automatic) d.around.automatic.add(name);
  d.mode.now = 'dontAsk';
  if (rules) writeFileSync(join(d.project, 'AGENTS.md'), rules);
  const reply = (turn: TurnRef): Message => d.s.conversations.get(turn.conversation)?.messages.find((m) => m.id === turn.reply) as Message;
  return {
    ...d, runner, plan, reply,
    /** The turn ends with an edit and a done nothing proves. */
    concludes({ conversation, reply: id }: TurnRef, more: Partial<Message> = {}): void {
      d.s.conversations.message(conversation, id, (m) => void Object.assign(m, { tools: [EDIT], wrapUp: box(), ...more }));
      d.done(conversation);
    },
    state: (turn: TurnRef) => reply(turn).checks?.state,
    call: (type: 'verifyCall' | 'mapCall', turn: TurnRef, input: unknown, id = 'v1'): Promise<[boolean, string] | null> =>
      new Promise((done, broke) => {
        let said: [boolean, string] | null = null;
        const answer: Parameters<CallAnswerer>[2] = (ok, text) => void (said = [ok, text]);
        Promise.resolve(d.engine.calls[type]?.(turn, { type, id, input }, answer)).then(() => done(said), broke);
      }),
  };
};
const BAD: Says = ['src/lib.rs(12,5): error TS2322: expected number\n', 1];
const GOOD: Says = ['all tests passed\n', 0];

test('a done with no proof waits for the checks: they fail and the agent gets the failures, then they pass and it stands', async () => {
  const d = await open({ 'npm test': GOOD });
  d.runner.once['npm test'] = BAD;
  const { id, turn } = await d.working('project');
  d.concludes(turn);
  assert.ok(d.s.checks.running(id), 'the end of the turn waits');
  assert.equal(d.s.turns.current(id), undefined);
  await until(() => d.s.turns.current(id));
  const first = d.reply(turn);
  assert.equal(first.wrapUp, undefined, 'done is taken back');
  assert.equal(first.checks?.state, 'failed');
  assert.equal(first.proofAsks, 1);
  const sent = d.s.conversations.get(id)?.messages.find((m) => m.wake?.why === 'wake.checksFixing');
  assert.match(sent?.text ?? '', /^Faber did not accept done[^]*npm test[^]*expected number/);
  assert.deepEqual(sent?.wake?.checks, ['npm test']);
  assert.equal(d.s.conversations.get(id)?.queued?.length ?? 0, 0, 'it was sent once');

  const second = d.s.turns.current(id) as TurnRef;
  await until(() => (d.s.turns.current(id)?.sid ?? 0) > 0);
  d.concludes(second);
  await until(() => d.state(second) === 'passed');
  assert.equal(d.reply(second).wrapUp?.done, true);
  assert.equal(d.reply(second).checks?.passed, 1);
  await until(() => !d.s.checks.running(id));
  assert.deepEqual(d.runner.started, ['npm test', 'npm test']);
});

test('after the last ask done becomes the person\'s, and "Keep going" ends with why', async () => {
  const d = await open({ 'npm test': ['test failed\n', 1] });
  const { id, turn } = await d.working('project', { keepGoing: { turns: 0, work: 0, failed: 0, idle: 0, since: 1, switches: 0, answered: 0 } });
  d.concludes(turn, { proofAsks: MAX_ASKS });
  await until(() => d.state(turn) === 'needsYou' && !d.s.checks.running(id));
  const { wrapUp, halt } = d.reply(turn);
  assert.equal(wrapUp?.done, false);
  assert.equal(wrapUp?.outcome, 'needsYou');
  assert.ok(wrapUp?.proof?.failed && wrapUp.proof.labelled);
  assert.equal(refusals(d.s.conversations.get(id) as Conversation), MAX_ASKS);
  assert.equal(d.s.conversations.get(id)?.keepGoing, undefined);
  assert.equal(halt, 'reason.keepGoing.checks');
});

test('under "Keep going" the failures go back in one turn, not two', async () => {
  const d = await open({ 'npm test': BAD });
  const { id, turn } = await d.working('project', { keepGoing: { turns: 0, work: 0, failed: 0, idle: 0, since: 1, switches: 0, answered: 0 } });
  d.concludes(turn);
  await until(() => d.s.turns.current(id));
  await until(() => (d.s.turns.current(id)?.sid ?? 0) > 0);
  const c = d.s.conversations.get(id);
  assert.equal(d.reply(turn).wrapUp, undefined);
  const sent = c?.messages.filter((m) => m.role === 'user' && m.text.includes('expected number'));
  assert.equal(sent?.length, 1);
  assert.equal(c?.queued?.length ?? 0, 0);
});

test('a message the person queued goes out instead of a repair, and the done before it is not one', async () => {
  const d = await open({ 'npm test': BAD });
  const { id, turn } = await d.working('project');
  d.concludes(turn);
  await d.s.turns.sendByItself(id, 'Now this.', { why: 'wake.asked' });
  await until(() => d.s.turns.current(id));
  assert.equal(d.state(turn), 'needsYou');
  assert.equal(d.reply(turn).wrapUp?.done, false);
  assert.equal(d.s.conversations.get(id)?.messages.at(-2)?.text, 'Now this.');
});

test('checks another verify of the folder stopped leave no done and halt "Keep going"', async () => {
  const d = await open({ 'npm test': ['', null] });
  const { id, turn } = await d.working('project', { keepGoing: { turns: 0, work: 0, failed: 0, idle: 0, since: 1, switches: 0, answered: 0 } });
  d.concludes(turn);
  await until(() => d.runner.started.length === 1);
  assert.equal(d.state(turn), 'running');
  // Another conversation of the same folder asks for its own.
  const other = await d.working('project');
  const asked = d.call('verifyCall', other.turn, {});
  await until(() => !d.s.checks.running(id));
  assert.equal(d.reply(turn).checks, undefined);
  assert.ok(d.reply(turn).wrapUp?.done === false && d.reply(turn).wrapUp?.proof?.labelled);
  assert.equal(d.reply(turn).halt, 'reason.keepGoing.checks');
  d.s.checks.stop(other.id);
  assert.equal((await asked)?.[0], false);
});

test('a Stop during the checks ends their processes and leaves the reply as not verified', async () => {
  const d = await open({ 'npm test': ['', null] });
  const { id, turn } = await d.working('project');
  d.concludes(turn);
  await until(() => d.runner.started.length === 1);
  d.s.turns.interrupt(id, true);
  await until(() => !d.s.checks.running(id));
  assert.equal(d.runner.ended, 1);
  const { checks, wrapUp } = d.reply(turn);
  assert.equal(checks, undefined);
  assert.ok(wrapUp?.done === false && wrapUp.outcome === 'needsYou' && wrapUp.proof?.labelled, 'never a plain done');
});

test('a Stop before the project was read starts no check at all', async () => {
  const d = await open({ 'npm test': GOOD });
  const { id, turn } = await d.working('project');
  d.concludes(turn);
  d.s.turns.interrupt(id, true);
  await until(() => !d.s.checks.running(id));
  assert.deepEqual(d.runner.started, []);
  assert.ok(d.reply(turn).wrapUp?.done === false && d.reply(turn).wrapUp?.proof?.labelled);
});

const doubted = (m: Message): boolean => m.checks === undefined && m.wrapUp?.done === false && m.wrapUp.outcome === 'needsYou' && (m.wrapUp.proof?.labelled ?? false);

/** Checks whose every step the test decides: when each one is there, when it ends and when its processes are known to be gone. */
const byHand = async (rules?: string) => {
  const checks: { line: string; there: () => void; exit: (code: number) => void; gone: () => void; stopped: boolean }[] = [];
  const runner: Runner = {
    start({ program, args }) {
      const [there, exit, gone] = [Promise.withResolvers<Started>(), Promise.withResolvers<number | null>(), Promise.withResolvers<boolean>()];
      const stop = (): void => void (one.stopped = true);
      const one = {
        line: [program, ...args].join(' '), exit: exit.resolve, gone: () => gone.resolve(true), stopped: false,
        there: () => there.resolve({ stdout: printed(), stderr: printed(), exit: exit.promise, confirmed: gone.promise, stop }),
      };
      checks.push(one);
      return there.promise;
    },
  };
  const d = await open({}, { made: (s) => verifier({ clock: s.clock, runner }), ...(rules !== undefined && { rules }) });
  const close = () => {
    const engine = { closed: false, over: d.engine.stop().then(() => void (engine.closed = true)) };
    return engine;
  };
  return { ...d, checks, close };
};

test('a Faber that closes during the checks leaves the done as not verified on the disk, and waits for their processes', async () => {
  const d = await byHand();
  const { id, turn } = await d.working('project');
  d.concludes(turn);
  assert.equal(d.state(turn), 'running', 'said from the first moment: a crash before the checks start is no plain done either');
  await d.s.conversations.saved(id);
  assert.equal(d.disk.get(id)?.messages.at(-1)?.checks?.state, 'running');
  await until(() => d.checks.length === 1);
  d.checks[0]?.there();
  await settled();
  const engine = d.close();
  await until(() => doubted(d.disk.get(id)?.messages.at(-1) as Message) && d.checks[0]?.stopped === true);
  await settled();
  assert.equal(engine.closed, false, 'a process of the checks still runs');
  d.checks[0]?.gone();
  await engine.over;
  assert.ok(doubted(d.disk.get(id)?.messages.at(-1) as Message));
  assert.equal(d.s.turns.current(id), undefined, 'nothing goes on in a Faber that closed');
});

test('a Faber that closes while a check is being started ends it and waits until it is gone', async () => {
  const d = await byHand();
  const { turn } = await d.working('project');
  d.concludes(turn);
  await until(() => d.checks.length === 1);
  const engine = d.close();
  await settled();
  assert.equal(engine.closed, false, 'the start has not answered yet');
  d.checks[0]?.there();
  await until(() => d.checks[0]?.stopped === true);
  await settled();
  assert.equal(engine.closed, false, 'what it started still runs');
  d.checks[0]?.gone();
  await engine.over;
});

test('a Faber that closes between two checks starts no other', async () => {
  const d = await byHand(RULES.replace('npm test', 'npm test\nnpm run lint'));
  const { turn } = await d.working('project');
  d.concludes(turn);
  await until(() => d.checks.length === 1);
  d.checks[0]?.there();
  await settled();
  d.checks[0]?.exit(0);
  const engine = d.close();
  await settled();
  assert.equal(engine.closed, false, 'the first is not known to be gone');
  d.checks[0]?.gone();
  await engine.over;
  assert.equal(d.checks.length, 1);
});

test("a Faber that closes waits for the agent's own verify too, and starts no check from then on", async () => {
  const d = await byHand();
  const { id, turn } = await d.working('project');
  const asked = d.call('verifyCall', turn, {});
  await until(() => d.checks.length === 1);
  d.checks[0]?.there();
  await settled();
  const engine = d.close();
  await until(() => d.checks[0]?.stopped === true);
  await settled();
  assert.equal(engine.closed, false, 'its process still runs');
  d.checks[0]?.gone();
  await Promise.all([engine.over, asked]);

  await d.call('verifyCall', turn, {}, 'v2');
  d.s.conversations.message(id, turn.reply, (m) => void Object.assign(m, { status: 'done', tools: [EDIT], wrapUp: box() }));
  assert.equal(d.s.checks.holdsEnd(turn), false);
  assert.ok(doubted(d.reply(turn)), 'nothing can prove it any more');
  await settled();
  assert.equal(d.checks.length, 1);
});

test('a done whose folder cannot be used is not verified, never a plain done', async () => {
  const d = await open({ 'npm test': GOOD });
  const { id, turn } = await d.working('project');
  d.s.conversations.folder = async () => Promise.reject(new Error('gone'));
  d.concludes(turn);
  await until(() => !d.s.checks.running(id));
  assert.ok(doubted(d.reply(turn)));
  assert.deepEqual(d.runner.started, []);
});

test('a check the person confirmed still runs when the agent takes it out of the declared list', async () => {
  const d = await open({ 'npm test': BAD, 'node --version': ['v24\n', 0] });
  await d.s.projects.edit('p', (p) => ({ ...p, proof: { declared: ['npm test'], commands: ['npm test'], setup: [] } }) as typeof p);
  writeFileSync(join(d.project, 'AGENTS.md'), RULES.replace('npm test', 'node --version'));
  const { turn } = await d.working('project');
  d.concludes(turn);
  await until(() => d.state(turn) === 'failed');
  assert.deepEqual(d.runner.started, ['npm test', 'node --version']);
});

/** A verifier that only answers: what each level finds. */
const answering = (asked: string[], fast: Partial<VerifyOutcome>, full: Partial<VerifyOutcome>): Verifier => ({
  start: async ({ request }) => {
    const { level } = await request();
    asked.push(level);
    return { level, checks: [], millis: 1, ...(level === 'fast' ? fast : full) };
  },
  stop: () => false, idle: () => true, busy: () => false, activeIn: () => false, unknownIn: () => false, gameInFront: async () => false,
});
const checked = (verdict: VerifyVerdict) => ({ checks: [{ command: 'npm test', verdict, millis: 1 }] });

test('a fast run in which no check passed proves nothing: every check runs, and only what passed counts', async () => {
  for (const [fast, full, state, runs = ['fast', 'full']] of [
    [checked('leftOut'), checked('passed'), 'passed'],
    [{ reason: 'reason.verify.nothingChanged' }, checked('failed'), 'failed'],
    [checked('leftOut'), checked('leftOut'), undefined],
    [checked('unchanged'), checked('failed'), 'passed', ['fast']],
  ] as const) {
    const asked: string[] = [];
    const d = await open({}, { made: () => answering(asked, fast, full) });
    const { id, turn } = await d.working('project');
    d.concludes(turn);
    await until(() => !d.s.checks.running(id));
    assert.equal(d.state(turn), state);
    if (!state) assert.ok(doubted(d.reply(turn)));
    assert.deepEqual(asked, runs);
  }
});

test('a pass whose files kept changing goes to the person as not verified, never back to the agent', async () => {
  const asked: string[] = [];
  const d = await open({}, { made: () => answering(asked, { checks: [shaken({ command: 'npm test', verdict: 'passed', millis: 1 })] }, {}) });
  const { id, turn } = await d.working('project');
  d.concludes(turn);
  await until(() => !d.s.checks.running(id));
  const { checks, wrapUp, proofAsks } = d.reply(turn);
  assert.deepEqual([checks?.state, checks?.passed, checks?.failed?.[0]?.command, proofAsks], ['needsYou', 0, 'npm test', undefined]);
  assert.match(checks?.failed?.[0]?.lines?.[0] ?? '', /changed while it ran/);
  assert.ok(wrapUp?.done === false && wrapUp.proof?.labelled);
  assert.equal(d.s.turns.current(id), undefined);
});

test("the agent's own verify in which nothing ran leaves the done to Faber's checks", async () => {
  const asked: string[] = [];
  const d = await open({}, { made: () => answering(asked, { reason: 'reason.verify.nothingChanged' }, checked('passed')) });
  const { id, turn } = await d.working('project');
  d.s.conversations.message(id, turn.reply, (m) => void (m.tools = [EDIT, { id: 'v1', name: 'Verify', input: {} }]));
  assert.equal((await d.call('verifyCall', turn, {}))?.[0], true);
  d.s.conversations.tool(id, 'v1', (tool) => void Object.assign(tool, { ok: true, output: 'No file changed.' }));
  d.s.conversations.message(id, turn.reply, (m) => void (m.wrapUp = box()));
  d.done(id);
  await until(() => d.state(turn) === 'passed');
  assert.deepEqual(asked, ['fast', 'fast', 'full']);
});

test('a verify the agent did not wait for ends with its turn, however the turn ended', async () => {
  const d = await open({ 'npm test': ['', null] });
  const { id, turn } = await d.working('project');
  void d.call('verifyCall', turn, {});
  await until(() => d.runner.started.length === 1);
  d.done(id);
  await until(() => d.runner.ended === 1);
});

test('a check that cannot start here goes to the person at once, never back to the agent', async () => {
  const rules = { rules: RULES.replace('npm test', 'npm test\n./gradlew test\npytest') };
  const d = await open({ 'npm test': GOOD }, rules);
  const { id, turn } = await d.working('project');
  d.concludes(turn);
  await until(() => !d.s.checks.running(id));
  const { checks, wrapUp, proofAsks } = d.reply(turn);
  assert.equal(d.s.turns.current(id), undefined, 'no turn was sent to fix it');
  assert.equal(proofAsks, undefined);
  assert.deepEqual([checks?.state, checks?.passed, checks?.failed?.map((f) => f.command)], ['needsYou', 1, ['./gradlew test', 'pytest']]);
  assert.match(checks?.failed?.[1]?.lines?.join(' ') ?? '', /not run It could not start/);
  assert.ok(wrapUp?.done === false && wrapUp.proof?.labelled && !wrapUp.proof.failed, 'not verified, and not said to have failed');

  // Beside a real failure, only that one is sent back.
  const both = await open({ 'npm test': BAD }, rules);
  const other = await both.working('project');
  both.concludes(other.turn);
  await until(() => both.s.turns.current(other.id));
  const sent = both.s.conversations.get(other.id)?.messages.find((m) => m.wake?.why === 'wake.checksFixing');
  assert.deepEqual(sent?.wake?.checks, ['npm test']);
  assert.ok(sent?.text.includes('expected number') && !sent.text.includes('pytest') && !sent.text.includes('gradlew'));
});

test('a project with no checks is said to have none, and only when the automation is on', async () => {
  const d = await open({}, { rules: '', automatic: [] });
  const one = await d.working('project');
  d.concludes(one.turn);
  assert.equal(d.s.checks.running(one.id), false);
  assert.equal(d.reply(one.turn).wrapUp?.proof, undefined, 'turned off, Faber neither runs checks nor marks the conclusion');
  d.around.automatic.add('checks');
  const two = await d.working('project');
  d.concludes(two.turn);
  await until(() => !d.s.checks.running(two.id));
  assert.equal(d.reply(two.turn).wrapUp?.proof?.noCheck, true);
  assert.equal(d.reply(two.turn).wrapUp?.done, true);
  assert.equal(d.reply(two.turn).checks, undefined, 'nothing ran, so nothing passed');
});

test('nothing waits without an edit, without a done, after a passing verify, or where commands need the person', async () => {
  const d = await open({ 'npm test': GOOD });
  const passed: ToolUse = { id: 'v', name: 'Verify', input: {}, ok: true, output: 'Faber ran the fast checks of this folder in 1 s: 1 passed.', verify_checks: { passed: ['npm test'], failed: [] } };
  for (const more of [{ tools: [] }, { wrapUp: box({ done: false, outcome: 'blocked' }) }, { tools: [EDIT, passed] }] as Partial<Message>[]) {
    const { id, turn } = await d.working('project');
    d.concludes(turn, more);
    assert.equal(d.s.checks.running(id), false);
  }
  d.mode.now = 'ask';
  const { id, turn } = await d.working('project');
  d.concludes(turn);
  assert.equal(d.s.checks.running(id), false);
  assert.deepEqual(d.runner.started, []);
});

test('a done whose checks hid their exit is weighed again with Faber\'s own run of them', async () => {
  const d = await open({ 'npm run lint': GOOD, 'npm test': GOOD });
  writeFileSync(join(d.project, 'package.json'), '{"scripts":{"lint":"oxlint"}}');
  const input = { outcome: 'done', did: 'Edited code.', result: 'Fixed.', verified: 'Linted.', requirements: [{ asked: 'fix bug', proof: 'npm run lint' }] };
  const hidden: ToolUse = { id: 'b1', name: 'Bash', input: { command: 'npm run lint | tail -5' }, ok: true, output: 'ok', at: 7 };
  d.plan.conclude = ({ conversation, reply }, s) =>
    void s.conversations.message(conversation, reply, (m) => {
      delete m.conclusionError;
      m.wrapUp = box({ done: true });
    });
  const { id, turn } = await d.working('project');
  d.plan.done = { reply: turn.reply, tools: 2, input };
  d.s.conversations.message(id, turn.reply, (m) => void Object.assign(m, { tools: [EDIT, hidden], conclusionError: `${REFUSED}: no proof`, proofAsks: 1 }));
  d.done(id);
  assert.ok(d.s.checks.running(id));
  await until(() => !d.s.checks.running(id));
  const m = d.reply(turn);
  const own = m.tools?.at(-1);
  assert.deepEqual(d.runner.started, ['npm run lint', 'npm test'], 'what the conclusion names, then the project\'s own checks as for any done');
  assert.ok(own?.id.startsWith(OWN_RUN) && own.ok === true && own.at === 7);
  assert.match(own?.output ?? '', /the checks this conclusion names/);
  assert.deepEqual(own?.verify_checks, { passed: ['npm run lint'], failed: [] });
  assert.deepEqual(d.plan.concluded, [input]);
  assert.equal(m.proofAsks ?? 0, 0);
  assert.equal(m.wrapUp?.done, true);
});

test('the agent\'s verify runs the checks, keeps how each ended on its call and counts on the part it started on', async () => {
  const d = await open({ 'npm test': BAD });
  const { id, turn } = await d.working('project');
  d.s.conversations.message(id, turn.reply, (m) => void (m.tools = [{ id: 'v1', name: 'Verify', input: {} }]));
  d.plan.part = { id: 'a', epoch: 1 };
  const said = d.call('verifyCall', turn, { level: 'full' });
  d.plan.part = { id: 'b', epoch: 1 };
  const [ok, text] = (await said) ?? [];
  assert.equal(ok, false);
  assert.match(text ?? '', /FAILED npm test[^]*expected number/);
  assert.deepEqual(d.reply(turn).tools?.[0]?.verify_checks, { passed: [], failed: ['npm test'] });
  assert.deepEqual(d.plan.counted, [[id, { id: 'a', epoch: 1 }, true]]);
});

test('a verify that may not run says why and starts nothing', async () => {
  const d = await open({ 'npm test': GOOD });
  const { id, turn } = await d.working('project');
  assert.deepEqual(await d.call('verifyCall', turn, { level: 'quick' }), [false, 'No check ran: the level is fast or full.']);
  const chat = await d.working('chat');
  assert.deepEqual(await d.call('verifyCall', chat.turn, {}), [false, "No check ran: Faber's checks run only in full access."]);
  assert.deepEqual(await d.call('mapCall', chat.turn, {}), [false, "Faber's project map is offered only in full access."]);
  d.live.set(id, { ...(d.live.get(id) as never as object), permissions: 'acceptEdits' } as never);
  assert.deepEqual(await d.call('verifyCall', turn, {}), [false, "No check ran: Faber's checks run only in full access."]);
  assert.deepEqual(d.runner.started, []);
  const bench = await open({ 'npm test': GOOD }, { off: true });
  const one = await bench.working('project');
  assert.deepEqual(await bench.call('verifyCall', one.turn, {}), [false, "No check ran: Faber's checks run only in full access."]);
});

test('checks stop with their conversation, and a session that was replaced hears nothing of them', async () => {
  const d = await open({ 'npm test': ['', null] });
  const { id, turn } = await d.working('project');
  const said = d.call('verifyCall', turn, {});
  await until(() => d.runner.started.length === 1);
  d.live.set(id, { ...(d.live.get(id) as never as object), sid: 99 } as never);
  d.s.checks.stop(id);
  assert.equal(await said, null);
  assert.equal(d.runner.ended, 1);
  assert.deepEqual(d.plan.counted, []);
});

test('the map answers with what the project has', async () => {
  const d = await open({});
  writeFileSync(join(d.project, 'package.json'), '{"scripts":{"build":"vite build"}}');
  const { turn } = await d.working('project');
  const [ok, text] = (await d.call('mapCall', turn, { kind: 'script' })) ?? [];
  assert.equal(ok, true);
  assert.match(text ?? '', /build/);
});

test('only real failures count a try on a part, and a pass after one ends it', () => {
  const run = (verdicts: VerifyVerdict[], reason?: string): VerifyOutcome => ({ level: 'fast', millis: 1, checks: verdicts.map((verdict) => ({ command: 'npm test', verdict, millis: 1 })), ...(reason && { reason }) });
  assert.equal(countsAs(run(['failed', 'failed'])), 'failed');
  assert.equal(countsAs(run(['notFinished'])), null, 'an unfinished call does not count');
  assert.equal(countsAs(run(['notFinished', 'passed'])), null, 'nor a partly finished one');
  assert.equal(countsAs(run(['unchanged'])), 'passed');
  assert.equal(countsAs(run(['leftOut'])), null);
  assert.equal(countsAs(run(['failed'], 'reason.verify.stopped')), null);
  assert.equal(countsAs(run([], 'reason.verify.noChecks')), null);

  const part: PlanPart = { id: 'a', area: 'Cart', name: 'Total', state: 'now', since: 1, removed: false, pictures: [] };
  assert.equal(tried(part, false), false, 'a pass before any failure says nothing');
  assert.ok(tried(part, true));
  assert.ok(tried(part, false));
  assert.deepEqual([part.tries, part.tries_passed], [1, true]);
  assert.equal(tried(part, false), false);
  assert.ok(tried(part, true));
  assert.deepEqual([part.tries, part.tries_passed], [2, undefined], 'a later failure resumes fixing');
  part.tries = 0xffff_ffff;
  tried(part, true);
  assert.equal(part.tries, 0xffff_ffff);
});

test('failed checks are the person’s at once when the only AI with room cannot run in the project', async () => {
  const d = await open({ 'npm test': BAD });
  const { id, turn } = await d.working('project');
  uncoveredSkills(d.project);
  d.around.vendors = ['claude', 'codex'];
  d.around.snaps.claude = snap({ billing: 'usageBilled' });
  d.concludes(turn);
  await until(() => d.state(turn) === 'needsYou' && !d.s.checks.running(id));
  assert.ok(!d.s.conversations.get(id)?.messages.some((m) => m.wake?.why === 'wake.checksFixing'));
});
