import { createComponent } from 'solid-js';
import { render } from 'solid-js/web';
import { PermissionChip } from '../../ui/Composer.tsx';
import { toolRow } from '../../ui/worklog.ts';
import { PlanCard } from '../../ui/Ask.tsx';
import { Thread } from '../../ui/Thread.tsx';
import { api, type PermissionMode } from '../../ui/api.ts';
import { LANGUAGES, t, useLanguage } from '../../ui/i18n.ts';
import { check, deepEqual, equal, ok } from './check.ts';

check('approve-plan: a closing box keeps its recap without a second approval action', () => {
  const root = document.createElement('div');
  document.body.append(root);
  const dispose = render(() => createComponent(Thread, {
    conversationId: 'conversation', options: [], from: 0, onBranch: () => {}, onReply: () => {},
    messages: [{ id: 'turn', role: 'assistant', text: 'The proposed plan.', at: 1, vendor: 'codex', status: 'done',
      permissions: [{ requestId: 'plan:item', tool: 'ExitPlanMode', input: {} }],
      wrapUp: { recap: 'The plan is ready.', ask: 'Start?', actions: ['Start', 'Later'] } }],
  }), root);
  try {
    ok(root.querySelector('.wrap-up .recap'));
    equal(root.querySelector('.wrap-actions'), null);
    equal(root.querySelectorAll('.plan-approval .primary').length, 1);
  } finally { dispose(); root.remove(); }
});

check('approve-plan: the card chooses a run mode, excludes Plan, and keeps planning without a mode', async () => {
  const original = api.approvePlan;
  const calls: [string, string, string, PermissionMode | undefined][] = [];
  api.approvePlan = async (id, turn, request, mode) => { calls.push([id, turn, request, mode]); };
  const root = document.createElement('div');
  document.body.append(root);
  const dispose = render(() => createComponent(PlanCard, {
    conversationId: 'conversation', turnId: 'turn', permission: { requestId: 'request', tool: 'ExitPlanMode', input: { mode: 'ask' } },
  }), root);
  try {
    const select = root.querySelector<HTMLButtonElement>('[role=combobox]')!;
    equal(select.textContent, t('access.level.ask'), 'the previous mode is offered');
    select.click();
    const options = [...root.querySelectorAll<HTMLElement>('[role=option]')];
    deepEqual(options.map((o) => o.querySelector('b')?.textContent), (['ask', 'auto', 'dontAsk'] as const).map((m) => t(`access.level.${m}`)));
    const approve = root.querySelector<HTMLButtonElement>('.primary')!;
    const keep = [...root.querySelectorAll('button')].find((b) => b.textContent === t('ask.plan.keep'))!;
    equal(approve.textContent, t('ask.plan.approve'));
    ok(approve.classList.contains('primary'));
    equal(keep.textContent, t('ask.plan.keep'));
    options[1].click();
    approve.click();
    await Promise.resolve();
    deepEqual(calls, [['conversation', 'turn', 'request', 'auto']]);
    keep.click();
    await Promise.resolve();
    deepEqual(calls[1], ['conversation', 'turn', 'request', undefined]);
  } finally {
    dispose(); root.remove(); api.approvePlan = original;
  }
});

check('approve-plan: unknown plan history starts with Ask and an error keeps that choice', async () => {
  const original = api.approvePlan;
  api.approvePlan = async () => { throw new Error('error.permission.undelivered'); };
  const root = document.createElement('div');
  document.body.append(root);
  const dispose = render(() => createComponent(PlanCard, {
    conversationId: 'conversation', turnId: 'turn', permission: { requestId: 'request', tool: 'ExitPlanMode', input: {} },
  }), root);
  try {
    const select = root.querySelector<HTMLButtonElement>('[role=combobox]')!;
    equal(select.textContent, t('access.level.ask'));
    root.querySelector<HTMLButtonElement>('.primary')!.click();
    await Promise.resolve(); await Promise.resolve();
    equal(select.disabled, false);
    equal(select.textContent, t('access.level.ask'));
    ok(root.querySelector('[role=alert]'), 'the card keeps the delivery failure');
  } finally {
    dispose(); root.remove(); api.approvePlan = original;
  }
});

