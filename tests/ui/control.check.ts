import { createComponent, createSignal, mergeProps } from 'solid-js';
import { render } from 'solid-js/web';
import { api, type Message, type PermissionMode, type Project, type QueuedTurn } from '../../ui/api.ts';
import { Composer } from '../../ui/Composer.tsx';
import { t, useLanguage } from '../../ui/i18n.ts';
import { ProjectsSection } from '../../ui/ProjectSettings.tsx';
import { Thread } from '../../ui/Thread.tsx';
import { check, deepEqual, equal, ok } from './check.ts';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const named = (host: ParentNode, label: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.getAttribute('aria-label') === label || b.textContent?.trim() === label);

function composer(more: Record<string, unknown> = {}) {
  useLanguage('en');
  const host = document.createElement('div');
  document.body.append(host);
  let stops = 0;
  const [helpers, setHelpers] = createSignal(0);
  // `more` keeps its getters: a spread would read them once.
  const dispose = render(() => createComponent(Composer, mergeProps({
    vendors: [], options: [], choice: { vendor: 'auto' }, busy: true, placeholder: '', get helpers() { return helpers(); },
    onChoice: () => {}, onSend: () => {}, onStop: () => stops++, onWarm: () => {}, onPause: () => {},
  }, more) as never), host);
  const box = host.querySelector('textarea')!;
  const esc = () => {
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    box.dispatchEvent(event);
    return event;
  };
  return { host, box, esc, setHelpers, stops: () => stops, close: () => { dispose(); host.remove(); } };
}

check('control: Esc in the message box stops the reply, asks first with helpers at work and does nothing at rest', async () => {
  const c = composer();
  try {
    ok(c.esc().defaultPrevented, 'the key is taken, so nothing behind the box closes too');
    equal(c.stops(), 1);
    c.setHelpers(2);
    c.esc();
    await settle();
    equal(c.stops(), 1, 'helpers would stop too, so it asks');
    ok(named(c.host, t('composer.stopAll')), 'the question is on screen');
  } finally { c.close(); }
  const rest = composer({ busy: false });
  try {
    equal(rest.esc().defaultPrevented, false);
    equal(rest.stops(), 0);
  } finally { rest.close(); }
});

check('control: what is always allowed is listed beside the access chip and each can be taken back', async () => {
  const [always, setAlways] = createSignal<string[]>([]);
  const gone: string[] = [];
  const c = composer({ mode: 'ask' as PermissionMode, onMode: () => {}, onSettings: () => {}, get always() { return always(); }, onForget: (tool: string) => { gone.push(tool); setAlways((all) => all.filter((t) => t !== tool)); } });
  try {
    equal(c.host.querySelector('.always'), null, 'nothing allowed, nothing shown');
    setAlways(['Bash', 'Edit']);
    const chip = c.host.querySelector<HTMLButtonElement>('.always > button')!;
    equal(chip.textContent?.trim(), t('access.always', { n: 2 }));
    chip.click();
    named(c.host, t('access.alwaysForgetLabel', { tool: 'Bash' }))!.click();
    await settle();
    deepEqual(gone, ['Bash']);
    deepEqual([...c.host.querySelectorAll('.always-list code')].map((el) => el.textContent), ['Edit'], 'the list stays open with what is left');
  } finally { c.close(); }
});

check('control: a queued message can interrupt the reply and go next, in that order', async () => {
  const before = api.sendQueued;
  const calls: string[] = [];
  api.sendQueued = async (id, turn, cut) => { calls.push(`${cut ? 'cut in' : 'send'} ${id} ${turn}`); };
  useLanguage('en');
  const host = document.createElement('div');
  document.body.append(host);
  const queued: QueuedTurn[] = [{ id: 'q1', at: 1, text: 'Do this first', choice: { vendor: 'claude' } }];
  const [messages, setMessages] = createSignal<Message[]>([]);
  const [busy, setBusy] = createSignal(true);
  const dispose = render(() => createComponent(Thread, { conversationId: 'c', get messages() { return messages(); }, queued, get busy() { return busy(); }, from: 0, options: [], onBranch: () => {} }), host);
  try {
    equal(named(host, t('queue.sendNowLabel')), undefined, 'a reply at work offers the interrupting one instead');
    named(host, t('queue.cutInLabel'))!.click();
    await settle();
    equal(calls.length, 1);
    setBusy(false);
    setMessages([{ id: 'a', role: 'assistant', text: 'On it.', at: 1, status: 'streaming', tools: [{ id: 'h', name: 'Helper', input: {} }] }]);
    await settle();
    named(host, t('queue.cutInLabel'))!.click();
    await settle();
    ok(named(host, t('queue.sendNowLabel')), 'a reply being written can also take it');
    equal(calls.length, 1, 'it ends the helper too, so it asks first');
    [...host.querySelectorAll('button')].find((el) => el.textContent === t('composer.keepWorking'))!.click();
    await settle();
    deepEqual(calls, ['cut in c q1']);
  } finally { dispose(); host.remove(); api.sendQueued = before; }
});

check('control: a project keeps a model and access of its own for new conversations, and off follows Settings again', async () => {
  const before = { ...api };
  const saved: unknown[] = [];
  let refuse = false;
  api.projectProof = async () => ({ commands: [], declared: [], source: 'none', confirmed: false, changed: false, setup: [] });
  api.projectGoals = async () => { throw new Error('off'); };
  api.projectStarts = async (id, starts) => { if (refuse) throw { key: 'error.store.write' }; saved.push([id, starts]); };
  useLanguage('en');
  const host = document.createElement('div');
  host.dataset.motion = 'none';
  document.body.append(host);
  const project: Project = { id: 'p1', name: 'Shop', path: 'C:/fixture/shop' };
  const dispose = render(() => createComponent(ProjectsSection, { projects: [project], starts: { options: [], choice: { vendor: 'auto' }, access: 'ask' } }), host);
  try {
    host.querySelector<HTMLButtonElement>('.pset-head')!.click();
    await settle();
    const own = host.querySelector<HTMLInputElement>('#pset-p1-starts-switch')!;
    equal(own.checked, false);
    equal(host.querySelector('[data-opt="pset-p1-starts-model"]'), null);
    own.click();
    await settle();
    deepEqual(saved, [['p1', { choice: { vendor: 'auto' }, access: 'ask' }]], 'it starts from what Settings says');
    ok(host.querySelector('[data-opt="pset-p1-starts-access"]') ?? host.querySelector('#pset-p1-starts-access-pick'), 'the two choices appear');
    refuse = true;
    own.click();
    await settle();
    equal(own.checked, true, 'a refused save keeps it as it was');
    refuse = false;
    own.click();
    await settle();
    deepEqual(saved.at(-1), ['p1', undefined]);
  } finally { dispose(); host.remove(); Object.assign(api, before); }
});
