import { createComponent, createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { api, type AnswerChangePatch, type AnswerChanges, type FileChange } from '../../ui/api.ts';
import { Changes, type CommitSetup } from '../../ui/Changes.tsx';
import { PAGE_PICK, type PagePick } from '../../ui/Composer.tsx';
import { t, useLanguage } from '../../ui/i18n.ts';
import { check, deepEqual, equal, ok } from './check.ts';

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
const files: FileChange[] = [
  { path: 'src/a.ts', added: 4, removed: 1, binary: false, status: 'modified' },
  { path: 'src/b.ts', added: 6, removed: 0, binary: false, status: 'added' },
  { path: 'src/old.ts', added: 2, removed: 2, binary: false, status: 'modified' },
];
const patch = [
  '@@ -41,2 +41,3 @@ function Login()',
  ' keep',
  '-old button',
  '+new button',
  '+second line',
  '@@ -90 +91 @@',
  '-gone',
  '+there',
].join('\n') + '\n';

// The box keeps what was typed for a conversation, so each mount is a conversation of its own unless a check says otherwise.
let conversations = 0;
type Spies = { saved: Parameters<typeof api.commitLocal>[]; asked: string[][]; onSaved: number };
/** Mounts the Changes pane with the commit calls replaced; `restore` puts the real ones back. */
async function mount(options: { id?: string; follow?: () => string; open?: string[]; readFails?: boolean; emptyAfterSave?: boolean; draft?: () => Promise<string>; save?: () => Promise<{ commit: string; files: number }>; commit?: Partial<CommitSetup>; files?: FileChange[]; github?: boolean | Promise<boolean>; waiting?: () => { branch: string; commits: number } | null; bring?: () => Promise<{ branch: string; commits: number }>; onSend?: () => void } = {}) {
  useLanguage('en');
  const id = options.id ?? `conv-${++conversations}`;
  const before = { commitFiles: api.commitFiles, commitMessage: api.commitMessage, commitLocal: api.commitLocal, changePatch: api.changePatch, answerChanges: api.answerChanges, answerChangePatch: api.answerChangePatch, commitGitHub: api.commitGitHub, commitWaiting: api.commitWaiting, commitBring: api.commitBring };
  api.commitWaiting = async () => options.waiting?.() ?? null;
  api.commitBring = async () => options.bring!();
  api.commitGitHub = async () => options.github ?? true;
  const spies: Spies = { saved: [], asked: [], onSaved: 0 };
  api.commitFiles = async () => (options.readFails ? Promise.reject({ key: 'error.commit.failed', detail: 'git went away' }) : options.open ?? ['src/a.ts', 'src/b.ts']);
  const [list, setList] = createSignal(options.files ?? files);
  api.commitMessage = async (_id, paths) => { spies.asked.push(paths); return options.draft ? options.draft() : 'feat(login): new button\n\nSwaps the button.'; };
  api.commitLocal = async (...call) => { spies.saved.push(call); return options.save ? options.save() : { commit: 'abc1234', files: call[1].length }; };
  api.changePatch = async () => ({ text: patch, tooLarge: false, binary: false });
  const host = document.createElement('div');
  host.dataset.motion = 'none';
  document.body.append(host);
  const commit: CommitSetup = { base: 'refs/heads/develop', message: 'm1', branch: 'faber/login', onSaved: () => { spies.onSaved++; if (options.emptyAfterSave) setList([]); }, ...options.commit };
  const dispose = render(() => createComponent(Changes, { get id() { return options.follow?.() ?? id; }, get files() { return list(); }, loading: false, onClose: () => {}, commit, onSend: options.onSend }), host);
  await settle();
  return { id, host, spies, restore: () => { dispose(); host.remove(); Object.assign(api, before); } };
}
const ticks = (host: HTMLElement) => [...host.querySelectorAll<HTMLInputElement>('input.change-tick')];
const type = (field: HTMLInputElement | HTMLTextAreaElement, text: string) => { field.value = text; field.dispatchEvent(new Event('input', { bubbles: true })); };
const ctrlEnter = (el: HTMLElement) => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }));

