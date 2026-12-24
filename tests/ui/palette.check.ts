import { createComponent, createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import themes from '../../src-tauri/src/themes.json';
import type { Project, Summary } from '../../ui/api.ts';
import { PALETTE_COMMANDS, Palette } from '../../ui/Palette.tsx';
import { rank } from '../../ui/palette.ts';
import { t } from '../../ui/i18n.ts';
import { keysOf } from '../../ui/keys.ts';
import { animateList, level } from '../../ui/motion.ts';
import { check, deepEqual, equal, ok } from './check.ts';

const settle = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));
/** A key press on the window; false means the page stopped the browser's own action. */
const press = (init: KeyboardEventInit, to: EventTarget = window) => to.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
const ctrlK = () => press({ key: 'k', ctrlKey: true });

const names = ['Plan the trip', 'Café menu', 'Fix the login', 'Tax papers', 'Garden notes', 'Old idea'];
const conversations: Summary[] = names.map((title, i) => ({
  id: `c${i}`, title, area: i === 2 ? 'project' : 'chat', projectId: i === 2 ? 'p1' : undefined, updatedAt: 1_000 - i,
}));
const projects: Project[] = [{ id: 'p1', name: 'Garden app', path: 'X:/garden' }];

function stage(motion = 'none') {
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;left:0;top:0;width:900px;height:600px';
  root.dataset.motion = motion;
  for (const [name, value] of Object.entries(themes.css.base)) root.style.setProperty(`--${name}`, value);
  document.body.append(root);
  return root;
}

function mount(root: HTMLElement, calls: string[], enabled: () => boolean = () => true, appMotion = false, open: () => boolean = () => false) {
  return render(
    () => {
      if (appMotion) animateList(root);
      return createComponent(Palette, {
        get enabled() { return enabled(); },
        conversations, projects,
        onOpen: (c) => calls.push(`open ${c.id}`),
        onProject: (id) => calls.push(`project ${id}`),
        onNew: () => calls.push('new'),
        onArea: (area) => calls.push(`area ${area}`),
        onCatalog: () => calls.push('catalog'),
        onSettings: (section) => calls.push(`settings ${section ?? ''}`),
        onRunning: () => calls.push('running'),
        onAddProject: () => calls.push('add'),
        needsYou: (c) => c.id === 'c1',
        sidebarOpen: true,
        onSidebar: () => calls.push('sidebar'),
        // As the app passes them: only while a conversation is open with that control on screen.
        get onBrowser() { return open() ? () => calls.push('browser') : undefined; },
        get onChanges() { return open() ? () => calls.push('changes') : undefined; },
        get onModel() { return open() ? () => calls.push('model') : undefined; },
        // Without an open conversation the same two actions ask which project.
        onProjectChanges: (id) => calls.push(`project changes ${id}`),
        onProjectTerminal: (id) => calls.push(`project terminal ${id}`),
      });
    },
    root,
  );
}

const box = () => document.querySelector<HTMLInputElement>('.pal input');
const options = () => [...document.querySelectorAll<HTMLElement>('.pal [role=option]')].map((o) => o.querySelector('.pal-t')!.textContent);
const type = (text: string) => {
  const input = box()!;
  input.value = text;
  input.dispatchEvent(new InputEvent('input', { bubbles: true }));
};

check('palette: a few letters match loosely, ignoring case and accents, with every word needed and the name before the hint', () => {
  const list = [
    { label: 'New conversation' },
    { label: 'Settings: Appearance', hint: undefined },
    { label: 'Café menu', hint: 'Chat' },
    { label: 'Fix the login', hint: 'Garden app' },
    { label: 'Garden notes', hint: 'Chat' },
  ];
  deepEqual(rank(list, '').length, 0, 'an empty search ranks nothing');
  deepEqual(rank(list, 'CAFE').map((e) => e.label), ['Café menu'], 'case and accents do not matter');
  deepEqual(rank(list, 'stg').map((e) => e.label), ['Settings: Appearance'], 'letters in order, with others between');
  deepEqual(rank(list, 'new conv').map((e) => e.label), ['New conversation'], 'every word must match');
  deepEqual(rank(list, 'new zzz').length, 0, 'a word that matches nothing rules the entry out');
  deepEqual(rank(list, 'garden').map((e) => e.label), ['Garden notes', 'Fix the login'], 'the name outranks the hint, and the hint still finds');
  equal(rank(list, 'e', 2).length, 2, 'the list is cut at the limit');
});

