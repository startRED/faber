import { createComponent, createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { SentList } from '../../ui/Sent.tsx';
import { api } from '../../ui/api.ts';
import { t } from '../../ui/i18n.ts';
import { check, deepEqual, equal, frames, ok } from './check.ts';

check('sent: each thing Faber added has a plain name and reads its text only when opened', async () => {
  const original = api.sentText;
  const read: string[] = [];
  api.sentText = async (_, id) => { read.push(id); return `text of ${id}`; };
  const root = document.createElement('div');
  document.body.append(root);
  const dispose = render(() => createComponent(SentList, { conversationId: 'conversation', parts: [
    { kind: 'instructions', text: 'a1' }, { kind: 'server', name: 'own-docs', text: 'b2' }, { kind: 'mode', name: 'ask' },
  ] }), root);
  try {
    deepEqual([...root.querySelectorAll('summary')].map((s) => s.textContent), [t('sent.kind.instructions'), t('sent.kind.server', { name: 'own-docs' })]);
    equal(root.querySelector('.sent-line')!.textContent, t('sent.kind.mode', { name: t('set.permissions.ask') }));
    equal(read.length, 0);
    const first = root.querySelector('details')!;
    first.open = true;
    first.dispatchEvent(new Event('toggle'));
    await frames();
    deepEqual(read, ['a1']);
    ok(first.textContent!.includes('text of a1'));
  } finally {
    dispose(); root.remove(); api.sentText = original;
  }
});

check('sent: an open part stays open while the reply streams an equal list, and says when its text was cut', async () => {
  const original = api.sentText;
  api.sentText = async () => 'start of it';
  const root = document.createElement('div');
  document.body.append(root);
  const list = () => [{ kind: 'before' as const, text: 'a1', cut: true }];
  const [parts, setParts] = createSignal(list());
  const dispose = render(() => createComponent(SentList, { conversationId: 'conversation', get parts() { return parts(); } }), root);
  try {
    const first = root.querySelector('details')!;
    first.open = true;
    first.dispatchEvent(new Event('toggle'));
    await frames();
    setParts(list());
    await frames();
    ok(root.querySelector('details') === first && first.open, 'the same part, still open');
    equal(root.querySelector('.sent-cut')!.textContent, t('sent.cut'));
  } finally {
    dispose(); root.remove(); api.sentText = original;
  }
});