check('commit from changes: without GitHub, saved work is brought into the project’s folder from here', async () => {
  let left: { branch: string; commits: number } | null = { branch: 'main', commits: 2 };
  let refuse = true;
  const bring = async () => { if (refuse) return Promise.reject({ key: 'error.bring.conflict', detail: 'src/a.ts' }); left = null; return { branch: 'main', commits: 2 }; };
  const { host, spies, restore } = await mount({ open: [], github: false, onSend: () => {}, waiting: () => left, bring });
  try {
    const button = () => host.querySelector<HTMLButtonElement>('.commit-bring .btn');
    equal(button()?.textContent, t('commit.bring'));
    ok(host.querySelector('.commit-bring')!.textContent!.includes(t('commit.waiting', { n: 2, branch: 'main' })));
    button()!.click();
    await settle();
    ok(host.querySelector('.commit-bring [role="alert"]')!.textContent!.includes('src/a.ts'), 'a refusal names the files and the button stays');
    ok(!button()!.disabled);
    refuse = false;
    button()!.click();
    await settle();
    equal(button(), null, 'nothing is left to bring');
    equal(host.querySelector('.commit-saved')?.textContent, t('commit.brought', { branch: 'main' }));
    equal(spies.onSaved, 1);
  } finally { restore(); }
  for (const never of [{ open: [], github: true }, { open: ['src/a.ts'], github: false }, { open: [], github: false, readFails: true }]) {
    const other = await mount({ ...never, onSend: () => {}, waiting: () => ({ branch: 'main', commits: 1 }) });
    try { equal(other.host.querySelector('.commit-bring'), null, JSON.stringify(never)); }
    finally { other.restore(); }
  }
});

check('commit from changes: the tick boxes decide what is saved, the totals follow, and the saved commit names exactly those files', async () => {
  const { id, host, spies, restore } = await mount();
  try {
    const boxes = ticks(host);
    deepEqual(boxes.map((box) => box.getAttribute('aria-label')), [t('changes.include', { path: 'src/a.ts' }), t('changes.include', { path: 'src/b.ts' })], 'a real check box with the file name, only for files a commit can take');
    ok(boxes.every((box) => box.checked), 'every changed file starts included');
    equal(host.querySelector('.change-row[title="src/old.ts"]')?.parentElement?.querySelector('input'), null, 'a file already saved in a commit has no box');
    const included = () => host.querySelector('.change-included')!.textContent!;
    ok(included().includes(t('changes.included', { n: 2 })) && included().includes('+10'), included());
    boxes[0]!.click();
    await settle();
    ok(host.querySelector('.change-included')!.textContent!.includes(t('changes.included', { n: 1 })), 'unticking a file takes it off the count and the totals');
    ok(host.querySelector('.change-included')!.textContent!.includes('+6') && !host.querySelector('.change-included')!.textContent!.includes('+10'));
    deepEqual(spies.asked, [['src/a.ts', 'src/b.ts']], 'the draft is asked once, when the box shows, for the files ticked then; unticking does not ask again');
    const [subject, body] = [host.querySelector<HTMLInputElement>('.commit-box input')!, host.querySelector<HTMLTextAreaElement>('.commit-box textarea')!];
    equal(subject.value, 'feat(login): new button');
    equal(body.value, 'Swaps the button.');
    ok(host.querySelector('.commit-ai'), 'the draft says the AI wrote it');
    type(subject, 'feat(login): edited title');
    await settle();
    equal(host.querySelector('.commit-ai'), null, 'the tag goes once the person edits it');
    ok(host.querySelector('.commit-actions')!.textContent!.includes(t('commit.local', { n: 1 })) && host.querySelector('.commit-actions')!.textContent!.includes(t('commit.onlyHere')));
    ctrlEnter(subject);
    await settle();
    deepEqual(spies.saved, [[id, ['src/b.ts'], 'feat(login): edited title\n\nSwaps the button.']], 'Ctrl+Enter saves exactly the ticked files with the edited message');
    equal(spies.onSaved, 1, 'the file list is read again');
    equal(host.querySelector<HTMLInputElement>('.commit-box input')!.value, '', 'the message clears once saved');
    ok(host.querySelector('.commit-saved')!.textContent!.includes('abc1234'), 'and says what was saved');
  } finally { restore(); }
});

