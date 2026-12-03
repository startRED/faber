import { createComponent, createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import themes from '../../src-tauri/src/themes.json';
import { closeMenu, menu } from '../../ui/contextmenu.ts';
import { api, type Lesson, type LessonChange, type LessonList, type LessonNote, type Message } from '../../ui/api.ts';
import { LANGUAGES, t, useLanguage } from '../../ui/i18n.ts';
import { ProjectMemory } from '../../ui/ProjectMemory.tsx';
import { Thread } from '../../ui/Thread.tsx';
import { check, deepEqual, equal, ok } from './check.ts';

// What Faber learned from a finished answer (R607): the quiet line with Undo, the card that asks first, the button that
// asks for a lesson, and the list in Memory. All of it at the narrowest window (720 px), in every language.

const settle = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));
const deliberate = () => settle(560);

const surface = () => {
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;left:0;top:0;width:720px';
  root.dataset.motion = 'none';
  for (const [key, value] of Object.entries(themes.css.base)) root.style.setProperty(`--${key}`, value);
  document.body.append(root);
  return root;
};

const question: Message = { id: 'q', role: 'user', text: 'Fix the parser', at: 0 };
const answer = (extra: Partial<Message> = {}): Message => ({ id: 'a', role: 'assistant', text: 'Done.', at: 1, status: 'done', vendor: 'claude', model: 'claude-sonnet-5-5', effort: 'high', ...extra });
// As long as the engine lets a sentence be (200 characters), with no place to break but its spaces.
const say = 'Run the checks of the engine with the wrapper script of this project, never with the plain command, because only the wrapper builds the copy the checks need and keeps the build folder off the slow disk.';
const example = 'node scripts/cargo.mjs test passed after cargo test had failed twice.';
// What the AI will read: the person is shown it too, so a yes is never to a sentence alone.
const when = 'Running the checks of the engine.';
const how = ['Run node scripts/cargo.mjs test.', 'Never run plain cargo test.'];
const reads = [when, ...how.map((line) => `• ${line}`)].join('\n');

function thread(first: Message, area: 'chat' | 'project' = 'project', onReply?: (text: string) => void) {
  const root = surface();
  const [messages, setMessages] = createSignal<Message[]>([question, first]);
  const dispose = render(() => createComponent(Thread, {
    get messages() { return messages(); }, from: 0, conversationId: 'learned', options: [], onBranch: () => {}, area, onReply,
  }), root);
  return { root, set: (next: Message) => setMessages([question, next]), close: () => { dispose(); root.remove(); useLanguage('en'); } };
}

const inside = (root: HTMLElement, el: Element, what: string) => {
  const bounds = root.getBoundingClientRect();
  const box = el.getBoundingClientRect();
  ok(box.width > 0 && box.left >= bounds.left - 0.5 && box.right <= bounds.right + 0.5, `${what} fits in 720 px: ${box.left}..${box.right}`);
};

check('lesson: what Faber kept by itself is one line with Undo, in every language at 720 px, and Undo takes it back', async () => {
  const before = api.answerLesson;
  const calls: unknown[][] = [];
  const note: LessonNote = { id: 'lesson-1', state: 'learned', say, when, how };
  const view = thread(answer({ lesson: note }));
  api.answerLesson = async (...args) => { calls.push(args); view.set(answer({ lesson: { ...note, state: 'undone' } })); };
  try {
    for (const { code } of LANGUAGES) {
      useLanguage(code); await settle();
      const line = view.root.querySelector<HTMLElement>('.lesson[data-state="learned"]');
      ok(line, `${code}: the line is under the answer`);
      equal(line.querySelector('span')!.textContent, t('lesson.learned', { say }));
      ok(line.querySelector('span')!.textContent!.startsWith(t('lesson.learned', { say: '' }).trim()), `${code}: it starts by saying Faber learned`);
      const undo = line.querySelectorAll('button');
      equal(undo.length, 1, `${code}: one button`);
      equal(undo[0]!.textContent, t('lesson.undo'));
      inside(view.root, line, `${code}: the line`);
      inside(view.root, undo[0]!, `${code}: Undo`);
      ok(view.root.scrollWidth <= view.root.clientWidth + 1, `${code}: no sideways scroll`);
      ok(!view.root.querySelector('.lesson-card'), `${code}: no question for what was kept by itself`);
      const more = view.root.querySelector<HTMLDetailsElement>('details.lesson-more');
      ok(more, `${code}: what the AI reads is one click away`);
      equal(more.querySelector('summary')!.textContent, t('memory.lessons.reads'));
      equal(more.querySelector('.lesson-how')!.textContent, reads, `${code}: as written`);
      more.open = true;
      inside(view.root, more, `${code}: the opened text`);
      more.open = false;
      ok(![...view.root.querySelectorAll('.actions button')].some((b) => b.textContent === t('answer.learn')), `${code}: an answer with its lesson offers no second one`);
    }
    useLanguage('de'); await settle();
    view.root.querySelector<HTMLButtonElement>('.lesson button')!.click(); await settle();
    deepEqual(calls, [['learned', 'lesson-1', false]], 'Undo says no to this lesson of this conversation');
    const undone = view.root.querySelector<HTMLElement>('.lesson[data-state="undone"]');
    ok(undone, 'the line stays, as taken back');
    equal(undone.textContent, t('lesson.undone'));
    equal(undone.querySelectorAll('button').length, 0, 'nothing left to undo');
    ok(!view.root.querySelector('details.lesson-more'), 'and nothing left to read');
  } finally { view.close(); api.answerLesson = before; }
});

