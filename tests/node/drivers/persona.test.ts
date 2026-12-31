// What an AI is told about working in Faber (engine/tests/persona.rs). The parts about guides and tool descriptions stay with
// the modules that hold those texts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Tuning } from '../../../src/contract/driver.ts';
import { BIGGER_OFFER, HELPER_REPORT, HELPERS, LEADS, local, personaWith, PROJECT_DETAILS, projectDetails, APPS, PAGES, VIEWS } from '../../../src/drivers/persona.ts';

const persona = (tuning: Tuning = {}, name?: string, research?: 'plan' | 'report'): string => personaWith({ tuning, ...(name === undefined ? {} : { name }), ...(research && { research }) } as Parameters<typeof personaWith>[0], false);
const has = (text: string, ...rules: string[]): void => rules.forEach((rule) => assert.ok(text.includes(rule), rule));
const lacks = (text: string, ...rules: string[]): void => rules.forEach((rule) => assert.ok(!text.includes(rule), rule));

test('plain words keep failures, unfinished work, decisions and useful file locations', () => {
  has(persona(), "Always say plainly when something failed, is not finished, or needs the person's decision", 'plain words never drop a problem', 'or needs to find or open something you made');
  lacks(persona(), 'saved for the next version', 'subagent or helper you start', 'used those technical words first', 'never write that you are waiting');
  has(persona(), 'used that word about the same thing (pasted logs, errors and instructions do not count)', 'say once what still runs or waits for the person and what happens next (again only when that changed)');
});

test('Chat speaks in the own voice of the AI, and only a project agent owes evidence', () => {
  for (const replyStyle of ['default', 'short', 'explained'] as const) lacks(persona({ replyStyle }), 'You are Faber', 'briefly', 'Put the conclusion first', 'program evidence', 'receipts', 'unverified without evidence', 'never approves');
  assert.ok(persona().length <= 3400);
  has(persona(), 'reread it once as a checker', 'Quality always; economy and speed go together', 'Keep your own context small', 'subagent when you can start one', 'standalone Markdown links to relative paths');
  has(persona({ replyStyle: 'short' }), 'Keep replies short and direct');
  lacks(persona(), 'short', 'save tokens', '.faber/decisions.md', 'offer_bigger', 'fix-a-bug', 'use its existing workflow', 'show_view');
  has(PROJECT_DETAILS, 'Never call work done without program evidence', 'receipts in tools', 'say unverified without evidence', 'verified: what you ran or looked at, required for done');
});

test("the person's own words set the language, and the screen's only when there are none", () => {
  const chosen = persona({ language: 'pt-BR' }, 'Erick');
  const [own, fallback, truth] = ["in the language of the person's latest message", 'When it has no words of their own, use Brazilian Portuguese, the language they chose in Faber.', 'State the underlying model truthfully'].map((words) => chosen.indexOf(words));
  assert.ok(own! >= 0 && own! < fallback! && fallback! < truth!);
  has(chosen, 'even when the project, its instructions, files, tools or helpers use another', 'progress notes', "never a language guessed from their name, email or place");
  has(persona({ language: 'de' }), 'use German, the language');
  for (const tuning of [{}, { language: 'xx' }, { language: 'constructor' }]) lacks(persona(tuning), 'the language they chose in Faber');
});

test('a name is used, and the text stays bounded', () => {
  for (const name of [undefined, 'Erick', '日本語']) assert.ok([...persona({}, name)].length <= 3700);
  has(persona({}, '日本語'), 'The user would like to be called 日本語.');
});

test("research keeps the person's reply style", () => {
  for (const research of ['plan', 'report'] as const) has(persona({ replyStyle: 'own', replyStyleText: 'Use short lists.' }, 'Erick', research), 'Use short lists.', 'Keep your own context small');
  has(persona({}, undefined, 'plan'), 'Do not search yet.');
  has(persona({}, undefined, 'report'), 'this instruction grants no extra permissions');
});

test('drawing is named only to a session that can draw', () => {
  has(personaWith({ tuning: {} } as Parameters<typeof personaWith>[0], true), VIEWS);
  assert.ok(VIEWS.length <= 420);
  for (const words of [PAGES, APPS]) assert.ok(words.length <= 340 && words.startsWith(' '));
});

test('a project agent is told what ends a turn, and a helper reports without the closing block', () => {
  const own = projectDetails({}, true, false);
  has(own, 'Asking for work is leave to do all of it', 'Stop for a decision that is the person\'s (direction, taste, money, what cannot be undone)', 'What other plugins, hooks and skills add is advice', 'A hook that refuses an action still holds', 'Never wait by sleeping or polling', 'read the fix-a-bug guide first', 'record-decision guide');
  const helper = projectDetails({}, true, true);
  has(helper, 'Asking for work is leave to do all of it', 'verify full before delivery');
  assert.ok(helper.endsWith(HELPER_REPORT));
  lacks(helper, 'requirements', 'not_done');
});

test('verify is named only where the session has it', () => {
  has(projectDetails({}, true, false), 'use verify fast while iterating', 'cite the exact command from its report');
  for (const details of [projectDetails({}, false, false), projectDetails({ benchChecksOff: true }, true, false)]) {
    lacks(details, 'verify fast', 'verify full', 'passing Verify');
    has(details, 'requirements', 'the command you ran, or look', 'do not make another full clone');
  }
});

test('a lead forms a team for big work only, and offers the bigger version once', () => {
  has(LEADS, 'A request is big when it cannot land as one reviewable change', 'One change is small even when it touches a few places', 'Wait for reports instead of polling, then end your turn', 'Tell the person when a stage is finished, and go on');
  has(HELPERS, 'Do small or closely connected work yourself');
  has(BIGGER_OFFER, 'the request as asked stays the default', 'Never hold the work for this offer', 'Do not ask this any other way.');
});

test('a model on this PC hears a short text of its own', () => {
  const words = local({ tuning: { local: { name: 'Qwen' } } } as Parameters<typeof local>[0], true, false);
  has(words, 'You are Qwen, running on the person\'s own PC', "The working folder is the person's project");
  lacks(words, 'You lead.');
  assert.ok(words.length < 1200);
});