check('commit from changes: a file the comparison does not list but a commit would take is on the list, with its box', async () => {
  // Saved in an earlier commit and put back by hand since: the same as the base, and still a change to save.
  const { id, host, spies, restore } = await mount({ open: ['src/a.ts', 'src/back.ts'] });
  try {
    deepEqual(ticks(host).map((box) => box.getAttribute('aria-label')), [t('changes.include', { path: 'src/a.ts' }), t('changes.include', { path: 'src/back.ts' })]);
    ticks(host)[1]!.click();
    await settle();
    ctrlEnter(host.querySelector<HTMLInputElement>('.commit-box input')!);
    await settle();
    deepEqual(spies.saved.map((call) => [call[0], call[1]]), [[id, ['src/a.ts']]]);
  } finally { restore(); }
});

check('commit from changes: with no AI the box is empty and says so, and nothing saves until the person writes a title', async () => {
  const { host, spies, restore } = await mount({ draft: () => Promise.reject({ key: 'error.commit.noAi' }) });
  try {
    ok(host.textContent!.includes(t('commit.noAi')), 'says no AI can write it');
    const save = [...host.querySelectorAll<HTMLButtonElement>('.commit-actions button')].find((b) => b.textContent === t('commit.save'))!;
    ok(save.disabled, 'an empty title cannot be saved');
    type(host.querySelector<HTMLInputElement>('.commit-box input')!, 'fix: by hand');
    await settle();
    ok(!save.disabled);
    save.click();
    await settle();
    deepEqual(spies.saved.map((call) => call[2]), ['fix: by hand']);
  } finally { restore(); }
});

check('commit from changes: a message typed only in the larger field is a message too', async () => {
  const { host, spies, restore } = await mount({ draft: () => Promise.reject({ key: 'error.commit.noAi' }) });
  try {
    const save = [...host.querySelectorAll<HTMLButtonElement>('.commit-actions button')].find((b) => b.textContent === t('commit.save'))!;
    ok(save.disabled, 'no words, nothing to save');
    type(host.querySelector<HTMLTextAreaElement>('.commit-box textarea')!, '  Close the menu on Escape\n\nIt stayed open.  ');
    await settle();
    ok(!save.disabled, 'words in either field can be saved');
    save.click();
    await settle();
    deepEqual(spies.saved.map((call) => call[2]), ['Close the menu on Escape\n\nIt stayed open.'], 'its first line is the title');
  } finally { restore(); }
});

check('commit from changes: a refused save keeps the box and the words, and says why in the person\'s words', async () => {
  const { host, spies, restore } = await mount({ save: () => Promise.reject({ key: 'error.commit.failed', detail: 'lint says no' }) });
  try {
    const subject = host.querySelector<HTMLInputElement>('.commit-box input')!;
    ctrlEnter(subject);
    await settle();
    const alert = host.querySelector('.commit-error')!;
    equal(alert.getAttribute('role'), 'alert');
    ok(alert.textContent!.includes('lint says no'), 'git or the hook\'s own words come through');
    equal(subject.value, 'feat(login): new button', 'the person\'s words stay');
    equal(spies.onSaved, 0, 'nothing was saved, so the list is not read again');
    ok(host.querySelector('.commit-box'), 'the box stays open to try again');
  } finally { restore(); }
});