check('lesson: what needs the person is a card with one sentence, an example and two buttons, in every language at 720 px', async () => {
  const before = api.answerLesson;
  const calls: unknown[][] = [];
  let fail = false;
  api.answerLesson = async (...args) => { calls.push(args); if (fail) throw 'error.lesson.gone'; };
  const view = thread(answer({ lesson: { id: 'lesson-2', state: 'asking', say, example, when, how } }));
  try {
    for (const { code } of LANGUAGES) {
      useLanguage(code); await settle();
      const card = view.root.querySelector<HTMLElement>('.lesson-card');
      ok(card, `${code}: the card is under the answer`);
      equal(card.getAttribute('role'), 'group');
      equal(card.getAttribute('aria-label'), t('lesson.card.label'));
      equal(card.querySelector('.hint')!.textContent, t('lesson.card.title'));
      equal(card.querySelector('.q')!.textContent, say, `${code}: one sentence, as the person will read it`);
      equal(card.querySelector('.lesson-example')!.textContent, t('lesson.card.example', { example }));
      equal(card.querySelector('.lesson-reads')!.textContent, t('memory.lessons.reads'));
      equal(card.querySelector('.lesson-how')!.textContent, reads, `${code}: the yes is to the steps the AI will read, shown as written`);
      ok(card.querySelector('.lesson-how')!.compareDocumentPosition(card.querySelector('button')!) & Node.DOCUMENT_POSITION_FOLLOWING, `${code}: the steps come before the buttons`);
      const buttons = [...card.querySelectorAll('button')];
      deepEqual(buttons.map((b) => b.textContent), [t('lesson.card.yes'), t('lesson.card.no')], `${code}: two buttons and no more`);
      inside(view.root, card, `${code}: the card`);
      for (const b of buttons) inside(card, b, `${code}: ${b.textContent}`);
      ok(card.scrollWidth <= card.clientWidth + 1 && view.root.scrollWidth <= view.root.clientWidth + 1, `${code}: no sideways scroll`);
      ok(!view.root.querySelector('.lesson[data-state="learned"]'), `${code}: nothing says it was learned before the yes`);
    }
    useLanguage('de'); await settle();
    const [yes, no] = [...view.root.querySelectorAll<HTMLButtonElement>('.lesson-card button')];
    no!.click(); await settle();
    yes!.click(); await settle();
    deepEqual(calls, [['learned', 'lesson-2', false], ['learned', 'lesson-2', true]]);
    fail = true;
    yes!.click(); await settle();
    equal(view.root.querySelector('.lesson-card [role="alert"]')!.textContent, t('error.lesson.gone'), 'a refusal is said in the card, in words');
  } finally { view.close(); api.answerLesson = before; }
});