check('palette: Ctrl+K opens one box (actions, recent conversations, Settings pages), typing finds across areas, Enter picks, Esc gives focus back', async () => {
  const root = stage();
  const calls: string[] = [];
  const opener = document.createElement('button');
  opener.textContent = 'before';
  root.append(opener);
  const dispose = mount(root, calls);
  try {
    opener.focus();
    equal(document.querySelector('.pal-scrim'), null, 'nothing of it exists while it is closed');
    equal(ctrlK(), false, 'Ctrl K is Faber\'s');
    await settle();
    equal(document.querySelectorAll('.pal-scrim').length, 1);
    equal(document.activeElement, box(), 'the box takes focus');
    equal(document.querySelector('.pal')?.getAttribute('role'), 'dialog');
    const empty = options();
    equal(empty[0], t('side.new'), 'the actions come first, a new conversation at the top');
    deepEqual(empty.slice(0, 4), [t('side.new'), t('palette.projectChanges'), t('palette.terminal'), t('side.hide')], 'the actions that work from anywhere: with no conversation open, changes and terminal ask for a project');
    equal(empty.includes(t('run.toggle')), false, 'the rest of what the shell does waits behind ">"');
    const first = empty.indexOf(names[1]!);
    deepEqual(empty.slice(first, first + 3), [names[1], names[0], names[2]], 'then three conversations, the one waiting for the person first, the rest newest first');
    equal(empty.includes(names[3]!), false, 'and no older one');
    deepEqual(empty.slice(first + 3), [t('set.kindTheme'), t('set.subscriptions')], 'then the two pages of Settings people look for');
    deepEqual([...document.querySelectorAll('.pal-head')].map((h) => h.textContent), [t('palette.actions'), t('palette.conversations'), t('set.label')]);
    // Nothing is lost: ">" lists every command, and typing finds all the rest.
    type('>');
    const all = options();
    ok(all.includes(t('run.toggle')) && all.includes(t('palette.goArea', { area: t('area.catalog') })), '">" shows every command');
    equal(all.includes(names[0]!), false, 'and only commands');
    type('> catal');
    deepEqual(options(), [t('palette.goArea', { area: t('area.catalog') })], 'a word after ">" ranks the commands');
    type('');
    equal(document.querySelector('.pal-scrim') !== null, true, 'the box stays open');
    // One of the two "…do projeto…" actions asks which project, then does it there.
    [...document.querySelectorAll<HTMLElement>('.pal-row')].find((r) => r.querySelector('.pal-t')!.textContent === t('palette.projectChanges'))!.click();
    await settle();
    deepEqual(options(), ['Garden app'], 'the box now lists the projects');
    equal(document.querySelector('.pal-scrim') !== null, true, 'and stays open');
    press({ key: 'Enter' }, box()!);
    await settle(300);
    deepEqual(calls, ['project changes p1'], 'the project is the one the action runs in');
    calls.length = 0;
    equal(document.querySelector('.pal-scrim'), null, 'the box closes');
    ctrlK();
    await settle();
    // Typing ranks over both areas, the projects and the actions.
    type('garden');
    deepEqual(options(), ['Garden app', 'Garden notes', 'Fix the login']);
    deepEqual([...document.querySelectorAll('.pal-head')].map((h) => h.textContent), [t('area.projects'), t('palette.conversations')], 'the kinds found keep their headings, the best match first');
    type('appear');
    deepEqual(options(), [t('set.appearance'), t('set.kindTheme')]);
    type('zzzz');
    equal(options().length, 0);
    ok(document.querySelector('.pal-none'), 'a search that finds nothing says so');
    type('fix lo');
    equal(document.querySelector('.pal [aria-selected=true]')?.textContent?.startsWith('Fix the login'), true);
    equal(press({ key: 'ArrowDown' }, box()!), false);
    equal(box()!.getAttribute('aria-activedescendant'), 'pal-0', 'one result keeps the choice on it');
    type('c');
    const before = box()!.getAttribute('aria-activedescendant');
    press({ key: 'ArrowDown' }, box()!);
    ok(box()!.getAttribute('aria-activedescendant') !== before, 'the arrows move the choice');
    type('fix lo');
    press({ key: 'Enter' }, box()!);
    deepEqual(calls, ['open c2']);
    await settle(300);
    equal(document.querySelector('.pal-scrim'), null, 'picking closes it and takes it out of the page');
    equal(document.activeElement, opener, 'focus goes back to where it was');
    // An action runs the same way, and Esc closes without running anything.
    ctrlK();
    await settle();
    type('go to proj');
    press({ key: 'Enter' }, box()!);
    equal(calls[1], 'area project', 'an action runs what the sidebar button runs');
    await settle(300);
    ctrlK();
    await settle();
    let heard = 0;
    const count = (e: KeyboardEvent) => e.key === 'Escape' && heard++;
    window.addEventListener('keydown', count);
    press({ key: 'Escape' }, box()!);
    window.removeEventListener('keydown', count);
    equal(heard, 0, 'Esc stops here: it does not also close what is under the box');
    await settle(300);
    equal(document.querySelector('.pal-scrim'), null);
    equal(document.activeElement, opener);
    equal(calls.length, 2);
  } finally {
    dispose();
    root.remove();
  }
});