check('commit from changes: "this request" and "everything since" are a radio group that only changes what is shown, never what is ticked', async () => {
  const { host, restore } = await mount({ commit: { base: 'refs/heads/develop' } });
  const answer: AnswerChanges = { files: [files[0]!], total: 1, coverage: { saved: 1, skipped: 0, unavailable: false, incomplete: false }, sealed: true, shared: false };
  const reads: string[] = [];
  const earlier = { answerChanges: api.answerChanges, answerChangePatch: api.answerChangePatch };
  api.answerChanges = async (_id, message) => { reads.push(message); return answer; };
  api.answerChangePatch = async (): Promise<AnswerChangePatch> => ({ lines: ['@@ -1 +1 @@', '-before', '+after'], total: 3, binary: false, tooLarge: false });
  try {
    const radios = [...host.querySelectorAll<HTMLInputElement>('.change-compare input[type="radio"]')];
    equal(radios.length, 2);
    equal(host.querySelector('.change-compare legend')!.textContent, t('changes.compare'));
    deepEqual(radios.map((r) => r.parentElement!.textContent!.trim()), [t('changes.thisRequest'), t('changes.sinceBase', { base: 'develop' })], 'the base\'s real name is in the label');
    ok(host.textContent!.includes(t('changes.compareNote')));
    ok(radios[1]!.checked && new Set(radios.map((r) => r.name)).size === 1, 'one group, "everything" selected first');
    ticks(host)[1]!.click();
    await settle();
    radios[0]!.click();
    await settle();
    deepEqual(reads, ['m1'], 'the last reply\'s changes are read, once');
    deepEqual([...host.querySelectorAll('.change-row')].map((row) => (row as HTMLElement).title), ['src/a.ts'], 'the list is the request\'s files');
    ok(host.querySelector('.patch-line.add')!.textContent!.includes('after'), 'and the diff is the saved one');
    // The same group, read again: a comparison change keeps its buttons (only the diff is drawn again).
    const again = [...host.querySelectorAll<HTMLInputElement>('.change-compare input[type="radio"]')];
    ok(again[0] === radios[0] && again[1] === radios[1], 'the comparison buttons are the same ones after a change');
    again[1]!.click();
    await settle();
    equal(host.querySelectorAll('.change-row').length, 3);
    deepEqual(ticks(host).map((box) => box.checked), [true, false], 'the ticks did not move with the view');
  } finally { restore(); Object.assign(api, earlier); }
});

check('commit from changes: each changed block has its line range and "Comment on this block", which hands the block to the message field', async () => {
  const { id, host, restore } = await mount();
  const picks: PagePick[] = [];
  let take = false;
  const listen = (event: Event) => { const detail = (event as CustomEvent<PagePick>).detail; picks.push(detail); detail.taken = take; };
  document.addEventListener(PAGE_PICK, listen);
  try {
    const bars = [...host.querySelectorAll('.patch-line.hunk')];
    equal(bars.length, 2);
    ok(bars[0]!.textContent!.startsWith(`${t('file.lines', { from: 41, to: 43 })} · function Login()`), bars[0]!.textContent!);
    ok(bars[1]!.textContent!.startsWith(t('file.line', { line: 91 })), 'a one-line block says "Line 91"');
    const buttons = [...host.querySelectorAll<HTMLButtonElement>('.patch-comment')];
    equal(buttons.length, 2);
    equal(buttons[0]!.textContent, t('changes.comment'));
    equal(buttons[0]!.getAttribute('aria-label'), `${t('changes.comment')}: ${t('file.lines', { from: 41, to: 43 })}`, 'a screen reader hears which block');
    buttons[0]!.click();
    await settle();
    equal(picks.length, 1);
    equal(picks[0]!.conversationId, id);
    ok(picks[0]!.block.includes('src/a.ts') && picks[0]!.block.includes('```diff') && picks[0]!.block.includes('+new button'), 'the block carries its file, its lines and its diff');
    ok(!picks[0]!.block.includes('+there'), 'and not the next block');
    ok(host.textContent!.includes(t('changes.commentNone')), 'a message field that did not take it is said, not hidden');
    take = true;
    buttons[1]!.click();
    await settle();
    ok(picks[1]!.block.includes('+there') && !picks[1]!.block.includes('+new button'));
    ok(host.textContent!.includes(t('changes.commentAdded')));
  } finally { document.removeEventListener(PAGE_PICK, listen); restore(); }
});

check('commit from changes: the saved line stays when the save empties the list, and a failed read is shown, never "nothing to commit"', async () => {
  const saved = await mount({ emptyAfterSave: true });
  try {
    ctrlEnter(saved.host.querySelector<HTMLInputElement>('.commit-box input')!);
    await settle();
    equal(saved.host.querySelector('.commit-box'), null, 'the box goes with the list');
    ok(saved.host.querySelector('.commit-saved')!.textContent!.includes('abc1234'), 'but the person still reads what was saved');
  } finally { saved.restore(); }
  const failed = await mount({ readFails: true });
  try {
    const alert = failed.host.querySelector('.commit-error')!;
    ok(alert.textContent!.includes(t('commit.readFailed')), 'the failed read is said');
    ok(!failed.host.textContent!.includes(t('changes.nothingToCommit')), 'and is not shown as nothing to commit');
    equal(failed.host.querySelector('.change-group'), null, 'nor are the files listed as already saved');
    equal(failed.host.querySelector('.commit-box'), null, 'there is nothing to write');
  } finally { failed.restore(); }
});

