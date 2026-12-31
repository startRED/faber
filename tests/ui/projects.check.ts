import { createComponent, createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import themes from '../../assets/themes.json';
import { api, type Conversation, type Project, type RunningItem } from '../../ui/api.ts';
import { t, useLanguage } from '../../ui/i18n.ts';
import { ProjectsSection } from '../../ui/ProjectSettings.tsx';
import { Sidebar } from '../../ui/Sidebar.tsx';
import { ContextMenuHost } from '../../ui/ContextMenu.tsx';
import { installContextMenu } from '../../ui/contextmenu.ts';
import { Welcome } from '../../ui/Welcome.tsx';
import { keep, kept } from '../../ui/unsent.ts';
import { appWith } from './app-with.ts';
import { check, deepEqual, equal, ok } from './check.ts';

const demo: Project = { id: 'review-project', name: 'Review project', path: 'C:/fixture/review' };
const settle = (ms: number = 30) => new Promise((resolve) => setTimeout(resolve, ms));

check('project home: missing Git explains in-place work and opens the official download', async () => {
  const original = api.openLink;
  const opened: string[] = [];
  api.openLink = async (url) => { opened.push(url); };
  useLanguage('en');
  const [reason, setReason] = createSignal<'reason.git_missing'>();
  const [project, setProject] = createSignal<Project | undefined>(demo);
  const root = document.createElement('div');
  root.style.width = '720px';
  root.dataset.motion = 'none';
  document.body.append(root);
  const dispose = render(() => createComponent(Welcome, {
    recent: [], running: [], projects: [demo],
    get project() { return project(); },
    get gitReason() { return reason(); },
    onSuggest: () => {}, onOpen: () => {}, children: null,
  }), root);
  try {
    equal(root.querySelector('[data-testid="git-missing"]'), null, 'no notice while Git is available');
    setReason('reason.git_missing');
    await settle();
    const card = root.querySelector('[data-testid="git-missing"]');
    ok(card?.textContent?.includes('Git is not installed, so each conversation works in your folder.'), 'explains what keeps working');
    equal(root.querySelectorAll('[data-testid="git-missing"]').length, 1, 'one quiet card');
    equal(card?.getAttribute('role'), 'status', 'a calm notice, not an error');
    equal(card?.querySelectorAll('button').length, 1, 'one action');
    equal(card?.querySelector('button')?.textContent, 'Download Git');
    await click(card?.querySelector('button'));
    equal(opened.join('|'), 'https://git-scm.com/downloads', 'uses the existing system-browser path');
    setReason(undefined);
    await settle();
    equal(root.querySelector('[data-testid="git-missing"]'), null, 'the refreshed engine state removes the card');
    setReason('reason.git_missing');
    setProject(undefined);
    await settle();
    equal(root.querySelector('[data-testid="git-missing"]'), null, 'Chat has no Git notice');
    setProject({ ...demo, state: 'missing' });
    await settle();
    equal(root.querySelector('[data-testid="git-missing"]'), null, 'a missing folder keeps its own recovery notice');
    setProject({ ...demo, state: 'disconnected' });
    await settle();
    equal(root.querySelector('[data-testid="git-missing"]'), null, 'a disconnected drive keeps its own recovery notice');
  } finally { dispose(); root.remove(); api.openLink = original; }
});

check('project home: a separate copy is promised only for a folder that can have one', async () => {
  useLanguage('en');
  const [project, setProject] = createSignal<Project>({ ...demo, repository: true });
  const root = document.createElement('div');
  root.dataset.motion = 'none';
  document.body.append(root);
  const dispose = render(() => createComponent(Welcome, {
    recent: [], running: [], projects: [demo], get project() { return project(); }, onSuggest: () => {}, onOpen: () => {}, children: null,
  }), root);
  const said = () => [root.querySelector('.new-task .lead')?.textContent, root.querySelector('.original-line')?.textContent];
  try {
    deepEqual(said(), [t('projects.newTaskCopy'), t('projects.originalKept')]);
    setProject({ ...demo, repository: false });
    await settle();
    deepEqual(said(), [t('projects.chat.lead'), t('projects.originalDirect')], 'outside Git the AI works on the real files, and the page says so');
    setProject({ ...demo, repository: true, separateCopies: false });
    await settle();
    deepEqual(said(), [t('projects.chat.lead'), t('projects.originalDirect')], 'the same when the person turned copies off');
  } finally { dispose(); root.remove(); }
});

// A project is an agent chat, never a mission (R160): the only screens of the Projects area are its settings (here) and the
// small "Open a project" screen (tests/ui/recents.check.ts, tests/ui/grammar.check.ts).
// The checks a project declares are confirmed in Settings, Projects.
const declared = ['npm run lint', 'cargo t'];
const proofView = (confirmed: boolean, commands = declared) => ({ commands, declared, source: 'agents' as const, confirmed, changed: false, setup: ['npm ci', 'cargo fetch'] });
const click = async (el: Element | null | undefined) => { ok(el, 'the element to click is on the screen'); (el as HTMLElement).click(); await settle(); };

check('settings projects: refreshing a project keeps its open controls, draft and focus with its identity', async () => {
  const original = api.projectProof;
  api.projectProof = async () => proofView(true);
  useLanguage('en');
  const first: Project = { id: 'before-review', name: 'Before', path: 'C:/fixture/before' };
  const [projects, setProjects] = createSignal([first, { ...demo }]);
  const root = document.createElement('div');
  root.dataset.motion = 'none';
  document.body.append(root);
  const dispose = render(() => createComponent(ProjectsSection, { get projects() { return projects(); } }), root);
  try {
    await click(root.querySelector('[data-project="review-project"] .pset-head'));
    await click(root.querySelector('[data-project="review-project"] [data-testid="proof-edit"]'));
    const draft = root.querySelector<HTMLTextAreaElement>('[data-testid="proof-draft"]')!;
    draft.value = 'npm run unsent-review';
    draft.dispatchEvent(new Event('input', { bubbles: true }));
    draft.focus();
    setProjects((all) => all.map((p) => ({ ...p, name: `${p.name} refreshed`, separateCopies: false })));
    await settle();
    equal(root.querySelector('[data-testid="proof-draft"]'), draft, 'saving a project keeps the actual open editor');
    equal(document.activeElement, draft, 'refreshing project data retains keyboard focus');
    equal(draft.value, 'npm run unsent-review', 'the unsent edit stays intact');
    equal(root.querySelector<HTMLInputElement>('#pset-review-project-copies-switch')?.checked, false, 'kept controls still receive saved preference changes');
    ok(root.querySelector('[data-project="review-project"] .pset-head')?.textContent?.includes('refreshed'), 'the existing row still receives updated project data');
    setProjects((all) => all.filter((p) => p.id !== first.id));
    await settle();
    equal(root.querySelector('[data-testid="proof-draft"]'), draft, 'removing an earlier project does not move the editor to another record');
    equal(root.querySelector('[data-project="before-review"]'), null, 'removed project is released');
  } finally { dispose(); root.remove(); keep(`proof.${demo.id}`, ''); api.projectProof = original; }
});

// Settings, Projects: one closed entry per project; inside, one short line per option and the rest behind Learn more.
async function withProjectSettings(mock: () => void, run: (root: HTMLElement) => Promise<void>, projects: Project[] = [demo, { id: 'p2', name: 'Second', path: 'C:/fixture/second' }]) {
  const originals = { ...api };
  mock();
  useLanguage('en');
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;left:0;top:0;width:900px;height:700px';
  root.dataset.motion = 'none';
  for (const [key, value] of Object.entries(themes.css.base)) root.style.setProperty(`--${key}`, value);
  document.body.append(root);
  const dispose = render(() => createComponent(ProjectsSection, { projects }), root);
  try { await settle(); await run(root); }
  finally { dispose(); root.remove(); Object.assign(api, originals); }
}

check('settings projects: entries and every Learn more start closed, and closed parts are not in the page', () => {
  let reads = 0;
  return withProjectSettings(() => { api.projectProof = async () => { reads++; return proofView(false); }; }, async (root) => {
    equal(root.querySelectorAll('.pset').length, 2, 'one entry per project');
    equal(root.querySelector('.pset-body'), null, 'every entry starts closed');
    equal(reads, 2, 'each row reads its checks once, for its line in the table: one small file per project, nothing more while closed');
    ok(root.querySelector('.pset-cols') && root.querySelectorAll('.pset-head .btn').length === 2, 'the checks are a table: a header, and per project a row with Open');
    equal(root.querySelectorAll('.psets-copies .st-opt').length, 2, 'the copy switch of each project sits in Working copies, not behind its row');
    await click(root.querySelector('.pset-head'));
    const body = root.querySelector('.pset-body')!;
    ok(body.querySelector('[data-testid="pset-checks"]')?.textContent?.includes('2 checks read from AGENTS.md · not confirmed yet'), 'the checks in one line');
    ok(body.querySelector('[data-testid="proof-commands"]'), 'unconfirmed checks show their commands: Confirm never acts on a hidden list');
    const marks = [...body.querySelectorAll<HTMLButtonElement>('.st-q')];
    ok(marks.length >= 2, 'every option keeps its long text behind its "?"');
    ok(marks.every((b) => b.getAttribute('aria-expanded') === 'false'), 'all closed');
    equal(body.querySelector('.st-more'), null, 'no long text shows until asked');
    equal([...body.querySelectorAll<HTMLButtonElement>('button.more')].some((b) => b.textContent === 'View commands'), false, 'no View while the list is pending: it is already shown');
  });
});

check('settings projects: the owner edits the checks, one command per line, and confirms the edited list', () => {
  let sent: string[] = [];
  return withProjectSettings(() => {
    api.projectProof = async () => proofView(false);
    api.projectProofConfirm = async (_id, commands) => { sent = commands; return proofView(true, commands); };
  }, async (root) => {
    await click(root.querySelector('.pset-head'));
    await click(root.querySelector('[data-testid="proof-edit"]'));
    const box = root.querySelector<HTMLTextAreaElement>('[data-testid="proof-draft"]')!;
    box.value = ['cargo fmt --check', '', '  npm test  '].join(String.fromCharCode(10));
    box.dispatchEvent(new Event('input', { bubbles: true }));
    await click(root.querySelector('[data-testid="proof-save"]'));
    equal(sent.join('|'), 'cargo fmt --check|npm test', 'blank lines go and lines are trimmed');
    ok(root.querySelector('[data-testid="pset-checks"]')?.textContent?.includes('Confirmed'), 'the edited list is confirmed');
  });
});

check('settings projects: Confirm is never pressable while the list or the setup is hidden', () => {
  let proof = proofView(false);
  return withProjectSettings(() => {
    api.projectProof = async () => proof;
    api.projectProofConfirm = async (_id, commands) => { proof = proofView(true, commands); return proof; };
  }, async (root) => {
    await click(root.querySelector('.pset-head'));
    const body = root.querySelector('.pset-body')!;
    ok(body.querySelector('[data-testid="proof-confirm"]'), 'unconfirmed checks offer Confirm');
    ok(body.querySelector('[data-testid="proof-commands"]')?.textContent?.includes('npm run lint'), 'with every command on screen');
    ok(body.querySelector('[data-testid="proof-setup"]')?.textContent?.includes('npm ci'), 'and the setup that runs first');
    await click(body.querySelector('[data-testid="proof-edit"]'));
    ok(body.querySelector('[data-testid="proof-save"]'), 'editing offers Save');
    ok(body.querySelector('[data-testid="proof-setup"]')?.textContent?.includes('cargo fetch'), 'with the setup on screen beside the draft');
    await click([...body.querySelectorAll('button')].find((b) => b.textContent === 'Cancel'));
    await click(body.querySelector('[data-testid="proof-confirm"]'));
    equal(body.querySelector('[data-testid="proof-confirm"]'), null, 'confirmed: no Confirm');
    equal(body.querySelector('[data-testid="proof-commands"]'), null, 'and the calm view folds the list');
    await click([...body.querySelectorAll('button.more')].find((b) => b.textContent === 'View commands'));
    ok(body.querySelector('[data-testid="proof-commands"]'), 'View shows it again');
  });
});

check('settings projects: a refusal swaps the draft for the refreshed list and setup before Save is possible again', () => {
  let current = proofView(false);
  let sent: string[][] = [];
  return withProjectSettings(() => {
    api.projectProof = async () => current;
    api.projectProofConfirm = async (_id, commands, setup, shown) => {
      if (shown.join('|') !== current.declared.join('|')) throw 'reason.proof.declaredChanged';
      sent = [commands, setup, shown];
      return proofView(true, commands);
    };
  }, async (root) => {
    await click(root.querySelector('.pset-head'));
    await click(root.querySelector('[data-testid="proof-edit"]'));
    const box = root.querySelector<HTMLTextAreaElement>('[data-testid="proof-draft"]')!;
    box.value = 'draft A';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    current = { ...proofView(false, ['npm run evil']), declared: ['npm run evil'], setup: ['npm ci --ignore-scripts=false'] };
    await click(root.querySelector('[data-testid="proof-save"]'));
    equal(sent.length, 0, 'the refused save recorded nothing');
    equal(root.querySelector('[data-testid="proof-save"]'), null, 'Save is gone after a refusal');
    equal(root.querySelector('[data-testid="proof-draft"]'), null, 'and so is the stale draft');
    ok(root.querySelector('[data-testid="proof-commands"]')?.textContent?.includes('npm run evil'), 'the refreshed list is on screen');
    ok(root.querySelector('[data-testid="proof-setup"]')?.textContent?.includes('ignore-scripts'), 'with the refreshed setup');
    await click(root.querySelector('[data-testid="proof-edit"]'));
    equal(root.querySelector<HTMLTextAreaElement>('[data-testid="proof-draft"]')!.value, 'npm run evil', 'Edit starts again from the refreshed list');
    await click(root.querySelector('[data-testid="proof-save"]'));
    equal(sent[2].join('|'), 'npm run evil', 'what is saved is the declaration that was shown');
    equal(sent[1].join('|'), 'npm ci --ignore-scripts=false', 'with the setup that was shown');
  });
});

check('settings projects: a refusal for invalid commands that comes with a moved declaration still drops the draft', () => {
  let current = proofView(false);
  return withProjectSettings(() => {
    api.projectProof = async () => current;
    api.projectProofConfirm = async () => { throw 'reason.proof.command'; };
  }, async (root) => {
    await click(root.querySelector('.pset-head'));
    await click(root.querySelector('[data-testid="proof-edit"]'));
    const box = root.querySelector<HTMLTextAreaElement>('[data-testid="proof-draft"]')!;
    box.value = 'npm test && npm run lint';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    current = { ...proofView(false, ['npm run evil']), declared: ['npm run evil'] };
    await click(root.querySelector('[data-testid="proof-save"]'));
    equal(root.querySelector('[data-testid="proof-draft"]'), null, 'the draft is gone, whatever the error was');
    ok(root.querySelector('[data-testid="proof-commands"]')?.textContent?.includes('npm run evil'), 'the new list is on screen');
    equal(kept('proof.' + demo.id), '', 'and the stale draft is not kept for a reopen');
  });
});

check('settings projects: a folder with no Git says its conversations work right in it, as its own page does', () =>
  withProjectSettings(() => { api.projectProof = async () => proofView(false); }, async (root) => {
    const said = [...root.querySelectorAll('.psets-copies .st-opt .st-hint')].map((hint) => hint.textContent);
    deepEqual(said, [t('set.projects.copies'), t('set.projects.copiesNoGit')]);
  }, [demo, { id: 'p2', name: 'Second', path: 'C:/fixture/second', repository: false }]));

check('settings projects: the separate copies switch is on by default and turns off for this project (R201)', () => {
  let saved: unknown[] = [];
  return withProjectSettings(() => {
    api.projectProof = async () => proofView(true);
    api.projectCopies = async (...args) => { saved = args; };
  }, async (root) => {
    await click(root.querySelector('.pset-head'));
    const box = root.querySelector<HTMLInputElement>(`#pset-${demo.id}-copies-switch`)!;
    ok(box.checked, 'on by default');
    box.click();
    await settle();
    equal(JSON.stringify(saved), JSON.stringify([demo.id, false]));
    ok(!box.checked, 'the switch stays off');
  });
});

check('projects paused: the sidebar row says Paused in every language and its menu pauses and resumes', async () => {
  installContextMenu();
  const original = api.projectPause;
  const calls: unknown[][] = [];
  const [project, setProject] = createSignal<Project>({ ...demo, paused: true });
  const [running, setRunning] = createSignal<RunningItem[]>([]);
  api.projectPause = async (id, on) => { calls.push([id, on]); setProject((p) => ({ ...p, paused: on })); return project(); };
  const root = document.createElement('div');
  root.className = 'side';
  root.dataset.motion = 'none';
  root.style.cssText = 'position:fixed;left:0;top:0;width:232px;height:600px';
  for (const [key, value] of Object.entries(themes.css.base)) root.style.setProperty(`--${key}`, value);
  document.body.append(root);
  const dispose = render(() => [
    createComponent(ContextMenuHost, {}),
    createComponent(Sidebar, {
      conversations: [], get projects() { return [project()]; }, vendors: ['claude'], version: 'test', place: { area: 'project' },
      get running() { return running(); }, quotas: {}, now: 1000,
      onNew: () => {}, onArea: () => {}, onProject: () => {}, onNewIn: () => {}, onAddProject: () => {}, onOpen: () => {}, onRemove: () => {}, onSettings: () => {},
    }),
  ], root);
  const row = () => root.querySelector<HTMLElement>('.prow > .item')!;
  const menu = async (label: string) => {
    await click(root.querySelector('.prow > .more'));
    const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) => el.textContent?.includes(label));
    ok(item, `the menu offers "${label}"`);
    return item;
  };
  try {
    for (const language of ['pt-BR', 'es', 'fr', 'de', 'en'] as const) {
      useLanguage(language);
      await settle();
      const tag = row().querySelector<HTMLElement>('.paused-tag')!;
      equal(tag.textContent, t('projects.paused'), language);
      ok(tag.scrollWidth <= tag.clientWidth && tag.getBoundingClientRect().right <= root.getBoundingClientRect().right, `${language}: the whole word is on the row`);
      ok(row().querySelector('.t')!.getBoundingClientRect().width > 40, `${language}: the project's name keeps room`);
    }
    await click(await menu('Resume project'));
    deepEqual(calls, [[demo.id, false]]);
    await settle();
    equal(row().querySelector('.paused-tag'), null, 'a project that works says nothing');
    await click(await menu('Pause project'));
    deepEqual(calls.at(-1), [demo.id, true], 'with nothing at work it pauses at once');
    setProject({ ...demo });
    // A pause also cuts a reply that waits for the person's answer, for a helper or for a command still running.
    const states: Partial<RunningItem>[] = [
      { state: 'working' }, { state: 'needsYou' }, { state: 'working', waitingOn: { ids: ['c9'] } },
      { state: 'working', background: { commands: 1, agents: 0, label: 'npm run dev', since: 1 } },
    ];
    for (const state of states) {
      setRunning([{ conversationId: 'c1', projectId: demo.id, area: 'project', title: 'Work', permissions: [], ...state } as unknown as RunningItem]);
      await settle();
      (await menu('Pause project')).click();
      await settle();
      equal(calls.length, 2, `${JSON.stringify(state)}: work under way is stopped only after a second yes`);
      ok([...document.querySelectorAll('[role="menuitem"]')].some((el) => el.textContent?.includes(t('projects.pauseConfirm'))), 'and the question says so');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await settle();
    }
    setRunning([{ conversationId: 'c2', projectId: 'other', area: 'project', title: 'Elsewhere', state: 'needsYou', permissions: [] } as unknown as RunningItem]);
    await settle();
    await click(await menu('Pause project'));
    equal(calls.length, 3, 'work in another project asks nothing here');
  } finally { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); dispose(); root.remove(); api.projectPause = original; useLanguage('en'); }
});

