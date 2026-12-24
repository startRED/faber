import { createComponent, createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import type { Message, Plan, RunningItem } from '../../ui/api.ts';
import { t } from '../../ui/i18n.ts';
import { folded, runsOf } from '../../ui/Run.tsx';
import { Thread } from '../../ui/Thread.tsx';
import long from './fixtures/long-run.json';
import { check, deepEqual, equal, ok } from './check.ts';

// Task 018: a Keep going run reads as one block. The recording is a person's request and five turns Faber sent by itself,
// one of them with nothing in it, one with a question Faber answered, the newest closed with a box Faber answered too.
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
const messages = long.messages as Message[];
const plan = long.plan as Plan;

check('run: turns Faber sent by itself are one run, and a message of the person ends it', () => {
  const runs = runsOf(messages);
  deepEqual([...runs.keys()], [messages.length - 1]);
  equal(runs.get(messages.length - 1)!.replies.length, 5);
  equal(folded(runs).size, 4, 'all but the newest fold');
  // One turn Faber sent reads as a reply like any other.
  const one = messages.slice(0, 4);
  equal(runsOf(one).size, 0);
  // The person writes in between: two runs, one on each side of it.
  const split = [...messages.slice(0, 6), { id: 'me', role: 'user', text: 'Wait', at: 1 } as Message, ...messages.slice(6)];
  deepEqual([...runsOf(split).values()].map((r) => r.replies.length), [2, 3]);
});

check('run: one header with the time and the turns (the plan says its own progress), the earlier turns folded, the answers in one card', async () => {
  const root = document.createElement('div');
  root.className = 'col';
  root.style.setProperty('--reading-type', 'var(--fs-lead)');
  document.body.append(root);
  const sent: string[] = [];
  const dispose = render(
    () => createComponent(Thread, { conversationId: long.id, messages, from: 0, options: [], onBranch: () => {}, plan, onReply: (text: string) => sent.push(text) }),
    root,
  );
  try {
    await settle();
    const head = root.querySelector('.run-block > summary')!;
    const title = t('run.block.title', { time: t('time.hours', { n: 1 }), turns: t('run.block.turns', { n: 5 }) });
    equal(head.textContent!.trim(), title, 'the plan is not said a second time');
    ok(head.getAttribute('title')!.includes('×4'), 'the tooltip counts what Faber asked');
    // Only the person's own first reply and the newest turn are drawn; the earlier turns wait behind the header.
    equal(root.querySelectorAll('.ai').length, 2);
    equal(root.querySelector('.run-earlier'), null, 'the folded turns are not drawn until opened');
    (root.querySelector('.run-block') as HTMLDetailsElement).open = true;
    await settle();
    // Opened: the three earlier turns with something in them; the empty one is not drawn.
    equal(root.querySelectorAll('.run-earlier .ai').length, 3);
    const earlier = getComputedStyle(root.querySelector('.run-earlier .ai')!);
    const current = getComputedStyle(root.querySelector('.ai')!);
    equal(earlier.fontSize, current.fontSize, 'expanded history has the same reading type as the current turn');
    equal(earlier.rowGap, current.rowGap, 'expanded history has the same work-log spacing as the current turn');
    equal(root.querySelector('.run-earlier .answers'), null, 'an earlier turn leaves its answers to the run card');
    // Both questions Faber answered are rows of the newest reply's card, with the answer it chose.
    const card = root.querySelectorAll('.answers');
    equal(card.length, 1);
    equal(card[0]!.querySelector('.woke')!.textContent!.trim(), t('answers.title', { n: 2 }));
    deepEqual(
      [...card[0]!.querySelectorAll('li')].map((li) => [li.querySelector('.q')!.textContent, li.querySelector('.a')!.textContent]),
      [['Which database for the cache?', 'SQLite'], ['Check it on a phone?', 'Yes']],
    );
    // "Change" sends nothing: it opens the question in full with every choice, Faber's own picked and marked.
    const row = card[0]!.querySelectorAll('li')[1]!;
    const change = row.querySelector<HTMLButtonElement>('.change')!;
    change.click();
    await settle();
    deepEqual(sent, [], 'opening the choices sends nothing');
    equal(change.getAttribute('aria-expanded'), 'true');
    const choices = [...row.querySelectorAll<HTMLInputElement>('.answer-choices input')];
    deepEqual(choices.map((c) => c.closest('label')!.textContent), [`Yes · ${t('answers.chosen')}`, 'Later']);
    ok(choices[0]!.checked, "Faber's choice starts picked");
    const confirm = row.querySelector<HTMLButtonElement>('.answer-actions .send')!;
    ok(confirm.disabled, 'nothing to send until another choice is picked');
    // Cancel closes it with nothing sent; Escape does the same.
    row.querySelector<HTMLButtonElement>('.answer-actions .ghost')!.click();
    await settle();
    equal(row.querySelector('.answer-choices'), null);
    equal(document.activeElement, change, 'Cancel gives the focus back to Change');
    change.click();
    await settle();
    row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    equal(row.querySelector('.answer-choices'), null, 'Escape closes the choices');
    deepEqual(sent, []);
    // Picking another choice and confirming sends it, as the person's message, and closes the choices.
    change.click();
    await settle();
    const later = row.querySelectorAll<HTMLInputElement>('.answer-choices input')[1]!;
    later.checked = true;
    later.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    deepEqual(sent, [], 'choosing another option only changes the pending choice');
    row.querySelector<HTMLButtonElement>('.answer-actions .send')!.click();
    await settle();
    deepEqual(sent, [t('answers.changeTo', { question: 'Check it on a phone?', answer: 'Later' })]);
    equal(row.querySelector('.answer-choices'), null);
    // The closing box Faber answered offers no buttons of its own.
    equal(root.querySelector('.wrap-actions'), null);
  } finally {
    dispose();
    root.remove();
  }
});

// The engine asks for the block alone only after a reply to the person's own message (`correct`, engine/src/engine/ended.rs),
// because this one never folds, however many turns Faber sends after it. The answer to a message Faber sent does fold.
check('run: the answer to the person stays open when Faber only asked for the closing block after it', async () => {
  const wake = (n: number) => ({ id: `w${n}`, role: 'user', text: '', at: n, wake: { why: 'wake.conclusion' } }) as Message;
  const box = { recap: 'Added the total.', done: true, summary: { did: 'Added the total.', result: 'It adds up.', verified: 'npm test' } } as Message['wrapUp'];
  const reply = (id: string, at: number, text: string, wrapUp?: Message['wrapUp']) => ({ id, role: 'assistant', text, at, finishedAt: at, status: 'done', wrapUp }) as Message;
  const answer = 'Every invoice now shows its total.';
  const asked = { id: 'me', role: 'user', text: 'Add a total', at: 1 } as Message;
  const thread: Message[] = [asked, reply('a0', 2, answer), wake(3), reply('a1', 4, ''), wake(5), reply('a2', 6, '', box)];
  const shown = async (list: Message[]) => {
    const root = document.createElement('div');
    document.body.append(root);
    const dispose = render(() => createComponent(Thread, { conversationId: 'closing', messages: list, from: 0, options: [], onBranch: () => {} }), root);
    try {
      await settle();
      return root.textContent ?? '';
    } finally {
      dispose();
      root.remove();
    }
  };
  const text = await shown(thread);
  ok(text.includes(answer) && text.includes('Added the total.'), text);
  const woken = [asked, reply('a', 2, 'The tests run.'), wake(3), reply('a0', 4, answer), wake(5), reply('a1', 6, '', box)];
  ok(!(await shown(woken)).includes(answer), 'the answer to a message Faber sent folds, so the engine asks for it whole again');
});

check('run: words around steps stay visible in order', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  const reply = messages.at(-1)!;
  const before = 'First I read the page.\n\nThen I fixed the redirect.\n\nThen I checked the form.\n\n';
  const last = { ...reply, text: before + 'All the pages work.', tools: [{ id: 'read', name: 'Read', input: {}, at: before.length, ok: true }] };
  const dispose = render(() => createComponent(Thread, { conversationId: long.id, messages: [last], from: 0, options: [], onBranch: () => {} }), root);
  try {
    await settle();
    const parts = [...root.querySelectorAll('.ai > .md, .ai > .steps')];
    deepEqual(parts.map((part) => part.classList.contains('md') ? 'words' : 'steps'), ['words', 'steps', 'words']);
    const words = parts.map((part) => part.textContent ?? '').join(' ');
    const phrases = ['First I read the page.', 'Then I fixed the redirect.', 'Then I checked the form.', 'All the pages work.'];
    for (let i = 0; i < phrases.length; i++) {
      ok(words.includes(phrases[i]!), phrases[i]);
      if (i) ok(words.indexOf(phrases[i - 1]!) < words.indexOf(phrases[i]!), 'the words keep their order');
    }
  } finally {
    dispose();
    root.remove();
  }
});

