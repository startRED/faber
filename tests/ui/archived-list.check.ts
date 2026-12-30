import { createComponent, createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { api, type Area, type Summary } from '../../ui/api.ts';
import { ContextMenuHost } from '../../ui/ContextMenu.tsx';
import { closeMenu, installContextMenu } from '../../ui/contextmenu.ts';
import { t } from '../../ui/i18n.ts';
import { Sidebar } from '../../ui/Sidebar.tsx';
import { check, deepEqual, equal, ok } from './check.ts';

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

for (const area of ['chat', 'project'] as const) {
  check(`archived list: ${area} filters Active, Archived and All, and unarchives in one click`, async () => {
    installContextMenu();
    const make = (id: string, archived = false): Summary => ({ id, title: id, area, projectId: area === 'project' ? 'p' : undefined, updatedAt: 1, archived });
    const [rows, setRows] = createSignal<Summary[]>([make('live'), make('old', true), make('older', true)]);
    const original = api.archive;
    api.archive = async (id, on) => void setRows((held) => held.map((c) => c.id === id ? { ...c, archived: on } : c));
    const root = document.createElement('div');
    root.style.cssText = 'position:fixed;left:0;top:0;width:280px;height:520px';
    root.dataset.motion = 'none';
    document.body.append(root);
    const dispose = render(() => [
      createComponent(Sidebar, {
        get conversations() { return rows(); },
        projects: [{ id: 'p', name: 'Garden', path: 'X:/garden' }], vendors: [], version: 'test',
        place: { area: area as Area, projectId: area === 'project' ? 'p' : undefined }, running: [], quotas: {}, now: Date.now(),
        onNew: () => {}, onArea: () => {}, onProject: () => {}, onNewIn: () => {}, onAddProject: () => {},
        onOpen: () => {}, onRemove: () => {}, onSettings: () => {},
      }),
      createComponent(ContextMenuHost, {}),
    ], root);
    const titles = () => [...root.querySelectorAll('.crow .item > span:first-child')].map((el) => el.textContent);
    const filter = () => root.querySelector<HTMLButtonElement>('.list-view')!;
    const note = () => root.querySelector<HTMLElement>('.view-note');
    const pick = async (view: 'active' | 'archived' | 'all') => {
      filter().click();
      await settle();
      const items = [...document.querySelectorAll<HTMLButtonElement>('.cmenu:not(.leaving) [role=menuitemradio]')];
      deepEqual(items.map((el) => el.textContent), [t('side.view.active'), t('side.view.archived'), t('side.view.all')]);
      items[['active', 'archived', 'all'].indexOf(view)]!.click();
      await settle();
    };
    try {
      await settle();
      deepEqual(titles(), ['live']);
      equal(note(), null, 'Active is the start and says nothing');
      await pick('all');
      deepEqual(titles().sort(), ['live', 'old', 'older']);
      ok(filter().classList.contains('on'), 'the filter is visibly on');
      await pick('archived');
      deepEqual(titles().sort(), ['old', 'older']);
      ok(note()!.textContent!.includes(t('side.showingArchived')), 'the list says what it shows');
      ok(filter().getAttribute('aria-label')!.includes(t('side.view.archived')), 'a screen reader hears the choice');
      const way = () => root.querySelector<HTMLButtonElement>('.crow .unarchive')!;
      equal(getComputedStyle(way()).opacity, '1', 'the way back needs no hover');
      way().focus();
      way().click();
      await settle();
      equal(titles().length, 1);
      ok(document.activeElement?.closest('.crow'), 'focus goes to the row that is left');
      way().focus();
      way().click();
      await settle();
      deepEqual(titles(), []);
      equal(document.activeElement, filter(), 'with none left, focus goes to the filter');
      equal(root.querySelector('.none-archived')?.textContent, t(area === 'chat' ? 'side.noArchived' : 'side.noArchivedProjects'));
      note()!.querySelector('button')!.click();
      await settle();
      equal(titles().length, 3, 'one click back to Active');
      equal(note(), null);
    } finally {
      closeMenu();
      api.archive = original;
      dispose();
      root.remove();
    }
  });
}
