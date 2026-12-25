// A done whose proof hid its exit, where the person turned Faber's checks off. Ported from `engine/tests/verify.rs`.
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
import { openDesk, settled, until } from './support/desk.ts';
import { standIns } from './support/modules.ts';

const root = temporaryFolder('checks-off');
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
    world: { workers: { run: async (name: keyof typeof JOBS, ...args: never[]) => (JOBS[name] as (...args: never[]) => unknown)(...args) } } as never,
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
test('a piped test goes back to the AI and Faber runs nothing where its checks are turned off', async () => {
  const d = await open({ 'npm test': ['all tests passed\n', 0] }, { off: true, automatic: ['checks', 'conclude'] });
  const hidden: ToolUse = { id: 'b1', name: 'Bash', input: { command: 'npm test | tail -5' }, ok: true, output: 'ok', at: 7 };
  Object.assign(d.s.store, { decisions: { read: async () => [] } });
  const { id, turn } = await d.working('project');
  // What the checks would weigh again with Faber's own run of the named command, were they on.
  d.plan.done = { reply: turn.reply, tools: 2, input: { outcome: 'done', did: 'Edited.', result: 'Fixed.', verified: 'Ran.', requirements: [{ asked: 'fix', proof: 'npm test' }] } };
  d.concludes(turn, { tools: [EDIT, hidden], wrapUp: undefined, conclusionError: `${REFUSED}: the proof hid its exit` });
  await until(() => d.s.turns.current(id));
  const asked = d.s.conversations.get(id)?.messages.filter((m) => m.wake?.why === 'wake.conclusion') ?? [];
  assert.equal(asked.length, 1);
  assert.match(asked[0]!.text, /the proof hid its exit/);
  assert.equal(d.s.checks.running(id), false);
  assert.deepEqual(d.runner.started, []);
});