check('run: a newest turn with nothing of its own still holds the run\'s answers', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  const quiet = messages.map((m, i) => (i === messages.length - 1 ? { ...m, text: '', tools: [], wrapUp: undefined, away: undefined, activityEnd: undefined } : m));
  const dispose = render(() => createComponent(Thread, { conversationId: long.id, messages: quiet, from: 0, options: [], onBranch: () => {} }), root);
  try {
    await settle();
    equal(root.querySelector('.answers .woke')!.textContent!.trim(), t('answers.title', { n: 1 }));
  } finally {
    dispose();
    root.remove();
  }
});

check('run: trailing wake turns with only thinking keep the last reply with content open below the header', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  const trailing: Message[] = [
    ...messages.map((m, i) => (i === messages.length - 1 ? { ...m, tools: [...(m.tools ?? []), { id: 'view-plan', name: 'ShowView', input: { id: 'plan', title: 'Plan', source: 'plan' }, ok: true }] } : m)),
    { id: 'w6', role: 'user', text: 'Keep going on your own.', at: 1792007200000, wake: { why: 'wake.keepGoing' } },
    { id: 'a6', role: 'assistant', text: '', thinking: '**Reviewing stopped question status**', at: 1792007201000, finishedAt: 1792007205000, status: 'done', vendor: 'claude', model: 'claude-sonnet-5-5' },
  ];
  const dispose = render(() => createComponent(Thread, { conversationId: long.id, messages: trailing, from: 0, options: [], onBranch: () => {}, plan }), root);
  try {
    await settle();
    const shown = [...root.querySelectorAll(':scope > .ai')];
    equal(shown.length, 2, 'only the first reply and the last reply with content are shown');
    ok([...shown[1]!.querySelectorAll(':scope > .md')].some((part) => part.textContent!.includes('All the pages work.')), 'the conclusion stays visible');
    ok(shown[1]!.querySelector('.plan'), 'the plan it drew stays with the visible reply');
  } finally {
    dispose();
    root.remove();
  }
});