check('projects paused: a conversation of a paused project, and a new one, offer Resume right above the message box', async () => {
  const original = { projectPause: api.projectPause, projectSettings: api.projectSettings };
  api.projectSettings = async () => ({ files: [], trusted: true, revision: 'r' });
  const messages = [{ id: 'm1', role: 'user', text: 'Hello', at: 1, status: 'done' }, { id: 'm2', role: 'assistant', text: 'Hi', at: 2, status: 'done' }];
  const talk = { id: 'c1', title: 'Talk', area: 'project', projectId: demo.id, messages, queued: [] } as unknown as Conversation;
  try {
    for (const conversation of [talk, undefined]) {
      const calls: unknown[][] = [];
      let refuse = true;
      api.projectPause = async (id, on) => { calls.push([id, on]); if (refuse) throw 'error.store.write'; return demo; };
      const app = await appWith(['claude'], conversation, {}, [{ ...demo, paused: true }]);
      try {
        const bar = app.host.querySelector<HTMLElement>('.paused-bar');
        ok(bar, `${conversation ? 'an open' : 'a new'} conversation says the project is paused`);
        ok(bar.textContent?.includes(t('projects.pausedLine')));
        ok(bar.compareDocumentPosition(app.host.querySelector('.composer')!) & Node.DOCUMENT_POSITION_FOLLOWING, 'before the message box');
        const resume = bar.querySelector('button');
        await click(resume);
        await settle();
        deepEqual(calls, [[demo.id, false]]);
        ok(app.host.querySelector('.paused-bar'), 'a refused resume leaves the line');
        ok(app.host.textContent?.includes(t('error.store.write')), 'and says why');
        refuse = false;
        const read = await api.state();
        api.state = async () => ({ ...read, projects: [demo] });
        await click(app.host.querySelector('.paused-bar button'));
        await settle();
        equal(app.host.querySelector('.paused-bar'), null, 'resumed, the line leaves');
      } finally { app.close(); }
    }
    const app = await appWith(['claude'], talk, {}, [demo]);
    try { equal(app.host.querySelector('.paused-bar'), null, 'a project that works has no line'); } finally { app.close(); }
  } finally { Object.assign(api, original); }
});

