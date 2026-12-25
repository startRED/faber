// The guides the instructions name, and the tools a session is offered. Ported from `engine/tests/persona.rs`.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LEADS, personaWith, PROJECT_DETAILS, projectDetails } from '../../../src/drivers/persona.ts';
import { codexTools as progressTools } from '../../../src/drivers/progress.ts';
import { skillBody } from '../../../src/projects/guide.ts';
import { codexTool as verifyTool } from '../../../src/projects/verify.ts';

const has = (text: string, ...rules: string[]): void => rules.forEach((rule) => assert.ok(text.includes(rule), rule));
const lacks = (text: string, ...rules: string[]): void => rules.forEach((rule) => assert.ok(!text.includes(rule), rule));
const common = (): string => personaWith({ tuning: {} } as Parameters<typeof personaWith>[0], false);

test('the decision guide marks who decided and keeps ordinary tasks out, and Chat hears nothing of the list', async () => {
  lacks(common(), '.faber/decisions.md', 'Faber follows the pull requests');
  has(PROJECT_DETAILS, 'record-decision guide', 'write nothing to .faber/decisions.md for ordinary tasks', 'Never wait by sleeping or polling', 'you are woken when it ends');
  const guide = await skillBody('record-decision');
  has(guide, '.faber/decisions.md', '[by AI]', '[by person]', 'write nothing there for ordinary tasks', 'never change the mark of an entry already there');
  lacks(guide + PROJECT_DETAILS, '[by AI, reviewed]');
});

test('a bug is reproduced with what its caller really gives, the same test runs after the fix, and only a project is told', async () => {
  for (const verify of [false, true]) has(projectDetails({}, verify, false), 'When fixing a bug or a mistake, read the fix-a-bug guide first.');
  const guide = await skillBody('fix-a-bug');
  has(guide, "the caller's actual inputs and error behavior", 'run the same test after the fix', 'look for the same kind elsewhere', 'never fixing them unasked');
  lacks(common(), "the caller's actual inputs and error behavior", 'fix-a-bug');
});

test('the plan, check and summary tools are offered and never required', () => {
  const descriptions = [...progressTools(), verifyTool()].map((tool) => String((tool as { description: string }).description).toLowerCase());
  for (const text of [...descriptions, LEADS.toLowerCase()]) {
    lacks(text, 'always plan', 'must call', 'before finishing you must', 'finish with wrap_up', 'the only way a task counts as finished', 'call it once', 'call it when substantial', 'with the first tool call of a task', 'full once before you say the work is done', 'lead a small team: use plan');
  }
  for (const text of descriptions) has(text, 'you can');
});