check('approve-plan: a tool-only plan is safe Markdown in the card and detail in the work log', () => {
  const plan = '1. Inspect the **parser**.\n2. Add the check.\n\n<span onclick="alert(1)">Safe text</span>';
  const root = document.createElement('div');
  document.body.append(root);
  const dispose = render(() => createComponent(PlanCard, {
    conversationId: 'conversation', turnId: 'turn', permission: { requestId: 'request', tool: 'ExitPlanMode', input: { plan } },
  }), root);
  try {
    equal(root.querySelector('.md ol li strong')?.textContent, 'parser');
    equal(root.querySelectorAll('.md li').length, 2);
    equal(getComputedStyle(root.querySelector('.plan-approval .md')!).display, 'block', 'the plan keeps the reply’s block layout');
    equal(root.querySelector('.md [onclick]'), null, 'the same Markdown sanitizer as replies protects tool input');
    equal(toolRow({ id: 'request', name: 'ExitPlanMode', input: { plan } }).detail, plan);
    equal(toolRow({ id: 'request', name: 'ExitPlanMode', input: { plan } }, true).label, t('step.showPlan'), 'never the name of the call');
  } finally { dispose(); root.remove(); }
});

check('approve-plan: the steps stand clear of the plan title above them', () => {
  const root = document.createElement('div');
  root.className = 'col';
  const reply = root.appendChild(document.createElement('div'));
  reply.className = 'ai';
  document.body.append(root);
  const dispose = render(() => createComponent(PlanCard, {
    conversationId: 'conversation', turnId: 'turn', permission: { requestId: 'request', tool: 'ExitPlanMode', input: { plan: '## Send the receipt\n\n1. Write it.\n2. Test it.' } },
  }), reply);
  try {
    const gap = root.querySelector('.md ol')!.getBoundingClientRect().top - root.querySelector('.md :is(h1, h2, h3)')!.getBoundingClientRect().bottom;
    ok(gap >= 6, `${gap}px between the title and the first step`);
  } finally { dispose(); root.remove(); }
});

check('approve-plan: mode choices share the composer chip words and one-line meanings', () => {
  const root = document.createElement('div');
  document.body.append(root);
  const dispose = render(() => [createComponent(PermissionChip, { mode: 'ask', onMode: () => {} }), createComponent(PlanCard, { conversationId: 'conversation', turnId: 'turn', permission: { requestId: 'request', tool: 'ExitPlanMode', input: { mode: 'ask' } } })], root);
  try {
    const pickers = [...root.querySelectorAll<HTMLButtonElement>('[role=combobox]')];
    const options = (picker: HTMLButtonElement) => {
      picker.click();
      const result = [...picker.parentElement!.querySelectorAll('[role=option]')].map((o) => [o.querySelector('b')?.textContent, o.querySelector('small')?.textContent]);
      picker.click();
      return result;
    };
    deepEqual(options(pickers[1]), options(pickers[0]).filter(([name]) => name !== t('access.level.plan')));
    ok(options(pickers[1]).every((o) => o[1]), 'every mode has its one-line meaning');
    equal(pickers[1].getAttribute('aria-description'), t('set.permissions.ask.line'));
  } finally { dispose(); root.remove(); }
});

check('approve-plan: a conversation that ran Accept edits before its plan is offered it again, last', () => {
  const root = document.createElement('div');
  document.body.append(root);
  const dispose = render(() => createComponent(PlanCard, {
    conversationId: 'conversation', turnId: 'turn', permission: { requestId: 'request', tool: 'ExitPlanMode', input: { mode: 'acceptEdits' } },
  }), root);
  try {
    const select = root.querySelector<HTMLButtonElement>('[role=combobox]')!;
    equal(select.textContent, t('access.level.acceptEdits'), 'the previous mode is offered');
    select.click();
    const names = () => [...root.querySelectorAll('[role=option] b')].map((b) => b.textContent);
    deepEqual(names(), (['ask', 'auto', 'dontAsk', 'acceptEdits'] as const).map((m) => t(`access.level.${m}`)));
    root.querySelector<HTMLElement>('[role=option]')!.click();
    select.click();
    equal(names().length, 4, 'and stays offered after another pick');
  } finally { dispose(); root.remove(); }
});