check('lesson: "Do it this way next time" sits under a project’s newest finished answer and says what came of it', async () => {
  const before = api.learnFromAnswer;
  const calls: unknown[][] = [];
  let outcome: Awaited<ReturnType<typeof api.learnFromAnswer>> = { result: 'nothing' };
  api.learnFromAnswer = async (...args) => { calls.push(args); return outcome; };
  const chat = thread(answer(), 'chat');
  try {
    ok(![...chat.root.querySelectorAll('button')].some((b) => b.textContent === t('answer.learn')), 'a chat answer has no such button');
  } finally { chat.close(); }
  const streaming = thread(answer({ status: 'streaming' }));
  try {
    ok(![...streaming.root.querySelectorAll('button')].some((b) => b.textContent === t('answer.learn')), 'nor an answer still being written');
  } finally { streaming.close(); }
  // The row under an answer never holds two text buttons: beside "Look around" the action is in the right-click menu.
  const crowded = thread(answer({ look: { reason: 'look.fixed' } }), 'project', (text) => void text);
  try {
    ok([...crowded.root.querySelectorAll('.actions button')].some((b) => b.textContent === t('answer.look')), 'the row has Look around');
    ok(![...crowded.root.querySelectorAll('.actions button')].some((b) => b.textContent === t('answer.learn')), 'so it has no second text button');
    crowded.root.querySelector('article')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
    const item = menu()?.items.find((entry) => entry.label === t('answer.learn'));
    ok(item, 'the menu still offers it');
    closeMenu();
    item.run(); await settle();
    deepEqual(calls.splice(0), [['learned', 'a']], 'and the menu item asks about the same answer');
  } finally { crowded.close(); closeMenu(); }
  const view = thread(answer());
  const find = () => [...view.root.querySelectorAll<HTMLButtonElement>('.actions button')].find((b) => b.textContent === t('answer.learn'));
  try {
    for (const { code } of LANGUAGES) {
      useLanguage(code); await settle();
      const button = find();
      ok(button, `${code}: the button is in the answer's row`);
      equal(button.title, t('answer.learn.hint'));
      inside(view.root, button, `${code}: the button`);
      const actions = view.root.querySelector<HTMLElement>('.actions')!;
      ok(actions.scrollWidth <= actions.clientWidth + 1, `${code}: nothing spills out of the row`);
    }
    useLanguage('de'); await settle();
    find()!.click(); await settle();
    deepEqual(calls, [['learned', 'a']], 'it asks about this answer of this conversation');
    const said = () => [...view.root.querySelectorAll('.lesson')].map((el) => el.textContent);
    deepEqual(said(), [t('lesson.nothing')], 'nothing worth keeping is said in words');
    outcome = { result: 'refused', reason: 'reason.lesson.secret' };
    find()!.click(); await settle();
    deepEqual(said(), [t('reason.lesson.secret')], 'a refusal says why, in the person’s language');
    outcome = { result: 'known' };
    find()!.click(); await settle();
    deepEqual(said(), [t('lesson.known')]);
    outcome = { result: 'failed', reason: 'error.lesson.unavailable' };
    find()!.click(); await settle();
    deepEqual(said(), [t('error.lesson.unavailable')], 'a question that could not be asked is not "nothing new"');
    for (const { code } of LANGUAGES) {
      useLanguage(code); await settle();
      inside(view.root, view.root.querySelector('.lesson')!, `${code}: the line that answers the button`);
    }
  } finally { view.close(); api.learnFromAnswer = before; }
});

const lesson = (extra: Partial<Lesson>): Lesson => ({
  id: 'kept', topic: 'checks', when: 'Running the checks of the engine.', how: ['Run node scripts/cargo.mjs test.', 'Never run plain cargo test.'], say,
  state: 'kept', checked: { kind: 'fix', value: 'node scripts/cargo.mjs test' }, conversation: 'learned', at: 1, uses: 3, passes: 3, failures: 0, failed: false, ...extra,
});

