import { createComponent } from 'solid-js';
import { render } from 'solid-js/web';
import { api, type Project, type ProjectLimits } from '../../ui/api.ts';
import { openedFile, showFile } from '../../ui/fileref.ts';
import { t, useLanguage } from '../../ui/i18n.ts';
import { ProjectRulesCard } from '../../ui/ProjectRulesCard.tsx';
import { ProjectsSection } from '../../ui/ProjectSettings.tsx';
import { check, deepEqual, equal, ok } from './check.ts';

// The trust card (docs/product-map.md, "Project settings that run commands"): every name can be read before the yes.

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
const FILES = ['.claude/hooks', '.claude/settings.json', '../.mcp.json', 'main:.claude/settings.json'];

async function withCard(conversationId: string | undefined, body: (root: HTMLElement, calls: unknown[][]) => Promise<void>) {
  const originals = { ...api };
  useLanguage('en');
  const calls: unknown[][] = [];
  api.projectSettings = async () => ({ files: FILES, trusted: false, revision: `r-${conversationId}` });
  api.showFile = async (...args) => void calls.push(['file', ...args]);
  api.showProject = async (...args) => void calls.push(['project', ...args]);
  const root = document.createElement('div');
  document.body.append(root);
  const dispose = render(() => createComponent(ProjectRulesCard, { projectId: 'p1', conversationId, onError: () => {} }), root);
  try {
    await settle();
    await body(root, calls);
  } finally {
    dispose();
    root.remove();
    showFile(undefined);
    Object.assign(api, originals);
  }
}

const names = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('[data-action="read-project-file"]')];

check('trust card: a file opens to be read, a folder is shown, and a name outside the project is plain text', () => withCard('c1', async (root, calls) => {
  deepEqual(names(root).map((b) => b.textContent), ['.claude/hooks', '.claude/settings.json']);
  equal(root.querySelectorAll('li code').length, FILES.length, 'every name is still listed');
  equal(root.querySelector('li:last-child')!.textContent, `.claude/settings.json ${t('projectRules.main')}`, 'where a second one lies is said in words');
  names(root)[1].click();
  equal(openedFile()?.ref, '.claude/settings.json');
  names(root)[0].click();
  root.querySelector<HTMLElement>('[data-action="show-project-folder"]')!.click();
  await settle();
  deepEqual(calls, [['file', 'c1', '.claude/hooks'], ['project', 'p1']]);
}));

check('trust card: with no conversation in the project folder the folder itself can be shown', () => withCard(undefined, async (root) => {
  equal(names(root).length, 0);
  ok(root.querySelector('[data-action="show-project-folder"]'));
}));

check('trust card: it asks only for files the picked AI loads', async () => {
  const original = api.projectSettings;
  useLanguage('en');
  try {
    for (const [file, own, other] of [['../.codex', 'codex', 'claude'], ['.agents/hooks.json', 'gemini', 'codex'], ['.mcp.json', 'claude', 'gemini']]) {
      api.projectSettings = async (id, conversation) => ({ files: [file], trusted: false, revision: `${id}-${conversation}-${file}` });
      for (const [vendor, shown] of [[own, true], ['auto', true], [other, false]] as const) {
        const root = document.createElement('div');
        document.body.append(root);
        const dispose = render(() => createComponent(ProjectRulesCard, { projectId: 'p2', worksIn: 'c2', vendor, onError: () => {} }), root);
        try {
          await settle();
          equal(!!root.querySelector('.trust-note'), shown, `${file} with ${vendor}`);
        } finally {
          dispose();
          root.remove();
        }
      }
    }
  } finally {
    api.projectSettings = original;
  }
});

