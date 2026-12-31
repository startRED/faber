import { createComponent, createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { type Message, type Plan, type RunStateName } from '../../ui/api.ts';
import themes from '../../assets/themes.json';
import { LANGUAGES, lang, t, useLanguage } from '../../ui/i18n.ts';
import { Thread } from '../../ui/Thread.tsx';
import { check, equal, ok } from './check.ts';

const prompt: Message = { id: 'user', role: 'user', text: 'Fix the page', at: 1000 };

check('reply-cards: only the latest wait ticks, and the clock stops when the wait ends', async () => {
  const dateNow = Date.now;
  const browser: Window = window;
  const startInterval = browser.setInterval;
  const stopInterval = browser.clearInterval;
  const waitIntervals = new Set<number>();
  const realNow = dateNow();
  let now = realNow;
  Date.now = () => now;
  browser.setInterval = (...args: Parameters<Window['setInterval']>) => {
    const id = startInterval.apply(browser, args);
    if (args[1] === 1000) waitIntervals.add(id);
    return id;
  };
  browser.clearInterval = (id) => {
    if (id !== undefined) waitIntervals.delete(id);
    stopInterval.call(browser, id);
  };
  const [reply, setReply] = createSignal<Message>({
    id: 'reply', role: 'assistant', text: 'I need access.', at: realNow - 180_000, status: 'streaming',
    permissions: [{ requestId: 'p', tool: 'Write', input: { file_path: 'src/login.ts' }, askedAt: realNow - 40_000 }],
  });
  const [next, setNext] = createSignal<Message>();
  const [state, setState] = createSignal<RunStateName>();
  const root = document.createElement('div');
  document.body.append(root);
  let writing = 0;
  let dispose: (() => void) | undefined;
  try {
    dispose = render(() => createComponent(Thread, {
      get messages() { return next() ? [prompt, reply(), next()!] : [prompt, reply()]; },
      from: 0, conversationId: 'reply-cards', options: [], get endState() { return state(); },
      onBranch: () => {}, onWriteWaitMessage: () => { writing++; },
    }), root);
    const wait = () => root.querySelector('.reply-wait')?.textContent;
    equal(wait(), `· ${t('reply.waiting', { time: t('time.seconds', { n: 40 }) })}`);
    equal(root.querySelector('.reply-wait')?.hasAttribute('aria-live'), false, 'the clock stays quiet for screen readers');
    equal(waitIntervals.size, 1, 'one one-second interval while waiting');
    equal(root.querySelectorAll('.ask .btn.primary').length, 1);
    now += 21_000;
    await new Promise((resolve) => setTimeout(resolve, 1100));
    equal(wait(), `· ${t('reply.waiting', { time: t('time.minutes', { n: 1 }) })}`);
    setReply((m) => ({
      ...m, status: 'done', permissions: [], finishedAt: now - 3000,
      wrapUp: { outcome: 'blocked', recap: 'Could not open the page.', summary: { did: 'Tried', result: 'Blocked', couldNotReach: 'The staging page needs access.' } },
    }));
    equal(wait(), `· ${t('reply.waiting', { time: t('time.seconds', { n: 3 }) })}`);
    ok(root.querySelector('.foot')?.textContent, 'the footer still shows the age during the wait');
    equal(root.querySelector('.reply-blocker b')?.textContent, t('reply.notReached'), 'the title says what the words under it are');
    equal(root.querySelector('.reply-blocker .note')?.textContent, 'The staging page needs access.');
    equal(getComputedStyle(root.querySelector('.reply-blocker .q')!).opacity, '1', 'the question style leaves the blocker text visible');
    equal(root.querySelectorAll('.reply-blocker button').length, 1);
    setState('unconcluded');
    equal(root.querySelector('.reply-blocker'), null, 'work another AI handed out, with no question, asks nothing of the person');
    equal(root.querySelector('.wrap-up .recap')?.textContent, 'The staging page needs access.', 'and still says what stopped it');
    ok(!root.textContent!.includes(t('answer.unconcluded')), 'the AI did say how it ended');
    setState(undefined);
    root.querySelector<HTMLButtonElement>('.reply-blocker button')!.click();
    equal(writing, 1);
    setReply((m) => ({ ...m, wrapUp: { ...m.wrapUp!, answered: 'Access granted' } }));
    equal(wait(), undefined);
    equal(root.querySelector('.reply-blocker'), null);
    equal(waitIntervals.size, 0, 'ending the wait clears its interval');
    setNext({ id: 'next', role: 'assistant', text: 'The page opens.', at: now, status: 'done' });
    setReply((m) => ({
      ...m, permissions: [{ requestId: 'old', tool: 'Write', input: {}, askedAt: realNow }],
    }));
    equal(wait(), undefined, 'an older request shows no clock');
    equal(waitIntervals.size, 0, 'an older request starts no interval');
  } finally {
    dispose?.();
    root.remove();
    Date.now = dateNow;
    browser.setInterval = startInterval;
    browser.clearInterval = stopInterval;
  }
});

check('reply-cards: the verdict keeps commands inside details and plan evidence fits both looks and widths', async () => {
  const plan: Plan = { at: 2, steps: [
    { text: 'Read the page', state: 'done', evidence: 'Opened the page.' },
    { text: 'Fix the redirect', state: 'active', files: ['src/redirect.ts'] },
    { text: 'Check it works', state: 'pending' },
  ] };
  const [reply, setReply] = createSignal<Message>({
    id: 'reply', role: 'assistant', text: 'The page opens.', at: 2, status: 'done',
    replyChecks: [['npm run lint', true], ['npm run typecheck', true], ['npm test', false]],
    tools: [{ id: 'view-plan', name: 'ShowView', input: { id: 'plan', title: 'Plan', source: 'plan' }, ok: true }],
  });
  const beforeLanguage = lang();
  const root = document.createElement('div');
  document.body.append(root);
  const dispose = render(() => createComponent(Thread, {
    get messages() { return [prompt, reply()]; }, plan, from: 0, conversationId: 'reply-cards', options: [], onBranch: () => {},
  }), root);
  try {
    const checks = root.querySelector<HTMLDetailsElement>('.reply-checks')!;
    const summary = checks.querySelector('summary')!;
    for (const { code } of LANGUAGES) {
      useLanguage(code);
      equal(summary.textContent, t('reply.checksFailed', { n: 1 }), code);
      const mixed = reply().replyChecks!;
      setReply((m) => ({ ...m, replyChecks: mixed.map(([command]) => [command, true]) }));
      equal(summary.textContent, t('reply.checksPassed'), code);
      setReply((m) => ({ ...m, replyChecks: mixed }));
    }
    useLanguage(beforeLanguage);
    equal(checks.open, false);
    equal(summary.querySelector('code'), null);
    summary.click();
    equal(checks.open, true);
    equal(checks.querySelectorAll('li').length, 3);
    equal(checks.querySelectorAll('li > code').length, 3);
    equal(checks.querySelector('li > code')?.textContent, 'npm run lint');
    equal(checks.querySelector('.failed')?.textContent, t('reply.checkFailed'));
    equal(root.querySelector('.reply-plan li'), null);
    root.querySelector<HTMLButtonElement>('.plan-head')!.click();
    await new Promise((resolve) => setTimeout(resolve, 40));
    equal(root.querySelector('.reply-plan [aria-current="step"] .text')?.textContent, 'Fix the redirect');
    equal(root.querySelector('.reply-plan .done .now')?.textContent, ' · Opened the page.');
    for (const [base, palette] of [['sala', themes.css.themes.sala], ['manha', themes.css.presets.manha]] as const) {
      for (const [name, value] of Object.entries({ ...themes.css.base, ...palette })) {
        root.style.setProperty(`--${name}`, value);
      }
      for (const width of [720, 1280]) {
        root.style.width = `${width}px`;
        for (const card of root.querySelectorAll<HTMLElement>('.reply-checks, .reply-plan')) {
          ok(card.clientWidth > 0 && card.scrollWidth <= card.clientWidth + 1, `${base} / ${width}: card fits`);
        }
      }
    }
  } finally { useLanguage(beforeLanguage); dispose(); root.remove(); }
});
