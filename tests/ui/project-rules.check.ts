import { createComponent } from 'solid-js';
import { render } from 'solid-js/web';
import { api } from '../../ui/api.ts';
import { openedFile, showFile } from '../../ui/fileref.ts';
import { t, useLanguage } from '../../ui/i18n.ts';
import { ProjectRulesCard } from '../../ui/ProjectRulesCard.tsx';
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
