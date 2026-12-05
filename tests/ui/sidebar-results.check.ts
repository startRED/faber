import { createComponent } from 'solid-js';
import { render } from 'solid-js/web';
import type { Summary } from '../../ui/api.ts';
import { Sidebar } from '../../ui/Sidebar.tsx';
import { check, ok } from './check.ts';

check('sidebar: unfinished results and unseen completions are visible', async () => {
  const now = Date.now();
  const rows: Summary[] = [
    { id: 'failed', title: 'Failed task', area: 'project', projectId: 'p', updatedAt: now, state: 'failed' },
    { id: 'unseen', title: 'Finished task', area: 'project', projectId: 'p', updatedAt: now, ended: { at: now, kind: 'done', workMs: 1, line: 'Finished' } },
  ];
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;left:0;top:0;width:360px;height:520px';
  document.body.append(root);
  const dispose = render(() => createComponent(Sidebar, {
    conversations: rows, projects: [{ id: 'p', name: 'Garden', path: 'X:/garden' }], vendors: [], version: 'test',
    place: { area: 'project', projectId: 'p' }, running: [], quotas: {}, now,
    onNew: () => {}, onArea: () => {}, onProject: () => {}, onNewIn: () => {}, onAddProject: () => {},
    onOpen: () => {}, onRemove: () => {}, onSettings: () => {}, onError: () => {},
  }), root);
  try {
    await new Promise((resolve) => setTimeout(resolve, 30));
    const row = (title: string) => [...root.querySelectorAll('.crow')].find((item) => item.textContent?.includes(title));
    const visible = (element: Element | null | undefined) => !!element && element.getBoundingClientRect().width > 1
      && element.getBoundingClientRect().height > 1 && getComputedStyle(element).clipPath === 'none';
    ok(visible(row('Failed task')?.querySelector('.state-mark')), 'failed work has a visible result');
    ok(visible(row('Finished task')?.querySelector('.unseen')), 'an unseen completion has a visible dot');
  } finally {
    dispose();
    root.remove();
  }
});