const field = (host: HTMLElement) => host.querySelector<HTMLInputElement>('.commit-box input')!;
const checked = (host: HTMLElement) => ticks(host).map((box) => box.checked);

check('commit from changes: leaving the tab keeps the typed message and the unticked files, and asks the AI no second time', async () => {
  const first = await mount();
  try {
    type(field(first.host), 'my own title');
    ticks(first.host)[0]!.click();
    await settle();
  } finally { first.restore(); }
  const back = await mount({ id: first.id });
  try {
    equal(field(back.host).value, 'my own title', 'the message stays');
    equal(back.host.querySelector<HTMLTextAreaElement>('.commit-box textarea')!.value, 'Swaps the button.');
    deepEqual(checked(back.host), [false, true], 'a file left out on purpose stays out');
    equal(first.spies.asked.length + back.spies.asked.length, 1, 'the message was asked of the AI once');
    equal(back.host.querySelector('.commit-ai'), null, 'edited words are still the person\'s');
  } finally { back.restore(); }
  const other = await mount();
  try {
    equal(field(other.host).value, 'feat(login): new button', 'another conversation starts clean');
    deepEqual(checked(other.host), [true, true]);
  } finally { other.restore(); }
});

check('commit from changes: an untouched draft comes back with its tag, and is written again only when the files changed', async () => {
  const first = await mount();
  first.restore();
  const same = await mount({ id: first.id });
  try {
    equal(field(same.host).value, 'feat(login): new button');
    ok(same.host.querySelector('.commit-ai'), 'still says the AI wrote it');
    equal(same.spies.asked.length, 0, 'the same files, the same draft');
    [...same.host.querySelectorAll<HTMLButtonElement>('.commit-head button')][0]!.click();
    await settle();
    equal(same.spies.asked.length, 1, '"Write again" still asks');
    ticks(same.host)[0]!.click();
    await settle();
  } finally { same.restore(); }
  const more = await mount({ id: first.id, open: ['src/a.ts', 'src/b.ts', 'src/old.ts'], draft: async () => 'feat: three files' });
  try {
    deepEqual(checked(more.host), [false, true, true], 'a file that appears later starts ticked');
    deepEqual(more.spies.asked, [['src/b.ts', 'src/old.ts']], 'the files changed, so the AI\'s own draft is written again');
    equal(field(more.host).value, 'feat: three files');
  } finally { more.restore(); }
  const gone = await mount({ id: first.id, open: ['src/b.ts'] });
  gone.restore();
  const again = await mount({ id: first.id });
  try {
    deepEqual(checked(again.host), [true, true], 'a path that left the list is forgotten');
  } finally { again.restore(); }
});

check('commit from changes: an untouched draft is written again when the AI changed the same files since, and typed words never are', async () => {
  const first = await mount();
  first.restore();
  // A new reply, same files: the old draft tells only the old change, so it is not offered while the new one is written.
  let answer!: (text: string) => void;
  const replied = await mount({ id: first.id, commit: { message: 'm2' }, draft: () => new Promise((resolve) => { answer = resolve; }) });
  try {
    deepEqual(replied.spies.asked, [['src/a.ts', 'src/b.ts']], 'the AI replied since the draft, so it is asked again');
    equal(field(replied.host).value, '', 'the outdated draft cannot be saved in the meantime');
    answer('feat: contact form');
    await settle();
    equal(field(replied.host).value, 'feat: contact form');
  } finally { replied.restore(); }
  // The same reply still editing: the counts of a file moved, the list of names did not.
  const grown = files.map((file) => (file.path === 'src/a.ts' ? { ...file, added: 40 } : file));
  const edited = await mount({ id: first.id, commit: { message: 'm2' }, files: grown, draft: async () => 'feat: longer form' });
  try {
    equal(field(edited.host).value, 'feat: longer form');
    type(field(edited.host), 'my words');
    await settle();
  } finally { edited.restore(); }
  const typed = await mount({ id: first.id, commit: { message: 'm3' } });
  try {
    equal(field(typed.host).value, 'my words', 'what the person wrote stays through any later reply');
    equal(typed.spies.asked.length, 0);
  } finally { typed.restore(); }
});

