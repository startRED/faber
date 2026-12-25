// The models a CLI's own subagents run on: what a project's agent is started with, and what the row of a subagent says.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type FactorOf, PROFILES } from '../../../src/core/route.ts';
import { startsOn, subagentsOf } from '../../../src/engine/helpers/subagents.ts';
import { recordedStart } from './support/recorded_start.ts';

const even: FactorOf = () => ({ m: 1, w: 1, stepOk: true, read: 0 });
const opus = PROFILES.find((p) => p.model === 'claude-opus-5-6' && p.effort === 'high') ?? null;

test('the subagents of a strong lead read on the cheap model and build no higher than it, on its own AI', () => {
  const team = subagentsOf(opus, 'claude', PROFILES, even, false);
  assert.match(team?.read.model ?? '', /haiku/);
  assert.equal(team?.build.effort, undefined, 'the CLI takes no effort for its default');
  assert.ok(PROFILES.some((p) => p.vendor === 'claude' && p.model === team?.build.model && p.iq <= (opus?.iq ?? 0) && p.agent <= (opus?.agent ?? 0)));
  const codex = subagentsOf(null, 'codex', PROFILES, even, false);
  assert.match(codex?.build.model ?? '', /^gpt-/);
  assert.deepEqual(codex?.read, codex?.build, 'one model for every agent it spawns');
  assert.equal(subagentsOf(null, 'codex', PROFILES.filter((p) => p.vendor === 'claude'), even, false), undefined);
});

test('a subagent starts on the model its call names, else on the one of its role', () => {
  const [read, build] = [{ model: 'small', effort: 'low' }, { model: 'middle' }];
  const on = (input: object) => startsOn({ read, build }, input);
  assert.deepEqual([on({ subagent_type: 'Explore' }), on({ agent_type: 'explorer' })], [read, read]);
  assert.deepEqual([on({ subagent_type: 'general-purpose' }), on({ model: 'inherit' }), on({})], [build, build, build]);
  assert.deepEqual(on({ model: 'opus', subagent_type: 'Explore' }), { model: 'opus' });
  assert.equal(on({ subagent_type: 'my-reviewer' }), undefined, 'one of the person may name its own');
});

test("a project's agent is started with its subagents' models, and their rows name them", async () => {
  for (const vendor of ['claude', 'codex'] as const) {
    const { d, opened, says, tool } = await recordedStart(vendor);
    const team = opened[0]?.launch.subagents;
    assert.ok(team && team.build.model !== (vendor === 'claude' ? 'claude-opus-5-6' : 'gpt-6.1-sol'), 'never the model of the lead');
    says({ type: 'tool', id: 'a1', name: 'Agent', input: { subagent_type: 'Explore', prompt: 'Find the tests' } });
    says({ type: 'tool', id: 'a2', name: 'Agent', input: { prompt: 'Fix the bug' } });
    says({ type: 'tool', id: 'a3', name: 'Agent', input: { prompt: 'One of its own' }, parent: 'a2' });
    says({ type: 'tool', id: 'b', name: 'Bash', input: { command: 'ls' } });
    assert.deepEqual(['a1', 'a2', 'a3', 'b'].map((call) => tool(call)?.runsOn), [team.read, team.build, undefined, undefined]);
    await d.engine.stop();
  }
});

test('where publishing waits for the person, the CLI chooses for its subagents', async () => {
  const { d, opened } = await recordedStart('claude', { publish: true });
  assert.deepEqual([opened[0]?.launch.helper, opened[0]?.launch.subagents], ['offers', undefined]);
  await d.engine.stop();
});

test('a model on this PC has the helper tool only when a subscription could answer', async () => {
  for (const billed of [false, true]) {
    const { d, opened } = await recordedStart('local', { billed });
    assert.deepEqual([opened[0]?.launch.helper, opened[0]?.launch.subagents], [billed ? 'off' : 'offers', undefined]);
    await d.engine.stop();
  }
});