check('palette: Catalog uses the same browse action as the sidebar', async () => {
  const root = stage();
  const calls: string[] = [];
  const dispose = mount(root, calls);
  try {
    ctrlK(); await settle();
    type(t('area.catalog'));
    equal(options().length, 1);
    press({ key: 'Enter' }, box()!);
    deepEqual(calls, ['catalog']);
    await settle(300);
    equal(document.querySelector('.pal-scrim'), null);
  } finally { dispose(); root.remove(); }
});

check('palette: a row shows its key or where it lives, a waiting conversation is amber, and the foot names what Enter does', async () => {
  const root = stage();
  const calls: string[] = [];
  const [open, setOpen] = createSignal(false);
  const dispose = mount(root, calls, () => true, false, open);
  const row = (title: string) => [...document.querySelectorAll<HTMLElement>('.pal-row')].find((r) => r.querySelector('.pal-t')!.textContent === title);
  const hint = (title: string) => row(title)?.querySelector('.pal-hint');
  try {
    ctrlK(); await settle();
    const sheet = document.querySelector<HTMLElement>('.pal')!;
    equal(Math.round(sheet.getBoundingClientRect().width), 640, 'the sheet is 640 px wide where the window allows');
    const probe = document.createElement('i');
    probe.style.background = 'var(--s1)';
    root.append(probe);
    equal(getComputedStyle(sheet).backgroundColor, getComputedStyle(probe).backgroundColor, 'it sits on the first surface');
    probe.remove();
    equal(box()!.placeholder, t('palette.placeholder'));
    equal(Math.round(row(t('side.new'))!.getBoundingClientRect().height), 34, 'a row is 34 px high, as the board draws it');
    equal(hint(t('side.new'))?.textContent, keysOf('new'), 'an action shows the key that runs it without the box');
    equal(hint(t('side.hide'))?.textContent, keysOf('focus'));
    type('>');
    equal(hint(t('side.addProject')), null, 'an action without a key shows none');
    type('');
    equal(hint('Café menu')?.textContent, t('home.state.needs'), 'a chat names no place, only that it waits');
    ok(hint('Café menu')!.classList.contains('need'), 'a conversation that waits for the person says so in amber');
    equal(hint('Fix the login')?.textContent, 'Garden app', 'a project conversation names its project');
    equal(hint('Fix the login')!.classList.contains('need'), false);
    for (const gone of [t('site.browser'), t('changes.title'), t('palette.model')]) equal(row(gone), undefined, `${gone} is not offered without a conversation that has it`);
    const foot = () => document.querySelector('.pal-foot')!.textContent!;
    ok(foot().includes(t('palette.navigate')) && foot().includes(t('side.new')) && foot().endsWith(t('palette.modes')), 'the foot names the row Enter runs, and the one prefix');
    press({ key: 'ArrowDown' }, box()!);
    ok(foot().includes(t('palette.projectChanges')), 'and follows the choice');
    type('?');
    equal(options().length, 0, 'the keys are not searched');
    equal(document.querySelector('.pal-foot'), null, 'with nothing found there is nothing for Enter to do');
    type(t('side.hide'));
    press({ key: 'Enter' }, box()!);
    deepEqual(calls, ['sidebar']);
    await settle(300);
    // A conversation is open: its browser, its changes and the model menu are offered, with their keys.
    setOpen(true);
    ctrlK(); await settle();
    equal(hint(t('site.browser'))?.textContent, keysOf('browser'));
    equal(hint(t('changes.title'))?.textContent, keysOf('changes'));
    equal(hint(t('palette.model'))?.textContent, keysOf('model'));
    type(t('palette.model'));
    press({ key: 'Enter' }, box()!);
    deepEqual(calls, ['sidebar', 'model']);
  } finally { dispose(); root.remove(); }
});

