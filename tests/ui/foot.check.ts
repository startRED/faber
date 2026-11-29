import { createComponent, createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import type { Message, RunningItem } from '../../ui/api.ts';
import { footText, setAgeNow } from '../../ui/foot.ts';
import { t } from '../../ui/i18n.ts';
import { isWaiting, shownRunning, stopOffered, waitingOnWords } from '../../ui/running.ts';
import { Thread } from '../../ui/Thread.tsx';
import { check, deepEqual, equal, ok } from './check.ts';

const MIN = 60_000;
const START = 1_700_000_000_000;
const reply = (over: Partial<Message> = {}): Message => ({ id: 'r', role: 'assistant', at: START, status: 'streaming', text: 'Done.', ...over });
const row = (over: Partial<RunningItem> = {}): RunningItem => ({ conversationId: 'c1', turnId: 'r', title: 'A', area: 'project', state: 'working', since: START, permissions: [], ...over });

check('foot: a reply at work says nothing until it goes quiet; a finished one says so and how long ago it last changed', () => {
  const working = reply({ movedAt: START + 5 * MIN });
  equal(footText(working, true, START + 5 * MIN + 30_000), '', 'the top bar and the live line already say it works');
  equal(footText(working, true, START + 6 * MIN + 59_000), '', 'under two minutes of quiet is still work going on');
  equal(footText(working, true, START + 8 * MIN), t('foot.quiet', { time: '3 min' }), 'a reply that went quiet says for how long');
  equal(footText(working, false, START + 8 * MIN), '', 'only the newest reply');
  // The agent finished but the CLI has not closed its turn: it reads as done, with the work that took 12 minutes.
  const finished = reply({ movedAt: START + 12 * MIN, finishedAt: START + 12 * MIN });
  equal(footText(finished, true, START + 15 * MIN), `${t('foot.done')} · ${t('foot.work', { time: '12 min' })} · ${t('foot.updated', { time: '3 min' })}`);
  equal(footText({ ...finished, status: 'done' }, true, START + 15 * MIN), footText(finished, true, START + 15 * MIN), 'the turn closing changes nothing the person reads');
});

check('foot: an older reply keeps its state and work but shows no age; a short one and an old one say nothing more', () => {
  const finished = reply({ status: 'done', movedAt: START + 12 * MIN, finishedAt: START + 12 * MIN });
  equal(footText(finished, false, START + 15 * MIN), `${t('foot.done')} · ${t('foot.work', { time: '12 min' })}`);
  equal(footText({ ...finished, finishedAt: START + 20_000, movedAt: START + 20_000 }, false, START + 15 * MIN), t('foot.done'), 'a short answer says no work');
  equal(footText(finished, true, START + 26 * 3_600_000), `${t('foot.done')} · ${t('foot.work', { time: '12 min' })}`, 'past a day the sidebar tells the age');
  equal(footText(reply({ status: 'done' }), true, START + MIN), '', 'a reply from before the times were kept says nothing');
  equal(footText(reply({ status: 'error', movedAt: START }), true, START), '', 'an error has its own note');
});

check('foot: in a thread the newest reply says nothing while it works, then done the moment the agent finishes, and its age moves with the clock', () => {
  const root = document.createElement('div');
  document.body.append(root);
  const [message, setMessage] = createSignal<Message>(reply({ at: Date.now(), movedAt: Date.now() }));
  const dispose = render(() => createComponent(Thread, { get messages() { return [message()]; }, from: 0, conversationId: 'c1', options: [], onBranch: () => {} }), root);
  const foot = () => root.querySelector<HTMLElement>('.ai .foot')?.textContent;
  try {
    equal(foot(), undefined, 'at work, the foot says nothing');
    equal(root.querySelector('.ai .actions'), null, 'no copy or retry while it works: the finished row is not there yet');
    ok(root.querySelector('.ai .cursor'), 'the cursor blinks while it works');
    // The agent says all it will say; the CLI is still closing its turn (the status stays streaming).
    const finishedAt = Date.now();
    setMessage(reply({ at: message().at, movedAt: finishedAt, finishedAt }));
    equal(foot(), `${t('foot.done')} · ${t('foot.justNow')}`);
    equal(message().status, 'streaming');
    equal(root.querySelector('.ai .cursor'), null, 'the cursor stops');
    ok(root.querySelector('.ai .actions .iconbtn'), 'copy and retry are there');
    setAgeNow(finishedAt + 3 * MIN);
    equal(foot(), `${t('foot.done')} · ${t('foot.updated', { time: '3 min' })}`);
    setAgeNow(finishedAt + 4 * MIN);
    equal(foot(), `${t('foot.done')} · ${t('foot.updated', { time: '4 min' })}`);
    // More words after it mean it was not done.
    setMessage(reply({ at: message().at, movedAt: finishedAt + 4 * MIN, finishedAt: undefined }));
    equal(foot(), undefined, 'at work again');
    setAgeNow(finishedAt + 7 * MIN);
    equal(foot(), t('foot.quiet', { time: '3 min' }), 'until it goes quiet');
  } finally {
    dispose();
    root.remove();
  }
});

check('running: a finished reply leaves what the screen shows as running and the composer reads Send, while the engine keeps its row', () => {
  const rows = [row({ settled: true }), row({ conversationId: 'c2' })];
  deepEqual(shownRunning(rows).map((i) => i.conversationId), ['c2']);
  equal(rows.length, 2, 'the whole list stays whole for updates');
  equal(stopOffered(true, rows, 'c1'), false, 'finished: Send');
  equal(stopOffered(true, rows, 'c2'), true, 'at work: Stop');
  equal(stopOffered(false, rows, 'c2'), false, 'idle: Send');
});

check('foot: a finished reply whose conversation still waits says what it waits for, never "Done"', () => {
  const finished = reply({ status: 'done', movedAt: START + 12 * MIN, finishedAt: START + 12 * MIN });
  const waiting = row({ waitingOn: { ids: ['a', 'b'], since: START + 12 * MIN } });
  equal(footText(finished, true, START + 72 * MIN, waiting), `${t('run.waitingOn', { n: 2 })} · ${t('wait.noDeadline')} · ${t('foot.since', { time: '1 h' })}`);
  equal(footText(finished, true, START + 72 * MIN, row({ keepGoing: true, keepWait: { why: 'rest', until: 0 } })), t('run.kg.wait.rest'));
  equal(footText(finished, false, START + 72 * MIN, waiting), `${t('foot.done')} · ${t('foot.work', { time: '12 min' })}`, 'an older reply is what it was');
  ok(footText(finished, true, START + 72 * MIN).startsWith(t('foot.done')), 'no row: the work is over');
});

check('running: a row that waits between turns counts as waiting, one answering now does not', () => {
  ok(isWaiting(row({ waitingOn: { note: 'checks', since: 0 } })));
  ok(isWaiting(row({ keepWait: { why: 'retry', until: 0 } })));
  ok(!isWaiting(row()));
  ok(!isWaiting(row({ state: 'needsYou', waitingOn: { since: 0 } })), 'a question is the person’s, not a wait');
  equal(waitingOnWords({ note: 'the two lanes to land', since: 0 }), `the two lanes to land · ${t('wait.noDeadline')}`);
});
