import { createComponent } from 'solid-js';
import { render } from 'solid-js/web';
import type { Message, RunningItem } from '../../ui/api.ts';
import { footText } from '../../ui/foot.ts';
import { t } from '../../ui/i18n.ts';
import { backgroundLine, isWaiting, waitOnly } from '../../ui/running.ts';
import { Thread } from '../../ui/Thread.tsx';
import { check, equal, ok } from './check.ts';

const MIN = 60_000;
const START = 1_700_000_000_000;
const reply = (id: string, text: string, over: Partial<Message> = {}): Message => ({ id, role: 'assistant', at: START, status: 'done', text, ...over });
const wake = (id: string): Message => ({ id, role: 'user', at: START, text: 'A command finished.', wake: { why: 'wake.commandDone' } });
const row = (over: Partial<RunningItem> = {}): RunningItem => ({ conversationId: 'c1', turnId: 'r', title: 'A', area: 'chat', state: 'working', since: START, permissions: [], ...over });
const background = { commands: 1, agents: 2, label: 'npm test\nsecond line', since: START };

check('waits: one line says what the reply waits for and since when, and the row counts as waiting', () => {
  const finished = reply('r', 'Started the tests.', { movedAt: START, finishedAt: START });
  const line = footText(finished, true, START + 12 * MIN, row({ background }));
  equal(line, `${t('foot.waits', { what: t('wait.bg.and', { a: t('wait.bg.command', { n: 1, label: 'npm test' }), b: t('wait.bg.agent', { n: 2 }) }) })}, ${t('foot.since', { time: '12 min' })}`);
  equal(backgroundLine({ ...background, commands: 0 }, START + 3 * MIN), `${t('foot.waits', { what: t('wait.bg.agent', { n: 2 }) })}, ${t('foot.since', { time: '3 min' })}`);
  ok(isWaiting(row({ background })), 'a wait for background work is a wait, never needs-you');
});

check('waits: a wake reply that only says it still waits folds into the line; any other reply stays', () => {
  for (const text of ['Waiting.', 'Still waiting for the render to finish.', 'Aguardando o comando terminar.', 'Warte auf den Befehl.', 'En attente de la commande.']) {
    ok(waitOnly(reply('w', text)), text);
  }
  for (const text of ['Waiting for you to approve the plan.', 'Waiting. The build failed, so I changed the config and retried it.', 'Tests passed.', 'Waiting, what should I do next?', 'Waiting. Build failed.', 'Waiting for the tests: 2 of 5 failed', 'Waiting on your review', 'Aguardando sua aprovação', 'Warte auf deine Freigabe', 'Esperando que apruebes', '']) {
    ok(!waitOnly(reply('w', text)), text);
  }
  ok(!waitOnly(reply('w', 'Waiting.', { tools: [{ id: 't', name: 'Bash', input: {} } as never] })), 'a reply with a step is work');
  ok(!waitOnly(reply('w', 'Waiting.', { status: 'streaming' })), 'one still being written is not folded');

  const root = document.createElement('div');
  document.body.append(root);
  const messages: Message[] = [
    { id: 'u0', role: 'user', at: START, text: 'Run the tests' },
    reply('r1', 'Started the tests.', { movedAt: START, finishedAt: START }),
    wake('u1'),
    reply('r2', 'Waiting.'),
    wake('u2'),
    reply('r3', 'Waiting for the command.'),
  ];
  const draw = (running: RunningItem[], list: Message[]) => {
    root.replaceChildren();
    return render(() => createComponent(Thread, { messages: list, from: 0, conversationId: 'c1', options: [], onBranch: () => {}, running }), root);
  };
  let dispose = draw([row({ background })], messages);
  try {
    equal(root.querySelectorAll('.ai').length, 1, 'only the real reply is drawn');
    ok(root.querySelector('.ai .foot')?.textContent?.startsWith(t('foot.waits', { what: '' }).trim()), 'its foot is the waiting line');
    dispose();
    dispose = draw([], messages);
    equal(root.querySelectorAll('.ai').length, 2, 'once nothing waits, the newest wait-only reply is drawn (earlier Faber turns fold as one run)');
    ok(root.textContent?.includes('Waiting for the command.'), 'its words are on screen');
    dispose();
    dispose = draw([row({ background })], [...messages.slice(0, 5), reply('r3', 'The tests failed: two cases in parser.')]);
    equal(root.querySelectorAll('.ai').length, 2, 'a reply that says anything else is never hidden');
  } finally {
    dispose();
    root.remove();
  }
});