check('palette: Ctrl+K again closes it, a click outside closes it, and Ctrl N, Ctrl B, Ctrl F wait under it', async () => {
  const root = stage();
  const dispose = mount(root, []);
  try {
    ctrlK();
    await settle();
    ok(box());
    equal(press({ key: 'n', ctrlKey: true }), false, 'the shortcut underneath is stopped');
    equal(press({ key: 'b', ctrlKey: true }), false, 'focus mode does not toggle behind the box');
    equal(press({ key: 'f', ctrlKey: true }), false, 'find waits too');
    ctrlK();
    await settle(300);
    equal(document.querySelector('.pal-scrim'), null, 'Ctrl K toggles');
    ctrlK();
    await settle();
    document.querySelector('.pal-scrim')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    await settle(300);
    equal(document.querySelector('.pal-scrim'), null, 'a click on the dimmed screen closes it');
    ctrlK();
    await settle();
    // The press that closes it must not also take the focus it gave back: a click on nothing would leave it on the page.
    // So the box still covers the page when the mouse press lands, which comes after the pointer's.
    document.querySelector('.pal-scrim')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    equal(document.querySelector<HTMLElement>('.pal-scrim')!.inert, false, 'the pointer press alone does not close it');
    const outside = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    document.querySelector('.pal-scrim')!.dispatchEvent(outside);
    equal(outside.defaultPrevented, true, 'a press on the dimmed screen does not blur the field that got focus back');
    await settle(300);
    ctrlK();
    await settle();
    const inside = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    document.querySelector('.pal')!.dispatchEvent(inside);
    equal(inside.defaultPrevented, false, 'a press inside the box is left alone, so its text can be selected');
    document.querySelector('.pal-scrim')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    await settle(300);
    ctrlK();
    await settle();
    document.querySelector('.pal')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    await settle(300);
    ok(box(), 'a click inside the box keeps it');
  } finally {
    dispose();
    root.remove();
  }
});

check('palette: it does not open while the first run, the tutorial or an update covers the screen', async () => {
  const root = stage();
  const [on, setOn] = createSignal(false);
  const dispose = mount(root, [], on);
  try {
    ctrlK();
    await settle();
    equal(document.querySelector('.pal-scrim'), null);
    setOn(true);
    ctrlK();
    await settle();
    ok(box());
    setOn(false);
    await settle(300);
    equal(document.querySelector('.pal-scrim'), null, 'it closes when something takes over');
  } finally {
    dispose();
    root.remove();
  }
});