const wakeTurn = (n: number, text: string, status: Message['status'] = 'done'): Message[] => [
  { id: `w${n}`, role: 'user', text: 'A command finished.', at: n * 10, wake: { why: 'wake.commandDone' } },
  { id: `a${n}`, role: 'assistant', text, at: n * 10 + 1, status },
];
const asked: Message[] = [{ id: 'q', role: 'user', text: 'Fix it', at: 1 }, { id: 'a0', role: 'assistant', text: 'Started.', at: 2, status: 'done' }];
const working: RunningItem = { conversationId: 'live', turnId: 'a1', title: 'A', area: 'project', state: 'working', since: 1, permissions: [], background: { commands: 1, agents: 0, label: 'npm test', since: 1 } };

check('run: a turn that was on screen stays there when the next one starts, and folds when the conversation is opened again', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  const [shown, setShown] = createSignal<Message[]>([...asked, ...wakeTurn(1, 'Where it stands: two of three.')]);
  const [running, setRunning] = createSignal<RunningItem[]>([working]);
  const [id, setId] = createSignal('live');
  const dispose = render(() => createComponent(Thread, { get conversationId() { return id(); }, get messages() { return shown(); }, get running() { return running(); }, from: 0, options: [], onBranch: () => {} }), root);
  const answers = () => [...root.querySelectorAll(':scope > .ai')].map((el) => el.querySelector('.md')?.textContent?.trim());
  try {
    await settle();
    const first = root.querySelectorAll(':scope > .ai')[1]!;
    setShown([...shown(), ...wakeTurn(2, 'Fixing the rest.', 'streaming')]);
    await settle();
    ok(first.isConnected, 'the reply being read is the same element, in place');
    equal(root.querySelector('.run-block'), null, 'nothing folds under the reader');
    setShown([...asked, ...wakeTurn(1, 'Where it stands: two of three.'), ...wakeTurn(2, 'Fixing the rest.'), ...wakeTurn(3, 'All done.')]);
    setRunning([]);
    await settle();
    deepEqual(answers(), ['Started.', 'Where it stands: two of three.', 'Fixing the rest.', 'All done.'], 'the end of the work folds nothing either');
    const all = shown();
    setId('other'); setShown(asked);
    await settle();
    setId('live'); setShown(all);
    await settle();
    deepEqual(answers(), ['Started.', 'All done.'], 'opened again, the finished run is one block');
    ok(root.querySelector('.run-block'));
    // One more turn after it: the block stays as it is and the reply it kept open stays too.
    setShown([...all, ...wakeTurn(4, 'One more report.')]);
    await settle();
    deepEqual(answers(), ['Started.', 'All done.', 'One more report.']);
  } finally { dispose(); root.remove(); }
});