check('commit from changes: a draft still being written when the tab is left arrives in the box, asked once', async () => {
  let answer!: (text: string) => void;
  const first = await mount({ draft: () => new Promise((resolve) => { answer = resolve; }) });
  first.restore();
  const back = await mount({ id: first.id });
  try {
    ok(back.host.textContent!.includes(t('commit.writing')), 'says it is still writing');
    equal(back.spies.asked.length, 0);
    answer('fix: late words');
    await settle();
    equal(field(back.host).value, 'fix: late words');
    ok(!back.host.textContent!.includes(t('commit.writing')));
  } finally { back.restore(); }
});

check('commit from changes: the open tab that moves to another conversation shows that one\'s message and ticks', async () => {
  const [at, setAt] = createSignal(`conv-${++conversations}`);
  const one = at();
  const { host, restore } = await mount({ follow: at });
  try {
    type(field(host), 'only for the first');
    ticks(host)[0]!.click();
    await settle();
    setAt(`conv-${++conversations}`);
    await settle();
    equal(field(host).value, 'feat(login): new button', 'the second asks for its own draft');
    deepEqual(checked(host), [true, true]);
    setAt(one);
    await settle();
    equal(field(host).value, 'only for the first');
    deepEqual(checked(host), [false, true]);
  } finally { restore(); }
});

check('commit from changes: a saved commit clears what was kept', async () => {
  const first = await mount();
  try {
    ticks(first.host)[0]!.click();
    type(field(first.host), 'fix: saved');
    await settle();
    ctrlEnter(field(first.host));
    await settle();
    equal(first.spies.saved.length, 1);
    deepEqual(checked(first.host), [true, true]);
  } finally { first.restore(); }
  const back = await mount({ id: first.id });
  try {
    equal(field(back.host).value, 'feat(login): new button', 'a fresh draft, not the saved words');
    deepEqual(checked(back.host), [true, true]);
  } finally { back.restore(); }
});

check('commit from changes: a failed save says nothing was saved, in plain words in every language', () => {
  const said = { en: 'Nothing was saved', 'pt-BR': 'Nada foi salvo', es: 'No se guardó nada', fr: 'Rien n’a été enregistré', de: 'Nichts wurde gespeichert' };
  const jargon = /stag(e|ing)|prepara(ç|ci)|index|vorm(e|ä)rk|vorgemerkt/i;
  try {
    for (const [code, words] of Object.entries(said)) {
      useLanguage(code);
      for (const key of ['error.commit.hook', 'error.commit.failed', 'error.commit.time', 'error.commit.partial', 'error.commit.staged'] as const) {
        const text = t(key, { detail: 'D.' }).replaceAll("'", '’');
        ok(!jargon.test(text), `${code} ${key}: ${text}`);
        if (key !== 'error.commit.staged') ok(text.includes(words), `${code} ${key}: ${text}`);
        if (key !== 'error.commit.time') ok(text.includes('D.'), `${code} ${key} keeps what Git said`);
      }
    }
  } finally { useLanguage('en'); }
});

check('commit from changes: with no GitHub remote nothing offers to send there, and Ctrl+Enter saves here', async () => {
  let sent = 0;
  const { host, spies, restore } = await mount({ github: false, onSend: () => { sent++; } });
  try {
    equal(host.querySelector('.commit-github'), null);
    ctrlEnter(host.querySelector<HTMLInputElement>('.commit-box input')!);
    await settle();
    deepEqual([sent, spies.saved.length], [0, 1]);
  } finally { restore(); }
  let found!: (there: boolean) => void;
  const early = await mount({ github: new Promise<boolean>((tell) => { found = tell; }), onSend: () => { sent++; } });
  try {
    const box = early.host.querySelector<HTMLInputElement>('.commit-box input')!;
    ctrlEnter(box);
    await settle();
    deepEqual([sent, early.spies.saved.length], [0, 0], 'before GitHub is found the shortcut saves nothing in its place');
    found(true);
    await settle();
    ctrlEnter(box);
    equal(sent, 1);
    sent = 0;
  } finally { early.restore(); }
  const hosted = await mount({ onSend: () => { sent++; } });
  try {
    hosted.host.querySelector<HTMLButtonElement>('.commit-github button')!.click();
    equal(sent, 1);
  } finally { hosted.restore(); }
});
