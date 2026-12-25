// The card reads what the person kept, however far down a long list of notes it is.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keptForCard, keptOf } from '../../../../src/store/project_memory.ts';
import { DECISIONS, listed, project } from './support.ts';

test('the newest kept decision is on the card even past what the Memory screen lists', async () => {
  const earlier = Array.from({ length: 4097 }, (_, n) => `- Earlier ${n}. [by AI]\n`).join('');
  const root = project({ [DECISIONS]: `${earlier}- NEWEST_PERSON_KEEP [by person]\n` });
  const file = await listed(root);
  assert.equal(file.entries.length, 4096, 'the screen stops here');
  assert.deepEqual(await keptForCard(root, [keptOf('- NEWEST_PERSON_KEEP')]), ['- NEWEST_PERSON_KEEP']);
});
