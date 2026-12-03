import { createComponent } from 'solid-js';
import { render } from 'solid-js/web';
import { api, type ProjectSkillList } from '../../ui/api.ts';
import { ProjectMemory } from '../../ui/ProjectMemory.tsx';
import { ProjectSkills } from '../../ui/ProjectSkills.tsx';
import { t, useLanguage } from '../../ui/i18n.ts';
import { check, deepEqual, equal, ok } from './check.ts';

const LANGUAGES = ['en', 'pt-BR', 'es', 'fr', 'de'] as const;
const LONG = 'came-with-the-repository-and-carries-the-longest-name-a-skill-may';
const sample = (): ProjectSkillList => ({ cost: 7000, target: 6000, limited: true, skills: [
  { name: 'deploy', description: 'Use when shipping a release.', state: 'inUse', revision: 'a' },
  { name: LONG, description: `Use always, for everything, ${'and say so at length '.repeat(12)}`, state: 'off', revision: 'b' },
  { name: 'edited', description: 'Use when editing.', state: 'changed', revision: 'c' },
  { name: 'Not A Skill Name', description: '', state: 'refused' },
] });
const settle = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));
const mount = (width: string) => {
  const root = document.createElement('div'); root.dataset.motion = 'none'; root.style.width = width; document.body.append(root);
  const dispose = render(() => createComponent(ProjectSkills, { projectId: 'skills-project' }), root);
  return { root, close: () => { dispose(); root.remove(); useLanguage('en'); } };
};
const row = (root: HTMLElement, name: string) => {
  const found = root.querySelector<HTMLElement>(`[data-skill="${name}"]`);
  ok(found, `missing row: ${name}`);
  return found;
};
const buttons = (within: HTMLElement) => [...within.querySelectorAll<HTMLButtonElement>('button')].map((b) => b.textContent);
const button = (within: HTMLElement, key: Parameters<typeof t>[0]) => {
  const found = [...within.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === t(key));
  ok(found, `missing button: ${key}`);
  return found;
};

check('project skills: the list says what is in use and why not, and fits 720 px in every language', async () => {
  const before = api.projectSkills;
  api.projectSkills = async () => sample();
  const { root, close } = mount('720px');
  try {
    await settle();
    await document.fonts.ready;
    for (const language of LANGUAGES) {
      useLanguage(language); await settle();
      equal(root.querySelectorAll('.memory-entry').length, 4);
      for (const skill of sample().skills) {
        equal(row(root, skill.name).querySelector('.memory-flag')?.textContent, t(`skills.state.${skill.state}`));
        equal(row(root, skill.name).querySelector('.memory-flag')?.classList.contains('ask'), skill.state !== 'inUse');
      }
      equal(row(root, 'deploy').querySelector('.memory-text')?.textContent, 'Use when shipping a release.', 'the line that says when it loads');
      deepEqual(buttons(row(root, 'deploy')), [t('skills.turnOff'), t('skills.remove')]);
      deepEqual(buttons(row(root, LONG)), [t('skills.turnOn'), t('skills.remove')]);
      deepEqual(buttons(row(root, 'edited')), [t('skills.turnOn'), t('skills.remove')]);
      deepEqual(buttons(row(root, 'Not A Skill Name')), [t('skills.remove')], 'a refused folder can only be removed');
      ok(row(root, 'edited').textContent!.includes(t('skills.changedWhy')));
      ok(row(root, 'Not A Skill Name').textContent!.includes(t('skills.refusedWhy')));
      ok(!row(root, 'deploy').textContent!.includes(t('skills.changedWhy')));
      ok(root.textContent!.includes(t('skills.overTarget', { size: 7000, target: 6000 })), 'the count is shown, nothing is turned off');
      ok(root.textContent!.includes(t('skills.limited')));
      ok(root.scrollWidth <= root.clientWidth + 1, `no horizontal overflow at 720 px: ${language}`);
      for (const item of root.querySelectorAll<HTMLElement>('.memory-entry')) ok(item.scrollWidth <= item.clientWidth + 1, `${language}: ${item.dataset.skill}`);
    }
    // The longest language in the narrowest reading column.
    root.style.width = '440px'; useLanguage('de'); await settle();
    ok(root.scrollWidth <= root.clientWidth + 1, 'no horizontal overflow at 440 px in German');
  } finally { close(); api.projectSkills = before; }
});