check('settings projects: a closed row says Paused and offers Open, and the line above says what is inside', () => withProjectSettings(() => {
  api.projectProof = async () => proofView(true);
}, async (root) => {
  const [first, second] = [...root.querySelectorAll<HTMLElement>('.pset-head')];
  equal(root.querySelector('#set-projects-title')?.textContent, t('set.group.yourProjects'));
  equal(first!.querySelector('.paused-tag')?.textContent, 'Paused');
  equal(second!.querySelector('.paused-tag'), null);
  equal(first!.querySelector('.btn')?.textContent, 'Open');
  await click(first);
  equal(first!.querySelector('.btn')?.textContent, 'Close');
  equal(root.querySelector('.pset-body [data-opt]')?.getAttribute('data-opt'), `pset-${demo.id}-pause`, 'the pause is the first thing inside');
}, [{ ...demo, paused: true }, { id: 'p2', name: 'Second', path: 'C:/fixture/second' }]));

check('projects recovery_320: a moved or missing project folder offers Find the folder and Remove from Faber, and an unclean exit shows one calm home note', async () => {
  useLanguage('en');
  installContextMenu();
  const missing = { id: 'p-moved', name: 'Moved repo', path: 'C:/fixture/moved', state: 'missing' as const } as Project;
  const disconnected = { id: 'p-drive', name: 'USB repo', path: 'E:/fixture/usb', state: 'disconnected' as const } as Project;
  const [unclean, setUnclean] = createSignal<{ at: number; panic: boolean } | undefined>({ at: 1000, panic: true });
  const [active, setActive] = createSignal<Project>(missing);
  const actions: string[] = [];

  const root = document.createElement('div');
  root.dataset.motion = 'none';
  for (const [key, value] of Object.entries(themes.css.base)) root.style.setProperty(`--${key}`, value);
  document.body.append(root);
  const dispose = render(
    () => [
      createComponent(ContextMenuHost, {}),
      createComponent(Sidebar, {
        conversations: [{ id: 'c1', title: 'Existing work', area: 'project', projectId: missing.id, updatedAt: 1000 }],
        projects: [missing, disconnected],
        vendors: ['claude'],
        version: '0.1.0',
        place: { area: 'project', projectId: missing.id },
        running: [],
        quotas: {},
        now: 1000,
        onNew: () => {},
        onArea: () => {},
        onProject: () => {},
        onNewIn: () => {},
        onAddProject: () => {},
        onOpen: () => {},
        onRemove: () => {},
        onSettings: () => {},
        ...({
          onFindProjectFolder: (id: string) => actions.push(`side-find:${id}`),
          onRemoveProject: (id: string) => actions.push(`side-remove:${id}`),
        } as Record<string, unknown>),
      }),
      createComponent(Welcome, {
        recent: [{ id: 'c1', title: 'Existing work', area: 'project', projectId: missing.id, updatedAt: 1000 }],
        running: [],
        projects: [missing, disconnected],
        get project() {
          return active();
        },
        onOpen: () => {},
        get children() {
          return null;
        },
        get uncleanExit() {
          return unclean();
        },
        onDismissUncleanExit: () => {
          actions.push('dismiss-crash');
          setUnclean(undefined);
        },
        onOpenLogFolder: () => actions.push('open-logs'),
        onFindProjectFolder: (id: string) => actions.push(`home-find:${id}`),
        onRemoveProject: (id: string) => actions.push(`home-remove:${id}`),
      }),
    ],
    root,
  );
  try {
    await settle();
    const sideRow = root.querySelector('[data-project-id="p-moved"] .proj-missing');
    ok(sideRow, 'the sidebar row of a missing project explains that the folder is missing');
    ok(sideRow?.textContent?.includes('C:/fixture/moved'), 'the sidebar names the missing folder');
    await click(sideRow?.querySelector('[data-action="find-folder"]'));
    await click(sideRow?.querySelector('[data-action="remove-project"]'));
    ok(document.querySelector('[role=menu]'), 'removal asks for confirmation');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    equal(actions.join('|'), 'side-find:p-moved', 'cancel keeps the project');

    const card = root.querySelector('[data-testid="project-missing"]');
    ok(card, 'the project home shows the missing-folder explanation');
    ok(card?.textContent?.includes('The folder C:/fixture/moved is missing or was moved.'), 'explains the missing folder');
    ok(card?.textContent?.includes('Find the folder'), 'offers Find the folder');
    ok(card?.textContent?.includes('Remove from Faber'), 'offers Remove from Faber');
    await click(card?.querySelector('[data-action="find-folder"]'));
    await click(card?.querySelector('[data-action="remove-project"]'));
    ok(document.querySelector('[role=menu]'), 'home removal asks for confirmation');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    equal(actions.join('|'), 'side-find:p-moved|home-find:p-moved', 'cancel keeps the project');
    await click(card?.querySelector('[data-action="remove-project"]'));
    await click(document.querySelector('[role=menuitem]'));
    await settle(550);
    await click(document.querySelector('[role=menuitem]'));
    equal(actions.join('|'), 'side-find:p-moved|home-find:p-moved|home-remove:p-moved', 'confirm removes the project');

    setActive(disconnected);
    await settle();
    ok(
      root.querySelector('[data-testid="project-missing"]')?.textContent?.includes('The drive for E:/fixture/usb is not connected right now.'),
      'a disconnected drive says the drive is not connected right now',
    );

    const crashNote = root.querySelector('[data-testid="crash-note"]');
    ok(crashNote, 'an unclean exit shows one calm home note');
    ok(crashNote?.textContent?.includes('Faber did not finish closing last time. Your conversations and projects are safe.'), 'calm crash note words');
    ok(crashNote?.textContent?.includes(new Date(1000).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' })), 'shows the localized time');
    ok(crashNote?.textContent?.includes(t('crash.notePanic')), 'says Faber had an internal error');
    setUnclean({ at: 1000, panic: false });
    await settle();
    ok(crashNote?.textContent?.includes(t('crash.noteNoPanic')), 'says when no internal error was found');
    ok(crashNote?.textContent?.includes('Open the log folder'), 'offers Open the log folder');
    await click(crashNote?.querySelector('[data-action="open-logs"]'));
    await click(crashNote?.querySelector('[data-action="dismiss-crash"]'));
    equal(root.querySelector('[data-testid="crash-note"]'), null, 'dismissing removes the calm crash note');
    equal(
      actions.join('|'),
      'side-find:p-moved|home-find:p-moved|home-remove:p-moved|open-logs|dismiss-crash',
      'every recovery action triggers its handler',
    );
  } finally {
    dispose();
    root.remove();
  }
});

check('project conversation: a copy read before git made it is read again when the engine settles it', async () => {
  const named = {
    id: 'named', area: 'project', projectId: demo.id, title: 'Named', sessions: {}, createdAt: 1, updatedAt: 1,
    copy: { path: 'C:/fixture/copy', branch: 'faber/named', root: '' },
    messages: [{ id: 'u', role: 'user', text: 'hello', at: 1 }],
  } as unknown as Conversation;
  const app = await appWith(['claude'], named, {}, [demo]);
  try {
    ok(app.host.querySelector('.working-copy'), 'the name shows while the copy is made');
    const { copy: _gone, ...inFolder } = named;
    api.open = async () => inFolder as Conversation;
    app.tell({ type: 'list' });
    await settle(80);
    equal(app.host.querySelector('.working-copy'), null, 'a folder that got no copy is not called one');
  } finally { app.close(); }
});

check('projects: a step names a file from the folder the AI works in, never by the inner name of its copy', async () => {
  useLanguage('en');
  const project = { id: 'p', name: 'bakery', path: 'C:/work/bakery' } as Project;
  const id = '28803fb9-f8bb-409a-a8e2-324dd1c34b81';
  for (const [copy, folder] of [[{ path: `C:/data/copies/${id}`, branch: 'faber/named' }, `C:\\data\\copies\\${id}`], [undefined, 'C:\\work\\bakery']] as const) {
    const talk = {
      id, title: 'Contact', area: 'project', projectId: 'p', copy,
      messages: [{ id: 'm', role: 'assistant', at: 1, status: 'streaming', text: '', tools: [{ id: 't', name: 'Read', input: { file_path: `${folder}\\contact.txt` }, ok: true }] }],
    } as unknown as Conversation;
    const app = await appWith(['claude'], talk, {}, [project]);
    try {
      const words = app.host.querySelector<HTMLElement>('.thread')!.textContent!;
      ok(words.includes('contact.txt') && !words.includes(id) && !words.includes('bakery/'), words);
    } finally { app.close(); }
  }
});