// The project's own rules (Settings > Projects and Git): the engine replaces the whole record, so every save carries all of it.
async function withRules(limits: ProjectLimits | undefined, body: (root: HTMLElement, sent: unknown[], refuse: (on: boolean) => void) => Promise<void>) {
  const originals = { ...api };
  useLanguage('en');
  const sent: unknown[] = [];
  let refusing = false;
  let stored = limits;
  const project: Project = { id: 'p1', name: 'Shop', path: 'C:/fixture/shop', limits };
  api.projectProof = async () => ({ commands: [], declared: [], source: 'none', confirmed: false, changed: false, setup: [] });
  api.projectGoals = async () => { throw new Error('off'); };
  api.projectLimits = async (id, next) => {
    sent.push([id, next]);
    await settle();
    if (refusing) throw 'error.store.write';
    stored = next as ProjectLimits;
    return { ...project, limits: stored };
  };
  const root = document.createElement('div');
  root.dataset.motion = 'none';
  document.body.append(root);
  const dispose = render(() => createComponent(ProjectsSection, { projects: [project] }), root);
  try {
    root.querySelector<HTMLElement>('.pset-head')!.click();
    await settle();
    await body(root, sent, (on) => { refusing = on; });
  } finally {
    dispose();
    root.remove();
    Object.assign(api, originals);
  }
}
const rule = (root: HTMLElement, name: string) => root.querySelector<HTMLInputElement>(`#pset-p1-${name}-switch`)!;
const saved = async () => { await settle(); await settle(); };

check('project rules: a switch sends the whole record, so the other rules stay', () => withRules({ maxConcurrent: 2 }, async (root, sent) => {
  equal(root.querySelector('textarea'), null, 'no box to guess sentences in');
  const publish = rule(root, 'publish');
  equal(publish.checked, false);
  ok(root.querySelector('[data-opt="pset-p1-publish"] .st-hint')?.textContent?.includes('stops the work under way'), 'what turning it on does is beside it');
  publish.click();
  await saved();
  deepEqual(sent, [['p1', { maxConcurrent: 2, requirePublishApproval: true }]]);
  equal(publish.checked, true);
  publish.click();
  await saved();
  deepEqual(sent.at(-1), ['p1', { maxConcurrent: 2 }]);
}));

check('project rules: two switches pressed at once both stay on', () => withRules(undefined, async (root, sent) => {
  rule(root, 'publish').click();
  rule(root, 'propose').click();
  await saved();
  await saved();
  deepEqual(sent.at(-1), ['p1', { requirePublishApproval: true, proposeBeforeStart: true }]);
}));

check('project rules: the numbers go from no limit to what the engine accepts, and no limit clears only its own', () => withRules({ requirePublishApproval: true, maxPendingReviews: 3 }, async (root, sent) => {
  const pick = async (name: string, value: string) => {
    root.querySelector<HTMLElement>(`#pset-p1-${name}-pick`)!.click();
    await settle();
    const menu = root.querySelector<HTMLElement>(`#pset-p1-${name}-pick-list`)!.parentElement!;
    ok(menu.offsetHeight <= innerHeight * 0.4 + 1 && menu.scrollHeight > menu.clientHeight, 'the long list scrolls in itself');
    const all = [...root.querySelectorAll<HTMLElement>(`#pset-p1-${name}-pick-list [role="option"]`)];
    all.find((o) => o.dataset.value === value)!.click();
    await saved();
    return all.map((o) => o.dataset.value);
  };
  equal(root.querySelector('#pset-p1-reviews-pick')?.textContent, '3');
  equal(root.querySelector('#pset-p1-concurrent-pick')?.textContent, t('set.projects.noLimit'));
  const concurrent = await pick('concurrent', '4');
  deepEqual([concurrent[0], concurrent[1], concurrent.at(-1), concurrent.length], ['0', '1', '16', 17]);
  deepEqual(sent.at(-1), ['p1', { requirePublishApproval: true, maxPendingReviews: 3, maxConcurrent: 4 }]);
  const reviews = await pick('reviews', '0');
  deepEqual([reviews.at(-1), reviews.length], ['20', 21]);
  deepEqual(sent.at(-1), ['p1', { requirePublishApproval: true, maxConcurrent: 4 }]);
}));

check('project rules: a refused save puts the control back and says why', () => withRules({ proposeBeforeStart: true }, async (root, sent, refuse) => {
  refuse(true);
  rule(root, 'publish').click();
  await saved();
  equal(rule(root, 'publish').checked, false);
  equal(root.querySelector('[role="alert"]')?.textContent, t('error.store.write'));
  refuse(false);
  rule(root, 'publish').click();
  await saved();
  deepEqual(sent.at(-1), ['p1', { proposeBeforeStart: true, requirePublishApproval: true }]);
  equal(root.querySelector('[role="alert"]'), null);
}));
