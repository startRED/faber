import { createComponent, createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { api, type UpdateStatus } from '../../ui/api.ts';
import { t, useLanguage } from '../../ui/i18n.ts';
import { en } from '../../ui/locales/en.ts';
import { Sidebar } from '../../ui/Sidebar.tsx';
import { UpdateLine, updateText } from '../../ui/UpdateStage.tsx';
import { check, equal, ok } from './check.ts';

// The update's progress (ui/UpdateStage.tsx): the sidebar's quiet line in every state.

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

/** Draws `Part` on the page for a status the test can change, and takes it away after. */
async function drawn(Part: typeof UpdateLine, first: UpdateStatus, body: (host: HTMLElement, set: (s: UpdateStatus) => void) => Promise<void>) {
  const host = document.createElement('div');
  document.body.append(host);
  const [status, set] = createSignal(first);
  const dispose = render(() => createComponent(Part, { get status() { return status(); } }), host);
  try {
    await settle();
    await body(host, set);
    await settle();
  } finally {
    dispose();
    host.remove();
  }
}

check('update: the words say a percent when the size is known, the megabytes when it is not, and Installing at the end', () => {
  equal(updateText({ phase: 'checking' }), t('update.checking'));
  equal(updateText({ phase: 'downloading' }), t('update.downloading'));
  equal(updateText({ phase: 'downloading', percent: 42 }), t('update.downloadingPercent', { percent: 42 }));
  ok(updateText({ phase: 'downloading', percent: 42 }).includes('42'), 'the percent is in the line');
  equal(updateText({ phase: 'downloading', mb: 12 }), t('update.downloadingSize', { mb: 12 }));
  ok(updateText({ phase: 'downloading', mb: 12 }).includes('12'), 'the megabytes are in the line');
  equal(updateText({ phase: 'downloading', percent: 0 }), t('update.downloadingPercent', { percent: 0 }), '0% is a percent, not "no size"');
  equal(updateText({ phase: 'installing' }), t('update.installing'));
  equal(updateText({ phase: 'ready' }), '');
  equal(updateText({ phase: 'none' }), '');
});

check('update: the sidebar line follows the download and the install, and is quiet before and after', () =>
  drawn(UpdateLine, { phase: 'none' }, async (host, set) => {
    equal(host.querySelector('.upd'), null, 'nothing when there is no update');
    set({ phase: 'checking' });
    await settle();
    equal(host.querySelector('.upd'), null, 'looking for one says nothing');
    set({ phase: 'downloading', percent: 42 });
    await settle();
    const line = host.querySelector<HTMLElement>('.upd')!;
    ok(line, 'the line is there');
    equal(line.getAttribute('role'), 'status');
    equal(line.textContent, t('update.downloadingPercent', { percent: 42 }));
    set({ phase: 'downloading', mb: 12 });
    await settle();
    equal(host.querySelector('.upd')!.textContent, t('update.downloadingSize', { mb: 12 }));
    set({ phase: 'installing' });
    await settle();
    equal(host.querySelector('.upd')!.textContent, t('update.installing'));
    set({ phase: 'ready' });
    // The line shrinks away over --dur-exit (180 ms) before it leaves the page.
    await new Promise((resolve) => setTimeout(resolve, 400));
    equal(host.querySelector('.upd'), null, 'a kept update has its own control, not this line');
  }));

check('update: "Update ready, restart" is one press, never greyed out, and says the work picks up again', () => {
  useLanguage('en');
  const host = document.createElement('div');
  document.body.append(host);
  let restarts = 0;
  const dispose = render(() => createComponent(Sidebar, {
    conversations: [], projects: [], vendors: ['codex'], version: 'test', place: { area: 'chat' }, running: [], quotas: {}, now: 0,
    onNew: () => {}, onArea: () => {}, onProject: () => {}, onNewIn: () => {}, onAddProject: () => {},
    onOpen: () => {}, onRemove: () => {}, onSettings: () => {},
    update: { phase: 'ready' }, onRestart: () => void restarts++,
  }), host);
  try {
    const button = host.querySelector<HTMLButtonElement>('.upd.act')!;
    ok(button, 'the control is there');
    equal(button.disabled, false, 'nothing greys it out: work that runs is cut and picks up again after');
    equal(button.title, en['update.readyHint']);
    equal(button.textContent, en['update.ready']);
    button.click();
    equal(restarts, 1, 'one press restarts, with no question');
  } finally { dispose(); host.remove(); }
});

/** The sidebar with the last install failed, its update status changeable by the test; `restarts` counts the presses that install. */
async function failedSidebar(first: UpdateStatus, body: (host: HTMLElement, set: (s: UpdateStatus) => void, restarts: () => number) => Promise<void>) {
  const host = document.createElement('div');
  document.body.append(host);
  const [status, set] = createSignal(first);
  let restarts = 0;
  const dispose = render(() => createComponent(Sidebar, {
    conversations: [], projects: [], vendors: ['codex'], version: '2.0.0', place: { area: 'chat' }, running: [], quotas: {}, now: 0,
    onNew: () => {}, onArea: () => {}, onProject: () => {}, onNewIn: () => {}, onAddProject: () => {},
    onOpen: () => {}, onRemove: () => {}, onSettings: () => {},
    get update() { return status(); }, onRestart: () => void restarts++,
  }), host);
  try { await settle(); await body(host, set, () => restarts); } finally { dispose(); host.remove(); }
}

const line = (host: HTMLElement) => host.querySelector<HTMLElement>('.upd.failed');
const button = (host: HTMLElement) => host.querySelector<HTMLButtonElement>('.upd.act');

check('update: a failed install says which version, why and that Faber still works, and one press tries again', () => {
  useLanguage('en');
  return failedSidebar({ phase: 'ready', failed: { version: '2.0.1', reason: 'space' } }, async (host, set, restarts) => {
    equal(line(host)?.textContent, `${t('update.failedSpace', { version: '2.0.1' })} ${t('update.failedStill', { version: '2.0.0' })}`);
    equal(host.querySelectorAll('.upd.act').length, 1, 'one control, not two');
    equal(button(host)?.textContent, en['update.restartRetry']);
    button(host)!.click();
    equal(restarts(), 1);
    set({ phase: 'installing', failed: { version: '2.0.1', reason: 'space' } });
    await new Promise((resolve) => setTimeout(resolve, 400));
    equal(line(host), null, 'the new try is on its way: the old failure is not said over it');
    set({ phase: 'ready' });
    await settle();
    equal(line(host), null);
    equal(button(host)?.textContent, en['update.ready'], 'no failure: the usual words');
  });
});

check('update: each reason a failed install can have is said in its own words', () =>
  failedSidebar({ phase: 'none' }, async (host, set) => {
    const said = new Set<string>();
    for (const reason of ['space', 'blocked', 'open', 'other'] as const) {
      set({ phase: 'ready', failed: { version: '2.0.1', reason } });
      await settle();
      said.add(line(host)!.textContent!);
    }
    equal(said.size, 4);
  }));

check('update: with nothing downloaded, Try again looks for the update and never restarts Faber by itself', async () => {
  useLanguage('en');
  const updateCheck = api.updateCheck;
  let looks = 0;
  let answer: () => Promise<UpdateStatus> = async () => { throw 'error.update.checkFailed'; };
  api.updateCheck = () => { looks++; return answer(); };
  const failed = { version: '2.0.1', reason: 'other' } as const;
  try {
    await failedSidebar({ phase: 'none', failed }, async (host, set, restarts) => {
      equal(button(host)?.textContent, en['update.failedRetry']);
      button(host)!.click();
      await settle();
      equal(looks, 1);
      ok(host.textContent!.includes(en['error.update.checkFailed']), 'a look that fails (no internet) says so');
      answer = async () => ({ phase: 'ready', failed });
      button(host)!.click();
      await settle();
      equal(looks, 2);
      ok(!host.textContent!.includes(en['error.update.checkFailed']), 'the old answer is gone');
      set({ phase: 'checking', failed });
      await settle();
      equal(button(host)?.disabled, true, 'a look is on its way');
      set({ phase: 'downloading', percent: 3, failed });
      await settle();
      equal(button(host), null, 'the download says how far it is instead');
      ok(line(host), 'and why it is downloaded again stays');
      equal(restarts(), 0);
    });
  } finally { api.updateCheck = updateCheck; }
});