check('project skills: an empty project and a failed read are told apart', async () => {
  const before = api.projectSkills;
  let fail = false;
  api.projectSkills = async () => { if (fail) throw 'error.skills.read'; return { skills: [], cost: 0, target: 6000, limited: false }; };
  try {
    for (const language of LANGUAGES) {
      useLanguage(language);
      fail = false;
      const empty = mount('720px'); await settle();
      ok(empty.root.textContent!.includes(t('skills.empty')));
      ok(!empty.root.textContent!.includes(t('skills.overTarget', { size: 0, target: 6000 })));
      equal(empty.root.querySelector('[role="alert"]'), null);
      empty.close(); useLanguage(language);
      fail = true;
      const failed = mount('720px'); await settle();
      equal(failed.root.querySelector('[role="alert"]')?.textContent, t('error.skills.read'));
      ok(!failed.root.textContent!.includes(t('skills.empty')), 'a read failure is not an empty list');
      failed.close();
    }
  } finally { api.projectSkills = before; useLanguage('en'); }
});

check('project skills: turning on sends the files the person saw, and removing asks twice', async () => {
  const before = { read: api.projectSkills, set: api.setProjectSkill, remove: api.removeProjectSkill };
  const calls: unknown[][] = [];
  let reads = 0;
  let refuse = '';
  api.projectSkills = async () => { reads += 1; return sample(); };
  api.setProjectSkill = async (...args) => { calls.push(['set', ...args]); if (refuse) throw refuse; };
  api.removeProjectSkill = async (...args) => { calls.push(['remove', ...args]); };
  const { root, close } = mount('720px');
  try {
    await settle();
    button(row(root, LONG), 'skills.turnOn').click(); await settle();
    deepEqual(calls, [['set', 'skills-project', LONG, true, 'b']], 'the revision of the list the person decided from');
    equal(root.querySelector('.sr-only')?.textContent, t('skills.turnedOn'));
    equal(reads, 2, 'the list is read again after an action');

    refuse = 'error.skills.changed';
    button(row(root, 'edited'), 'skills.turnOn').click(); await settle();
    equal(root.querySelector('[role="alert"]')?.textContent, t('error.skills.changed'));
    equal(root.querySelector('.sr-only')?.textContent, '');
    refuse = 'error.store.full';
    button(row(root, 'edited'), 'skills.turnOn').click(); await settle();
    equal(root.querySelector('[role="alert"]')?.textContent, t('error.skills.write'), 'a failed change is not called a failed read');
    calls.pop();
    refuse = '';
    button(row(root, 'deploy'), 'skills.turnOff').click(); await settle();
    deepEqual(calls[2], ['set', 'skills-project', 'deploy', false, 'a']);
    equal(root.querySelector('[role="alert"]'), null, 'the earlier error is gone');

    calls.length = 0;
    button(row(root, 'deploy'), 'skills.remove').click(); await settle();
    deepEqual(buttons(row(root, 'deploy')), [t('skills.turnOff'), t('skills.confirmRemove'), t('memory.cancel')]);
    button(row(root, 'deploy'), 'skills.confirmRemove').click(); await settle();
    deepEqual(calls, [], 'a double click does not confirm');
    button(row(root, 'deploy'), 'memory.cancel').click(); await settle();
    deepEqual(buttons(row(root, 'deploy')), [t('skills.turnOff'), t('skills.remove')]);
    // A held key: the press that armed Remove cannot also confirm it, however long it is held.
    const held = button(row(root, 'deploy'), 'skills.remove');
    held.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    held.click(); await settle(560);
    held.click(); await settle();
    deepEqual(calls, [], 'a held key does not confirm');
    held.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true }));
    held.click(); await settle();
    deepEqual(calls, [['remove', 'skills-project', 'deploy']]);
    equal(root.querySelector('.sr-only')?.textContent, t('skills.removed'));
  } finally { close(); api.projectSkills = before.read; api.setProjectSkill = before.set; api.removeProjectSkill = before.remove; }
});

check('project skills: the Memory fold lists them above the instruction files', async () => {
  const before = { skills: api.projectSkills, memory: api.projectMemory };
  api.projectSkills = async () => sample();
  api.projectMemory = async () => ({ incomplete: false, files: [
    { path: 'AGENTS.md', source: 'codex', revision: 'first', tooLarge: false, entries: [{ start: 0, end: 10, line: 1, text: '- A rule.' }] },
  ] });
  const root = document.createElement('div'); root.dataset.motion = 'none'; root.style.width = '720px'; document.body.append(root);
  const dispose = render(() => createComponent(ProjectMemory, { projectId: 'skills-project' }), root);
  try {
    equal(root.querySelector('[data-skill]'), null, 'nothing is read before the fold opens');
    button(root, 'memory.title').click(); await settle();
    const rows = [...root.querySelectorAll<HTMLElement>('.memory-entry')];
    equal(rows.length, 5);
    deepEqual(rows.map((item) => item.dataset.skill ?? ''), ['deploy', LONG, 'edited', 'Not A Skill Name', ''], 'skills first, then the files');
    equal(root.querySelectorAll('[role="status"].sr-only').length, 1, 'the fold keeps one status line');
    ok(root.scrollWidth <= root.clientWidth + 1);
  } finally { dispose(); root.remove(); api.projectSkills = before.skills; api.projectMemory = before.memory; }
});