check('approve-plan: with no editable focus the thread focuses approval and announces it once', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  equal(document.activeElement, document.body, 'no field is being edited');
  const permission = { requestId: 'request', tool: 'ExitPlanMode', input: {} };
  const dispose = render(() => [createComponent(PlanCard, { conversationId: 'conversation', turnId: 'turn', permission, surface: 'ask' }), createComponent(PlanCard, { conversationId: 'conversation', turnId: 'turn', permission })], root);
  try {
    await Promise.resolve();
    equal(document.activeElement, root.querySelector('[data-surface=ask] .primary'));
    equal(root.querySelectorAll('[role=status][aria-live=polite]').length, 1, 'the thread announces once; its column copy stays quiet');
  } finally { dispose(); root.remove(); }
});

check('approve-plan: a plan card leaves focus on the person typing in any editable field', async () => {
  for (const tag of ['textarea', 'input', 'div']) {
    const root = document.createElement('div');
    const field = document.createElement(tag);
    if (tag === 'div') { field.contentEditable = 'true'; field.tabIndex = 0; }
    document.body.append(field, root);
    field.focus();
    const dispose = render(() => createComponent(PlanCard, {
      conversationId: 'conversation', turnId: 'turn', surface: 'ask', permission: { requestId: 'request', tool: 'ExitPlanMode', input: {} },
    }), root);
    try {
      await Promise.resolve();
      equal(document.activeElement, field, tag + ' keeps typing focus');
      ok(root.querySelector('[role=status][aria-live=polite]'), 'the plan is announced without interrupting typing');
    } finally { dispose(); root.remove(); field.remove(); }
  }
});

check('approve-plan: every language says the choice is for this conversation only and quietly names Faber starting the plan', () => {
  const lines = {
    en: ['This choice applies to this conversation only.', 'Faber started the approved plan'],
    'pt-BR': ['Essa escolha vale só para esta conversa.', 'O Faber iniciou o plano aprovado'],
    es: ['Esta elección vale solo para esta conversación.', 'Faber inició el plan aprobado'],
    fr: ['Ce choix vaut seulement pour cette conversation.', 'Faber a lancé le plan approuvé'],
    de: ['Diese Auswahl gilt nur für diese Unterhaltung.', 'Faber hat den genehmigten Plan gestartet'],
  };
  const root = document.createElement('div');
  document.body.append(root);
  const dispose = render(() => [
    createComponent(PlanCard, { conversationId: 'conversation', turnId: 'turn', permission: { requestId: 'request', tool: 'ExitPlanMode', input: {} } }),
    createComponent(Thread, { conversationId: 'conversation', options: [], from: 0, onBranch: () => {}, messages: [
      { id: 'prompt', role: 'user', text: 'Go ahead with the plan.', at: 0, wake: { why: 'wake.approvedPlan' } },
      { id: 'reply', role: 'assistant', text: 'Started the approved work.', at: 1, status: 'done' },
    ] }),
  ], root);
  try {
    for (const language of LANGUAGES) {
      useLanguage(language.code);
      equal(root.querySelector('.plan-approval .note')?.textContent, lines[language.code][0]);
      equal(root.querySelector('.by-faber')?.getAttribute('aria-label'), lines[language.code][1]);
      equal(language.messages['ask.plan.shared'], lines[language.code][0]);
      equal(language.messages['wake.approvedPlan'], lines[language.code][1]);
      ok(!root.textContent?.includes('Go ahead with the plan.'), 'the engine instruction takes no user message row');
    }
  } finally { dispose(); root.remove(); useLanguage('en'); }
});

check('approve-plan: a later permission choice refuses approval on the card and leaves Keep planning available', async () => {
  const original = api.approvePlan;
  const calls: (PermissionMode | undefined)[] = [];
  api.approvePlan = async (_id, _turn, _request, mode) => {
    calls.push(mode);
    if (mode) throw new Error('error.permission.planChanged');
  };
  const root = document.createElement('div');
  document.body.append(root);
  const dispose = render(() => createComponent(PlanCard, {
    conversationId: 'conversation', turnId: 'turn', permission: { requestId: 'request', tool: 'ExitPlanMode', input: { mode: 'dontAsk' } },
  }), root);
  try {
    const approve = root.querySelector<HTMLButtonElement>('.primary')!;
    const keep = [...root.querySelectorAll('button')].find((b) => b.textContent === t('ask.plan.keep'))!;
    approve.click();
    await Promise.resolve(); await Promise.resolve();
    equal(root.querySelector('[role=alert]')?.textContent, t('error.permission.planChanged'));
    equal(approve.disabled, true, 'the outdated card cannot submit another approval');
    equal(root.querySelector<HTMLButtonElement>('[role=combobox]')?.disabled, true);
    equal(keep.disabled, false, 'Keep planning does not change permissions');
    keep.click();
    await Promise.resolve();
    deepEqual(calls, ['dontAsk', undefined]);
  } finally { dispose(); root.remove(); api.approvePlan = original; }
});