check('lesson: Memory lists each lesson with its evidence and lets the person approve, turn off, reword and remove it', async () => {
  const before = { memory: api.projectMemory, skills: api.projectSkills, read: api.projectLessons, change: api.changeLesson };
  const calls: Array<[string, string, LessonChange]> = [];
  // The lesson checked against a file is in use, and its skill was changed outside Faber: no session gets it.
  let data: LessonList = { cap: 24, offered: 'off', blocked: { path: 'learned-docs' }, lessons: [
    lesson({}),
    lesson({ id: 'asked', state: 'asked', checked: { kind: 'person' }, uses: 0, say: 'Write commit messages in English.' }),
    lesson({ id: 'off', state: 'off', failed: true, checked: { kind: 'command', value: 'npm run lint' }, uses: 1 }),
    lesson({ id: 'path', checked: { kind: 'path', value: 'docs/dev/testing.md' }, uses: 0 }),
  ] };
  api.projectMemory = async () => ({ incomplete: false, files: [] });
  api.projectSkills = async () => ({ skills: [], cost: 0, target: 6000, limited: false });
  api.projectLessons = async (id) => { equal(id, 'lesson-project'); return structuredClone(data); };
  api.changeLesson = async (project, id, change) => {
    calls.push([project, id, change]);
    data = { ...data, lessons: data.lessons.flatMap((l) => l.id !== id ? [l] : change.state === 'gone' ? [] : [{ ...l, ...change } as Lesson]) };
  };
  const root = surface();
  const dispose = render(() => createComponent(ProjectMemory, { projectId: 'lesson-project' }), root);
  const row = (id: string) => root.querySelector<HTMLElement>(`[data-lesson="${id}"]`)!;
  const press = (id: string, key: Parameters<typeof t>[0]) => {
    const found = [...row(id).querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === t(key));
    ok(found, `${id}: missing button ${key}`);
    found.click();
  };
  try {
    [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === t('memory.title'))!.click(); await settle();
    for (const { code } of LANGUAGES) {
      useLanguage(code); await settle();
      const list = root.querySelector<HTMLElement>('.memory-lessons')!;
      equal(list.querySelector('h3')!.textContent, t('memory.lessons.title'));
      equal(list.querySelectorAll('.lesson-row').length, 4);
      const from = (id: string) => row(id).querySelector('.memory-from')!.textContent!;
      ok(from('kept').startsWith(t('memory.lessons.state.kept')), `${code}: a lesson in use says so`);
      ok(from('kept').includes(t('memory.lessons.checked.fix', { value: 'node scripts/cargo.mjs test' })), `${code}: the evidence is the command Faber saw fail and then pass`);
      ok(from('kept').includes(t('memory.lessons.uses', { n: 3 })), `${code}: and how many jobs used it`);
      equal(from('asked'), t('memory.lessons.state.asked'), `${code}: one waiting for a yes says only that: nobody said yes yet`);
      ok(!from('asked').includes(t('memory.lessons.uses', { n: 0 })), `${code}: a lesson never used says nothing about use`);
      ok(from('off').startsWith(t('memory.lessons.state.off')) && from('off').includes(t('memory.lessons.checked.command', { value: 'npm run lint' })), `${code}: one turned off`);
      ok(from('off').includes(t('memory.lessons.uses', { n: 1 })), `${code}: one job is singular`);
      ok(from('path').includes(t('memory.lessons.checked.path', { value: 'docs/dev/testing.md' })), `${code}: one checked against a file`);
      ok(row('off').textContent!.includes(t('memory.lessons.failed')), `${code}: why Faber turned it off`);
      ok(row('off').textContent!.includes(t('memory.lessons.offered', { cap: 24 })), `${code}: the least used is offered to go at the limit`);
      ok(!row('kept').textContent!.includes(t('memory.lessons.failed')) && !row('kept').textContent!.includes(t('memory.lessons.offered', { cap: 24 })));
      ok(row('kept').querySelector('.lesson-how')!.textContent!.includes('Never run plain cargo test.'), `${code}: what the AI reads is shown as written`);
      equal(row('path').querySelector('.lesson-blocked')!.textContent, t('memory.lessons.blocked', { skill: 'learned-docs' }), `${code}: a lesson in use that no session gets says so, and names its skill`);
      equal(list.querySelectorAll('.lesson-blocked').length, 1, `${code}: and only that one`);
      for (const el of list.querySelectorAll('.lesson-row, .lesson-row button')) inside(root, el, `${code}: ${el.tagName.toLowerCase()}`);
      ok(root.scrollWidth <= root.clientWidth + 1 && list.scrollWidth <= list.clientWidth + 1, `${code}: no sideways scroll`);
    }
    useLanguage('de'); await settle();
    press('asked', 'lesson.card.yes'); await settle();
    ok(row('asked').contains(document.activeElement), 'focus stays on the lesson that was answered');
    press('kept', 'memory.lessons.turnOff'); await settle();
    press('off', 'memory.lessons.turnOn'); await settle();
    deepEqual(calls, [['lesson-project', 'asked', { state: 'kept' }], ['lesson-project', 'kept', { state: 'off' }], ['lesson-project', 'off', { state: 'kept' }]]);
    equal(row('asked').dataset.state, 'kept', 'the list is read again after each change');
    equal(row('kept').dataset.state, 'off');

    // An edit left open on one row survives a change to another.
    calls.length = 0;
    press('path', 'memory.edit'); await settle();
    press('off', 'memory.lessons.turnOff'); await settle();
    ok(row('path').querySelector('form'), 'the open edit is still there');
    press('off', 'memory.lessons.turnOn'); await settle();
    calls.length = 0;
    const [sayField, whenField] = [...row('path').querySelectorAll<HTMLInputElement>('input')];
    const howField = row('path').querySelector<HTMLTextAreaElement>('textarea')!;
    equal(sayField!.value, say); equal(whenField!.value, 'Running the checks of the engine.');
    equal(howField.value, 'Run node scripts/cargo.mjs test.\nNever run plain cargo test.');
    inside(root, row('path').querySelector('form')!, 'the form');
    sayField!.value = 'Use the wrapper for checks.'; sayField!.dispatchEvent(new InputEvent('input', { bubbles: true }));
    howField.value = 'Run the wrapper.\n\n  Then read the failures.  '; howField.dispatchEvent(new InputEvent('input', { bubbles: true }));
    press('path', 'memory.save'); await settle();
    deepEqual(calls, [['lesson-project', 'path', { say: 'Use the wrapper for checks.', when: 'Running the checks of the engine.', how: ['Run the wrapper.', 'Then read the failures.'] }]]);
    equal(row('path').querySelector('.memory-text')!.textContent, 'Use the wrapper for checks.');

    calls.length = 0;
    // A key held down since the first press cannot be the one that confirms, however long it is held.
    const removal = [...row('path').querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === t('memory.lessons.remove'))!;
    removal.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    removal.click(); await deliberate();
    press('path', 'memory.lessons.confirmRemove'); await settle();
    equal(calls.length, 0, 'a held key cannot remove a lesson');
    removal.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true }));
    press('path', 'memory.cancel'); await settle();
    press('path', 'memory.lessons.remove'); await settle();
    press('path', 'memory.lessons.confirmRemove'); await settle();
    equal(calls.length, 0, 'a double click cannot remove a lesson');
    await deliberate();
    press('path', 'memory.lessons.confirmRemove'); await settle();
    deepEqual(calls, [['lesson-project', 'path', { state: 'gone' }]]);
    ok(!root.querySelector('[data-lesson="path"]'), 'the removed lesson leaves the list');
    equal(root.querySelectorAll('.lesson-row').length, 3);
  } finally {
    dispose(); root.remove(); useLanguage('en');
    api.projectMemory = before.memory; api.projectSkills = before.skills; api.projectLessons = before.read; api.changeLesson = before.change;
  }
});

