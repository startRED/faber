// The pieces of a recorded answer of either AI, and the choices a person makes on them.
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { detect } from '../../../src/core/pieces.ts';
import { parseClaudeMessage } from '../../../src/drivers/claude/reader.ts';
import { parseCodexNotification } from '../../../src/drivers/codex/notifications.ts';
import { turnState } from '../../../src/drivers/codex/turn-state.ts';
import type { Message, Vendor } from '../../../src/shared/model.ts';
import { rules } from '../drivers/codex-rules.ts';
import { fixture } from '../drivers/replay.ts';
import { libraryWorld, type LibraryWorld } from './library/world.ts';

const recorded = (vendor: 'claude' | 'codex'): Message => {
  const state = turnState(false);
  const events = fixture(vendor, 'visual-pieces').filter((entry) => entry.dir !== 'in')
    .flatMap(({ msg }) => (vendor === 'claude' ? parseClaudeMessage(msg) : parseCodexNotification(msg, state, rules)));
  const text = events.flatMap((event) => (event.type === 'text' ? [event.text] : [])).join('');
  return { id: 'answer', role: 'assistant', text, at: 2, vendor: vendor as Vendor, status: 'done' };
};
const KINDS = ['number', 'table', 'chart', 'calculation', 'checklist', 'tabs', 'steps', 'form', 'notice', 'timeline'];
type Piece = ReturnType<typeof detect>[number];

test('the recorded answers of both AIs hold all ten pieces, and what is not a valid piece stays code', () => {
  for (const vendor of ['claude', 'codex'] as const) {
    const message = recorded(vendor);
    const pieces = detect(message, []);
    assert.deepEqual(pieces.map((piece) => piece.block), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], vendor);
    assert.deepEqual(pieces.map((piece) => (piece.data as { type: string }).type), KINDS);
    let rest = message.text;
    for (const piece of pieces.toReversed()) {
      const source = message.text.slice(piece.start, piece.end);
      assert.ok(source.startsWith('```faber-piece\n{') && source.endsWith('```'));
      rest = rest.replace(source, '');
    }
    for (const kept of ['"type":"unknown"', '"text":false', 'Still streaming']) assert.ok(rest.includes(kept), kept);
    assert.deepEqual([pieces[3]!.value, pieces[4]!.value], [2, [false, false]]);
    assert.deepEqual(detect({ ...message, role: 'user' }, []), [], 'what the person quotes stays code');
  }
});

const pieces = async (w: LibraryWorld, id = 'pieces', messageId = 'answer') => (await w.run('visual_pieces', { id, messageId } as never)) as Piece[];

test('choices made on the pieces of either AI are still there after a restart, in Chat and in Projects, and change no message', async () => {
  for (const vendor of ['claude', 'codex'] as const) {
    for (const area of ['chat', 'project'] as const) {
      const first = await libraryWorld();
      const message = recorded(vendor);
      first.services.conversations.create({ id: 'pieces', area, ...(area === 'project' && { projectId: 'p' }), messages: [structuredClone(message)] });
      await first.services.conversations.saved('pieces');
      const choices: [number, unknown][] = [[3, 7], [4, [true, false]], [5, 1], [6, 1], [7, 1]];
      const save = (block: number, value: unknown, id = 'answer') => first.run('save_piece_value', { id: 'pieces', messageId: id, block, value } as never);
      for (const [block, value] of choices) await save(block, value);
      for (const [block, value] of [[3, 2.5], [3, 100], [4, [true]], [5, 2], [6, -1], [7, 'send'], [8, null], [99, 0]] as [number, unknown][]) {
        await assert.rejects(save(block, value), `${block} ${JSON.stringify(value)}`);
      }
      await assert.rejects(save(0, 0, 'missing'));
      assert.deepEqual(await pieces(first, 'missing'), []);
      const expected = await pieces(first);
      for (const [block, value] of choices) assert.deepEqual(expected[block]!.value, value);
      assert.equal((await first.services.conversations.open('pieces')).messages[0]!.text, message.text);

      const second = await libraryWorld();
      mkdirSync(join(second.dataDir, 'conversations'), { recursive: true });
      copyFileSync(join(first.dataDir, 'conversations', 'pieces.json'), join(second.dataDir, 'conversations', 'pieces.json'));
      await second.store.refresh();
      assert.deepEqual(await pieces(second), expected, `${vendor} ${area}`);
    }
  }
});