check('run: a conversation opened while its work goes on shows its turns; an earlier page of them stays folded', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  const shown = [...asked, ...wakeTurn(1, 'One.'), ...wakeTurn(2, 'Two.'), ...wakeTurn(3, 'Three.')];
  const draw = (from: number) => render(() => createComponent(Thread, { conversationId: 'live', messages: shown, running: [working], from, options: [], onBranch: () => {} }), root);
  let dispose = draw(0);
  try {
    await settle();
    equal(root.querySelector('.run-block'), null);
    equal(root.querySelectorAll(':scope > .ai').length, 4);
    dispose(); root.replaceChildren();
    dispose = draw(4);
    await settle();
    equal(root.querySelectorAll(':scope > .ai').length, 2, 'only the page on screen is drawn');
    ok(root.querySelector('.run-block'), 'the earlier page is one block');
  } finally { dispose(); root.remove(); }
});

check('run: a reply that only waited does not come back when the next turn starts, and hours of turns stay bounded', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  const [shown, setShown] = createSignal<Message[]>([...asked, ...wakeTurn(1, 'Waiting.', 'streaming')]);
  const [running, setRunning] = createSignal<RunningItem[]>([working]);
  const dispose = render(() => createComponent(Thread, { conversationId: 'live', get messages() { return shown(); }, get running() { return running(); }, from: 0, options: [], onBranch: () => {} }), root);
  try {
    await settle();
    setShown([...asked, ...wakeTurn(1, 'Waiting.')]);
    await settle();
    equal(root.querySelectorAll(':scope > .ai').length, 1, 'the waiting line says it');
    setRunning([{ ...working, background: undefined }]);
    setShown([...asked, ...wakeTurn(1, 'Waiting.'), ...wakeTurn(2, 'The tests passed.', 'streaming')]);
    await settle();
    ok(![...root.querySelectorAll(':scope > .ai')].some((el) => el.textContent?.includes('Waiting.')), 'the stale wait stays away');
    const many = Array.from({ length: 60 }, (_, n) => wakeTurn(n + 1, `Turn ${n + 1}.`)).flat();
    for (let n = 2; n <= 60; n += 2) { setShown([...asked, ...many.slice(0, n * 2)]); }
    await settle();
    ok(root.querySelectorAll(':scope > .ai').length <= 24, `drawn: ${root.querySelectorAll(':scope > .ai').length}`);
    ok(root.querySelector('.run-block'));
  } finally { dispose(); root.remove(); }
});