check('approve-plan: a plan the person edits goes with the approval, one left alone does not', async () => {
  const original = api.approvePlan;
  const calls: (string | undefined)[] = [];
  api.approvePlan = async (_id, _turn, _request, _mode, plan) => { calls.push(plan); };
  const root = document.createElement('div');
  document.body.append(root);
  const dispose = render(() => createComponent(PlanCard, {
    conversationId: 'conversation', turnId: 'turn', permission: { requestId: 'request', tool: 'ExitPlanMode', input: { plan: '1. Look.', shown: true } },
  }), root);
  try {
    equal(root.querySelector('.md'), null, 'the reply already shows this plan');
    const edit = root.querySelector<HTMLButtonElement>('.plan-change')!;
    edit.click();
    const area = root.querySelector<HTMLTextAreaElement>('.plan-edit')!;
    equal(area.value, '1. Look.');
    area.value = '1. Only look.';
    area.dispatchEvent(new InputEvent('input', { bubbles: true }));
    ok(root.querySelector('.plan-yours'));
    root.querySelector<HTMLButtonElement>('.primary')!.click();
    await Promise.resolve(); await Promise.resolve();
    edit.click();
    root.querySelector<HTMLButtonElement>('.primary')!.click();
    await Promise.resolve();
    deepEqual(calls, ['1. Only look.', undefined]);
  } finally {
    dispose(); root.remove(); api.approvePlan = original;
  }
});

check('approve-plan: the two cards of one plan share the edit, which outlives the screen', async () => {
  const original = api.approvePlan;
  const calls: (string | undefined)[] = [];
  api.approvePlan = async (_id, _turn, _request, _mode, plan) => { calls.push(plan); };
  const root = document.createElement('div');
  document.body.append(root);
  const card = () => createComponent(PlanCard, {
    conversationId: 'shared', turnId: 'turn', permission: { requestId: 'request', tool: 'ExitPlanMode', input: { plan: '1. Look.' } },
  });
  let dispose = render(() => [card(), card()], root);
  try {
    root.querySelector<HTMLButtonElement>('.plan-change')!.click();
    const area = root.querySelector<HTMLTextAreaElement>('.plan-edit')!;
    area.value = '1. Only look.';
    area.dispatchEvent(new InputEvent('input', { bubbles: true }));
    deepEqual([...root.querySelectorAll<HTMLTextAreaElement>('.plan-edit')].map((a) => a.value), ['1. Only look.', '1. Only look.']);
    dispose();
    dispose = render(() => card(), root);
    equal(root.querySelector<HTMLTextAreaElement>('.plan-edit')!.value, '1. Only look.');
    root.querySelector<HTMLButtonElement>('.primary')!.click();
    await Promise.resolve(); await Promise.resolve();
    deepEqual(calls, ['1. Only look.']);
  } finally {
    dispose(); root.remove(); api.approvePlan = original;
  }
});

check('approve-plan: in a narrow column the buttons go under the access choice, and beside it when both fit', () => {
  const root = document.createElement('div');
  document.body.append(root);
  const dispose = render(() => createComponent(PlanCard, {
    conversationId: 'conversation', turnId: 'turn', permission: { requestId: 'request', tool: 'ExitPlanMode', input: { mode: 'ask', plan: '1. Inspect the parser.' } },
  }), root);
  try {
    const box = (selector: string) => root.querySelector(selector)!.getBoundingClientRect();
    for (const width of [340, 460, 560, 900]) {
      root.style.width = `${width}px`;
      const [card, mode, actions] = [box('.plan-approval'), box('.plan-mode .note'), box('.plan-actions')];
      const buttons = [...root.querySelectorAll('.plan-actions .btn')].map((b) => b.getBoundingClientRect());
      ok(buttons.every((b) => b.left >= card.left && b.right <= card.right + 1), `${width}: the buttons stay inside the card`);
      ok(mode.height < 40, `${width}: the access line is not squeezed to one word a line (${mode.height}px)`);
      equal(actions.top >= box('.plan-mode').bottom, width < 600, `${width}: beside or under`);
    }
  } finally { dispose(); root.remove(); }
});