check('lesson: a project with no lesson says so in Memory, and a list that cannot be read never looks empty', async () => {
  const before = { memory: api.projectMemory, skills: api.projectSkills, read: api.projectLessons };
  api.projectSkills = async () => ({ skills: [], cost: 0, target: 6000, limited: false });
  let fail = false;
  api.projectMemory = async () => ({ incomplete: false, files: [] });
  api.projectLessons = async () => { if (fail) throw 'error.memory.read'; return { cap: 24, lessons: [] }; };
  const open = async () => {
    const root = surface();
    const dispose = render(() => createComponent(ProjectMemory, { projectId: 'lesson-project' }), root);
    [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === t('memory.title'))!.click(); await settle();
    return { root, close: () => { dispose(); root.remove(); } };
  };
  try {
    const empty = await open();
    try {
      const list = empty.root.querySelector<HTMLElement>('.memory-lessons')!;
      ok(list.textContent!.includes(t('memory.lessons.empty')));
      equal(list.querySelectorAll('button, ul').length, 0, 'nothing to press and no empty list');
    } finally { empty.close(); }
    fail = true;
    const unread = await open();
    try {
      const list = unread.root.querySelector<HTMLElement>('.memory-lessons')!;
      ok(!list.textContent!.includes(t('memory.lessons.empty')), 'unread is not empty');
      ok(list.textContent!.includes(t('memory.lessons.unread')), 'in its own words, apart from the files\' read error');
      ok(!list.textContent!.includes(t('error.memory.read')));
    } finally { unread.close(); }
  } finally { api.projectMemory = before.memory; api.projectSkills = before.skills; api.projectLessons = before.read; }
});