check('palette: closing after its own exit leaves no second copy in the app motion layer', async () => {
  const root = stage('full');
  const dispose = mount(root, [], () => true, true);
  let copied = false;
  const roots = new WeakSet<ShadowRoot>();
  const watch = new MutationObserver(() => record());
  const record = () => {
    for (const host of document.querySelectorAll('.motion-exit')) {
      const shadow = host.shadowRoot;
      if (!shadow) continue;
      copied ||= !!shadow.querySelector('[data-check-palette="own-exit"]');
      if (!roots.has(shadow)) {
        roots.add(shadow);
        watch.observe(shadow, { childList: true, subtree: true });
      }
    }
  };
  try {
    await settle(300);
    equal(level(root), 'full', 'the app motion list must exercise full motion');
    ctrlK();
    await settle(320);
    const live = root.querySelector<HTMLElement>('.pal-scrim')!;
    ok(live, 'the real palette opened inside the app motion list');
    live.dataset.checkPalette = 'own-exit';
    watch.observe(document.body, { childList: true, subtree: true });
    record();
    press({ key: 'Escape' });
    ok(live.classList.contains('leaving') && live.isConnected, 'the palette plays its own exit before removal');
    for (let i = 0; live.isConnected && i < 100; i++) await settle(10);
    equal(live.isConnected, false, 'the palette finished its own exit');
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    record();
    equal(copied, false, 'a completed palette exit must not restart as a generic exit copy');
  } finally {
    watch.disconnect();
    dispose();
    root.remove();
  }
});

check('palette: it fades in without changing size, leaves with a shorter exit, and is instant in reduced motion', async () => {
  const root = stage('full');
  const dispose = mount(root, []);
  try {
    ctrlK();
    await settle(10);
    const dialog = document.querySelector<HTMLElement>('.pal')!;
    const entering = dialog.getAnimations().find((a) => (a as CSSAnimation).animationName === 'pal-in');
    ok(entering, 'the box has an entrance');
    const enter = Number(entering!.effect!.getComputedTiming().duration);
    entering!.pause();
    entering!.currentTime = 0;
    equal(getComputedStyle(dialog).opacity, '0', 'it starts invisible');
    equal(getComputedStyle(dialog).transform, 'none', 'at its full size, in its place');
    entering!.finish();
    await settle(10);
    ctrlK();
    await settle(10);
    const leaving = document.querySelector<HTMLElement>('.pal-scrim.leaving');
    ok(leaving, 'the box is still there while it leaves');
    const exit = leaving!.querySelector<HTMLElement>('.pal')!.getAnimations().find((a) => (a as CSSAnimation).animationName === 'pal-out');
    ok(exit && Number(exit.effect!.getComputedTiming().duration) < enter, 'the exit is shorter than the entrance');
    ok(leaving!.hasAttribute('inert'), 'a leaving box takes no input');
    await settle(320);
    equal(document.querySelector('.pal-scrim'), null);
    root.dataset.motion = 'reduced';
    ctrlK();
    await settle(10);
    equal(document.querySelector('.pal')!.getAnimations().length, 0, 'reduced motion shows it at once');
  } finally {
    dispose();
    root.remove();
  }
});

check('palette: Tab stays in the box without reaching the shell, and an open right-click menu owns Enter and the arrows', async () => {
  const root = stage();
  const calls: string[] = [];
  const dispose = mount(root, calls);
  try {
    ctrlK();
    await settle();
    let heard = 0;
    const count = (e: KeyboardEvent) => e.key === 'Tab' && heard++;
    window.addEventListener('keydown', count);
    equal(press({ key: 'Tab' }, box()!), false, 'Tab does not leave the box');
    window.removeEventListener('keydown', count);
    equal(heard, 0, 'and the shell\'s own focus trap never hears it');
    equal(document.activeElement, box());
    type('fix lo');
    const menu = document.createElement('div');
    menu.className = 'cmenu';
    document.body.append(menu);
    equal(press({ key: 'Enter' }, box()!), true, 'Enter belongs to the menu while it is open');
    menu.remove();
    deepEqual(calls, []);
    press({ key: 'Enter' }, box()!);
    deepEqual(calls, ['open c2'], 'and to the box again once it closes');
  } finally {
    dispose();
    root.remove();
  }
});

check('palette: the composer footer opens the box in command mode: the ">" prefix, and only commands are listed', async () => {
  const root = stage();
  const calls: string[] = [];
  const dispose = mount(root, calls);
  try {
    document.dispatchEvent(new CustomEvent(PALETTE_COMMANDS));
    await settle();
    ok(document.querySelector('.pal'), 'the event opens the palette');
    equal(box()!.value, '>', 'the box starts in command mode');
    ok(options().length > 0, 'command mode lists commands');
    deepEqual(options().filter((title) => names.includes(title!)), [], 'command mode lists no conversations');
  } finally {
    dispose();
    root.remove();
  }
});
