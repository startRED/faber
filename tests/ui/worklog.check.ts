import { createComponent, createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { Thread } from '../../ui/Thread.tsx';
import { FaberActs } from '../../ui/FaberAct.tsx';
import { App } from '../../ui/App.tsx';
import { ToolGlyph } from '../../ui/icons/kinds.tsx';
import { keepParts, timeline } from '../../ui/timeline.ts';
import { api, type AppEvent, type AppState, type Conversation, type Message, type ToolUse } from '../../ui/api.ts';
import { store } from '../../ui/running.ts';
import { applyLook } from '../../ui/appearance.ts';
import { t, useLanguage } from '../../ui/i18n.ts';
import { changeOf, groupLabel, groupSteps, sourcesOf, stepLine, stepsSummary, testsPassed, toolLine, toolRow } from '../../ui/worklog.ts';
import { check, deepEqual, equal, ok } from './check.ts';
import { sala } from './appearance.check.ts';

check('worklog: file paths use the conversation folder and keep the full detail', () => {
  useLanguage('en');
  const folder = 'C:\\Projects\\app';
  const read = (path: string): ToolUse => ({ id: 'path', name: 'Read', input: { file_path: path }, ok: true });
  equal(toolRow(read('c:\\Projects\\app\\src\\b.txt'), true, folder).detail, 'src/b.txt');
  equal(toolRow(read('C:/Projects/application/b.txt'), true, folder).detail, 'application/b.txt');
  equal(toolRow(read('/tmp/proj-cwd/b.txt'), true, folder).detail, 'proj-cwd/b.txt');
  equal(toolRow(read('\\\\server\\share\\app\\src\\lib\\a.ts'), true, '\\\\SERVER\\Share\\app').detail, 'src/lib/a.ts', 'a network share ignores letter case');
  equal(toolRow(read('/Home/app/a.ts'), true, '/home/app').detail, 'app/a.ts', 'elsewhere letter case counts');
  equal(toolRow({ id: 'n', name: 'NotebookEdit', input: { notebook_path: 'C:\\Projects\\app\\book.ipynb' } }, false, folder).detail, 'book.ipynb');
  equal(toolRow({ id: 'f', name: 'fileChange', input: [{ path: 'C:\\Projects\\app\\a.txt' }, { path: 'D:\\other\\b.txt' }] }, false, folder).detail, 'a.txt, other/b.txt');
  equal(toolRow({ id: 'f', name: 'fileChange', input: { 'C:\\Projects\\app\\a.txt': {} } }, false, folder).detail, 'a.txt');
  equal(toolLine({ id: 'c', name: 'Bash', input: { command: 'cat C:\\Projects\\app\\a.txt' } }, folder), 'Reading · a.txt', 'a command that reads a file names the file');
  const root = document.createElement('div'); document.body.append(root);
  const path = 'c:\\Projects\\app\\src\\b.txt';
  const dispose = render(() => createComponent(Thread, { messages: [{ id: 'paths', role: 'assistant', at: 0, status: 'done', text: '', tools: [read(path)] }], workingFolder: folder, from: 0, conversationId: 'paths', options: [], onBranch: () => {} }), root);
  try {
    const button = root.querySelector<HTMLButtonElement>('.step-line')!;
    equal(button.querySelector('i')!.textContent, 'src/b.txt');
    equal(button.title, path);
    const icon = document.createElement('div');
    const disposeIcon = render(() => createComponent(ToolGlyph, { kind: 'read', small: true }), icon);
    equal(button.querySelector('.step-icon svg')?.innerHTML, icon.querySelector('svg')?.innerHTML, 'a read uses the shared read drawing');
    disposeIcon();
    button.click();
    equal(root.querySelector('.step-what')!.textContent, path);
  } finally { dispose(); root.remove(); }
});

check('worklog: a command that reads a file looks and reads like a reading, with its whole line one click away', () => {
  useLanguage('en');
  const root = document.createElement('div'); document.body.append(root);
  const command = 'cd app && cat src/persona.rs | head -40';
  const dispose = render(() => createComponent(Thread, { messages: [{ id: 'read', role: 'assistant', at: 0, status: 'done', text: '', tools: [{ id: 'c', name: 'Bash', input: { command }, ok: true }] }], from: 0, conversationId: 'read', options: [], onBranch: () => {} }), root);
  const icon = document.createElement('div');
  const disposeIcon = render(() => createComponent(ToolGlyph, { kind: 'read', small: true }), icon);
  try {
    const line = root.querySelector<HTMLButtonElement>('.step-line')!;
    equal(line.querySelector('b')!.textContent, t('step.read'));
    equal(line.querySelector('i')!.textContent, 'persona.rs');
    equal(line.querySelector('.step-icon svg')?.innerHTML, icon.querySelector('svg')?.innerHTML, 'the drawing of a reading, not of a terminal');
    line.click();
    equal(root.querySelector('.step-what')!.textContent, command);
  } finally { disposeIcon(); dispose(); root.remove(); }
});

check('worklog: every Claude Code tool reads as what it does, in words', () => {
  equal(toolRow({ id: '1', name: 'Read', input: { file_path: 'C:\\p\\a.txt' } }).label, t('tool.read'));
  deepEqual(toolRow({ id: '2', name: 'Bash', input: { command: 'npm test' } }), { label: t('tool.cmd.test'), detail: 'npm test' }, 'a command says what it does');
  deepEqual(toolRow({ id: '3', name: 'WebFetch', input: { url: 'https://akitaonrails.com/en/' } }), { label: t('tool.read'), detail: 'akitaonrails.com/en/' });
  deepEqual(toolRow({ id: '4', name: 'mcp__github__get_issue', input: {} }), { label: t('tool.mcp'), detail: 'github · get issue' });
  const search = (id: string, name: string) => ({ id, name, input: { query: 'gas price' } });
  deepEqual(toolRow(search('5', 'mcp__finder__search_web_pages')), { label: t('tool.webSearch'), detail: 'gas price' }, 'a web search is one, whoever makes it');
  equal(toolRow(search('6', 'mcp__drive__search_files')).label, t('tool.mcp'), 'a search elsewhere is not');
  equal(groupSteps([search('7', 'mcp__finder__search_web_pages'), search('8', 'WebSearch')]).length, 1, 'the two count together');
  // A helper started by a helper shows as a step inside the first one's row (R161), named by the words it was given.
  deepEqual(toolRow({ id: '5', name: 'Agent', input: { description: 'reader-a', prompt: 'Read a.txt' }, parent: 'x' }), { label: t('tool.agent'), detail: 'reader-a' });
  equal(toolRow({ id: '6', name: 'SomeNewTool', input: {} }).label, 'SomeNewTool', 'a tool Faber does not know keeps its name');
  // A conversation the agent starts by itself reads as its title, and one it reads back as its id.
  deepEqual(toolRow({ id: '7', name: 'Conversation', input: { title: 'Docs', brief: 'Write the page.' } }), { label: t('tool.conversation'), detail: 'Docs' });
  equal(toolRow({ id: '8', name: 'Conversation', input: { id: 'c1' } }).detail, 'c1');
  deepEqual(toolRow({ id: '9', name: 'Conversation', input: { action: 'compact', next: 'Go on with the docs.' } }), { label: t('tool.compact'), detail: '' });
  deepEqual(toolRow({ id: '10', name: 'Conversation', input: { action: 'clear', next: 'Docs next.' } }), { label: t('tool.clear'), detail: '' });
  deepEqual(toolRow({ id: '10', name: 'Conversation', input: { action: 'context' } }), { label: t('tool.context'), detail: '' });
  // Faber's checks (R190) read as the level they run, with nothing after.
  deepEqual(toolRow({ id: '9', name: 'Verify', input: {} }), { label: t('tool.verify'), detail: '' });
  deepEqual(toolRow({ id: '10', name: 'Verify', input: { level: 'full' } }), { label: t('tool.verifyFull'), detail: '' });
  deepEqual(toolRow({ id: 'faber-check-1', name: 'Verify', input: {}, ok: true }), { label: t('step.verifyNamed'), detail: '' }, 'the check Faber repeated is not called the quick checks');
  deepEqual(toolRow({ id: '11', name: 'Map', input: {} }), { label: t('tool.map'), detail: '' });
  deepEqual(toolRow({ id: '12', name: 'Map', input: { kind: 'setting', query: 'theme' } }), { label: t('tool.map'), detail: 'setting theme' });
  // The limits and the catalog search read as what they do; the search shows its words, in every language of the screen.
  deepEqual(toolRow({ id: 'creative', name: 'CreativeJudge', input: { first: 'Private draft', second: 'Other draft' } }), { label: t('tool.creativeJudge'), detail: '' });
  deepEqual(toolRow({ id: '13', name: 'Quota', input: {} }), { label: t('tool.quota'), detail: '' });
  deepEqual(toolRow({ id: '14', name: 'Catalog', input: { query: 'fix a bug' } }), { label: t('tool.catalog'), detail: 'fix a bug' });
  deepEqual(toolRow({ id: '15', name: 'Catalog', input: {} }), { label: t('tool.catalog'), detail: '' });
  // The project's memory search reads as that, with its words, in every language.
  deepEqual(toolRow({ id: '17', name: 'MemorySearch', input: { query: 'database choice' } }), { label: t('tool.memorySearch'), detail: 'database choice' });
  deepEqual(toolRow({ id: '18', name: 'MemorySearch', input: {} }), { label: t('tool.memorySearch'), detail: '' });
  // The larger-version offer is a question to the person: the same row as any other question, with no new words.
  deepEqual(toolRow({ id: '19', name: 'OfferBigger', input: { question: 'Keep it free of crashes?', asked: 'Fix this', bigger: 'No crashes' } }), { label: t('tool.ask'), detail: '' });
  // An install by id reads as installing from the catalog, with the id.
  deepEqual(toolRow({ id: '16', name: 'Catalog', input: { install: 'ponytail' } }), { label: t('tool.catalogInstall'), detail: 'ponytail' });
  for (const lang of ['pt-BR', 'es', 'fr', 'de'] as const) {
    useLanguage(lang);
    ok(t('tool.creativeJudge') !== 'Comparing drafts independently', `${lang} names independent draft comparisons in its own words`);
    deepEqual(toolRow({ id: 'creative', name: 'CreativeJudge', input: { first: 'Private draft' } }), { label: t('tool.creativeJudge'), detail: '' });
    ok(t('tool.quota') !== 'Checking the AI limits' && t('tool.catalog') !== 'Searching the catalog', `${lang} has its own words`);
    ok(t('tool.catalogInstall') !== 'Installing from the catalog', `${lang} names the install in its own words`);
    ok(t('tool.memorySearch') !== "Searching the project's memory", `${lang} names the memory search in its own words`);
  }
  useLanguage('en');
});

// R161 step 9: while a reply runs, the checks it ran tick up under the status line, marked by the engine, never guessed here.
check('worklog: the checks a running reply ran tick up, with how many failed', () => {
  useLanguage('en');
  const root = document.createElement('div');
  document.body.append(root);
  const run = (id: string, ok?: boolean) => ({ id, name: 'Bash', input: { command: id === 'b' ? 'npm run lint' : 'cargo test' }, check: true, ok });
  const [message, setMessage] = createSignal<Message>({
    id: 'tally', role: 'assistant', at: 0, status: 'streaming', text: '',
    tools: [{ id: 'i', name: 'Bash', input: { command: 'npm install' }, ok: true }, run('a')],
  });
  const dispose = render(() => createComponent(Thread, { get messages() { return [message()]; }, from: 0, conversationId: 'tally', options: [], onBranch: () => {} }), root);
  try {
    const tally = () => root.querySelector('.tally');
    equal(tally(), null, 'a check still running has not ended, and a command that is no check never counts');
    setMessage({ ...message(), tools: [message().tools![0]!, run('a', true)] });
    equal(tally()!.textContent, 'Ran 1 check · none failed');
    ok(tally()!.querySelector('svg'), 'none failed reads with a check mark');
    setMessage({ ...message(), tools: [...message().tools!, run('b', false)] });
    equal(tally()!.textContent, 'Ran 2 checks · 1 failed');
    ok(tally()!.classList.contains('bad') && !tally()!.querySelector('svg'), 'a failed check takes the error edge');
    setMessage({ ...message(), status: 'done' });
    equal(tally(), null, 'the tally is for a reply at work');
  } finally {
    dispose();
    root.remove();
  }
});

// R161 step 9: a file change reads as the lines it changed, from the step's own input: the lines both sides share are not
// a change, a new file is all added, and Codex's diff keeps its own lines without its headers.
check('worklog: an edit step counts the lines it added and removed', () => {
  const edit = changeOf({ id: 'e', name: 'Edit', input: { file_path: 'a.rs', old_string: 'fn a() {\n  1\n}', new_string: 'fn a() {\n  2\n  3\n}' } });
  deepEqual(edit, { added: 2, removed: 1, lines: [{ added: false, text: '  1' }, { added: true, text: '  2' }, { added: true, text: '  3' }] });
  equal(changeOf({ id: 'w', name: 'Write', input: { file_path: 'b.md', content: '# B\n\nText\n' } })?.added, 3, 'a written file is all added');
  equal(changeOf({ id: 'm', name: 'MultiEdit', input: { edits: [{ old_string: 'a', new_string: 'b' }, { old_string: 'c\nd', new_string: 'c' }] } })?.removed, 2);
  deepEqual(changeOf({ id: 'c', name: 'fileChange', input: [{ path: 'n.txt', diff: '--- a/n.txt\n+++ b/n.txt\n@@ -1 +1 @@\n-baseline\n+escaped' }] })?.lines, [{ added: false, text: 'baseline' }, { added: true, text: 'escaped' }]);
  equal(changeOf({ id: 'k', name: 'fileChange', input: { 'n.txt': { update: { unified_diff: '@@ -1 +1 @@\n-a\n+b\n+c' } }, 'new.txt': { add: { content: 'x' } } } })?.added, 3, 'Codex keyed by path');
  deepEqual(changeOf({ id: 'i', name: 'Edit', input: { old_string: 'old A\nkeep\nold B', new_string: 'new A\nkeep\nnew B' } })?.lines.map((l) => l.text), ['old A', 'old B', 'new A', 'new B'], 'a line kept inside is not a change');
  equal(changeOf({ id: 'h', name: 'fileChange', input: [{ path: 'x', diff: '--- a/x\n+++ b/x\n@@ -1 +1 @@\n--- old\n+++ new' }] })?.added, 1, 'inside a hunk, three signs are content');
  equal(changeOf({ id: 's', name: 'Edit', input: { old_string: 'same', new_string: 'same' } }), undefined, 'an edit that changed nothing has no change');
  equal(changeOf({ id: 'r', name: 'Read', input: { file_path: 'a.rs' } }), undefined);
});

check('worklog: an edit step reads what the engine kept, with no input left', () => {
  useLanguage('en');
  // The engine keeps the counts and only the first 40 lines (engine-core/src/change.rs), so a step may carry no input at all.
  const kept = { added: 50, removed: 3, lines: Array.from({ length: 40 }, (_, i) => ({ added: i >= 3, text: `line ${i}` })) };
  equal(changeOf({ id: 'k', name: 'Edit', input: {}, change: kept }), kept, 'the engine reading wins');
  const root = document.createElement('div');
  document.body.append(root);
  const message: Message = { id: 'edit-kept', role: 'assistant', at: 0, status: 'streaming', text: '', tools: [{ id: 'e', name: 'Write', input: {}, change: kept }] };
  const dispose = render(() => createComponent(Thread, { messages: [message], from: 0, conversationId: 'edit-kept', options: [], onBranch: () => {} }), root);
  try {
    deepEqual([...root.querySelectorAll('.changed div')].map((d) => d.textContent), ['−line 0', '−line 1', '−line 2', '+line 3']);
    equal(root.querySelector('.changed p')!.textContent, '49 more lines', 'the rest counts from the totals, not the kept lines');
  } finally {
    dispose();
    root.remove();
  }
});

check('worklog: an edit in flight shows its lines under the status line, and its step counts them', () => {
  useLanguage('en');
  const root = document.createElement('div');
  document.body.append(root);
  const body = Array.from({ length: 6 }, (_, i) => `line ${i}`).join('\n');
  const [message, setMessage] = createSignal<Message>({
    id: 'edit-view', role: 'assistant', at: 0, status: 'streaming', text: '',
    tools: [{ id: 'w', name: 'Write', input: { file_path: 'notes.md', content: body } }],
  });
  const dispose = render(() => createComponent(Thread, { get messages() { return [message()]; }, from: 0, conversationId: 'edit-view', options: [], onBranch: () => {} }), root);
  try {
    const shown = () => [...root.querySelectorAll('.changed div')].map((d) => d.textContent);
    deepEqual(shown(), ['+line 0', '+line 1', '+line 2', '+line 3'], 'the first four lines show');
    equal(root.querySelector('.changed p')!.textContent, '2 more lines');
    equal(root.querySelector('.changed')!.getAttribute('aria-hidden'), 'true', 'the status line already says it; the lines are for the eye');
    equal(root.querySelector('.step .delta')!.getAttribute('aria-label'), '6 lines added');
    setMessage({ ...message(), tools: [{ ...message().tools![0]!, ok: true }] });
    ok(root.querySelector('.changed'), 'a finished edit stays until the next step or the answer');
    const said = 'Writing the notes.\n\n';
    setMessage({ ...message(), text: said, textBreaks: [said.length], activityEnd: said.length });
    ok(root.querySelector('.changed'), 'words before the edit are not the answer');
    setMessage({ ...message(), text: said + 'Done.' });
    equal(root.querySelector('.changed'), null, 'the answer takes its place');
    setMessage({ ...message(), text: said, tools: [...message().tools!, { id: 'b', name: 'Bash', input: { command: 'npm test' } }] });
    equal(root.querySelector('.changed'), null, 'the next step takes its place');
  } finally {
    dispose();
    root.remove();
  }
});

// R161 step 9: research reads as the sites it opened, from its own page reads: a site opened again moves to the end, and
// the one still loading is the one it reads now.
check('worklog: a reply that reads the web lists the sites it opened and the one it reads now', () => {
  const read = (id: string, url: string, ok?: boolean) => ({ id, name: 'WebFetch', input: { url }, ok });
  deepEqual(sourcesOf([read('a', 'https://www.docs.rs/tokio', true), { id: 's', name: 'WebSearch', input: { query: 'tokio' }, ok: true }, read('b', 'https://github.com/x', true), read('c', 'https://docs.rs/serde')]), { hosts: ['github.com', 'docs.rs'], now: 'docs.rs' }, 'a search names no site, and www is the same site');
  deepEqual(sourcesOf([read('a', 'not a url', true), { ...read('b', 'https://x.org'), declined: true }]), { hosts: [], now: undefined }, 'a page never read names nothing');
  deepEqual(sourcesOf([read('s', 'https://slow.dev'), ...['a', 'b', 'c', 'd'].map((h) => read(h, `https://${h}.dev`, true))]).hosts.at(-1), 'slow.dev', 'a slow page still loading stays in view');
  useLanguage('en');
  const root = document.createElement('div');
  document.body.append(root);
  const reads = Array.from({ length: 5 }, (_, i) => read(`r${i}`, `https://site${i}.dev/page`, true));
  const [message, setMessage] = createSignal<Message>({ id: 'sources', role: 'assistant', at: 0, status: 'streaming', text: '', tools: reads.slice(0, 1) });
  const dispose = render(() => createComponent(Thread, { get messages() { return [message()]; }, from: 0, conversationId: 'sources', options: [], onBranch: () => {} }), root);
  try {
    const shown = () => [...root.querySelectorAll('.sources span')].map((s) => s.textContent);
    deepEqual(shown(), ['Opened 1 site', 'site0.dev']);
    setMessage({ ...message(), tools: [...reads.slice(0, 4), read('r5', 'https://site5.dev/now')] });
    deepEqual(shown(), ['Opened 5 sites', '+1', 'site1.dev', 'site2.dev', 'site3.dev', 'site5.dev'], 'at most four, the newest last');
    equal(root.querySelector('.sources .now')!.textContent, 'site5.dev', 'the page still loading is the one it reads now');
    equal(root.querySelector('.sources')!.getAttribute('aria-hidden'), 'true', 'the status line already says the page');
    setMessage({ ...message(), status: 'done' });
    equal(root.querySelector('.sources'), null, 'the list is for a reply at work');
  } finally {
    dispose();
    root.remove();
  }
});

// R161 step 9: long or hidden work reads as the living sentence and its time, from when the engine saw the step start.
check('worklog: a step that runs long says for how long, and a quick one never does', () => {
  useLanguage('en');
  const root = document.createElement('div');
  document.body.append(root);
  const build = (ago: number, ok?: boolean, id = 'quick') => ({ id, name: 'Bash', input: { command: 'cargo build' }, started: Date.now() - ago, ok });
  const [message, setMessage] = createSignal<Message>({ id: 'long', role: 'assistant', at: 0, status: 'streaming', text: '', tools: [build(5_000)] });
  const dispose = render(() => createComponent(Thread, { get messages() { return [message()]; }, from: 0, conversationId: 'long', options: [], onBranch: () => {} }), root);
  try {
    const long = () => root.querySelector('.step .long');
    equal(long(), null, 'five seconds is no long step');
    setMessage({ ...message(), tools: [build(150_000, undefined, 'slow')] });
    equal(long()!.textContent, '· 2 min');
    equal(long()!.getAttribute('aria-hidden'), 'true', 'the live region says the step, not a clock');
    ok(root.querySelector('.step-line')!.textContent!.includes('cargo build'), 'the step keeps its words');
    setMessage({ ...message(), tools: [build(150_000, true, 'slow')] });
    equal(long(), null, 'an ended step has no running time');
    setMessage({ ...message(), tools: [{ id: 'old', name: 'Bash', input: { command: 'cargo build' } }] });
    equal(long(), null, 'a step recorded before the stamp existed shows none');
  } finally {
    dispose();
    root.remove();
  }
});

// Steps of one kind in a row read as one phrase with a count, opening into the single steps (Watching the agent work, step 1).
check('worklog: steps of one kind in a row group into one phrase, and a run that counts one thing stays as it is', () => {
  useLanguage('en');
  const edit = (id: string, file: string) => ({ id, name: 'Edit', input: { file_path: file, old_string: 'a', new_string: 'b' } });
  const read = (id: string, file: string) => ({ id, name: 'Read', input: { file_path: file } });
  const run = (id: string) => ({ id, name: 'Bash', input: { command: 'ls' } });
  const label = (tools: Parameters<typeof groupSteps>[0]) => groupSteps(tools).map((g) => (g.kind ? groupLabel(g) : g.tools[0]!.id));
  deepEqual(label([edit('a', 'a.rs'), edit('b', 'b.rs'), { id: 'w', name: 'Write', input: { file_path: 'c.rs', content: 'x' } }]), ['Changing 3 files'], 'a write joins the edits');
  deepEqual(label([edit('a', 'a.rs'), edit('b', 'a.rs'), edit('c', 'a.rs')]), ['a', 'b', 'c'], 'three edits to one file are not three files');
  deepEqual(label([edit('a', 'a.rs'), edit('b', 'a.rs'), edit('c', 'b.rs')]), ['Changing 2 files'], 'the steps stay three, the files are two');
  deepEqual(label([read('a', 'a.rs'), read('b', 'b.rs'), run('x'), read('c', 'c.rs')]), ['Reading 2 files', 'x', 'c'], 'another kind between ends the run');
  deepEqual(label([run('a'), run('b'), run('c')]), ['Running 3 commands'], 'commands count each run, even the same command');
  deepEqual(
    label([
      { id: 'p', name: 'WebFetch', input: { url: 'https://a.dev' } },
      { id: 'q', name: 'WebFetch', input: { url: 'https://b.dev' } },
      { id: 's', name: 'Grep', input: { pattern: 'x' } },
      { id: 't', name: 'Glob', input: { pattern: '*.rs' } },
      { id: 'u', name: 'WebSearch', input: { query: 'x' } },
      { id: 'v', name: 'WebSearch', input: { query: 'y' } },
    ]),
    ['Reading 2 pages', 'Searching 2 times', 'Searching the web 2 times'],
  );
  deepEqual(label([{ id: 'm1', name: 'mcp__github__get_issue', input: {} }, { id: 'm2', name: 'mcp__github__get_issue', input: {} }, { id: 'k1', name: 'Skill', input: { skill: 'x' } }]), ['m1', 'm2', 'k1'], 'a tool server or a skill is always its own step');
  // Codex names its changes in one step, as a list or keyed by path.
  deepEqual(label([{ id: 'f1', name: 'fileChange', input: [{ path: 'a.txt', diff: '' }, { path: 'b.txt', diff: '' }] }]), ['f1'], 'one step is no run');
  deepEqual(label([{ id: 'f1', name: 'fileChange', input: [{ path: 'a.txt' }, { path: 'b.txt' }] }, { id: 'f2', name: 'fileChange', input: { 'c.txt': { add: { content: 'x' } } } }]), ['Changing 3 files']);
  deepEqual(groupSteps([]), []);
  // The living sentence follows: inside a run it counts so far and names the newest step, elsewhere it is the step's own line.
  const reads = [read('a', 'a.rs'), read('b', 'b.rs'), read('c', 'c.rs')];
  equal(stepLine(groupSteps(reads), reads[0]!), 'Reading · a.rs', 'the first is a single step');
  equal(stepLine(groupSteps(reads), reads[2]!), 'Reading 3 files · c.rs');
  equal(stepLine(groupSteps([run('x')]), run('x')), toolLine(run('x')));
  equal(stepLine([], run('lost')), 'Finding files', 'a step no group holds reads on its own');
});

check('worklog: a fold summarizes steps, opens them, and stays open while they grow', () => {
  useLanguage('en');
  const root = document.createElement('div'); document.body.append(root);
  const read = (id: string, ok?: boolean) => ({ id, name: 'Read', input: { file_path: `${id}.ts` }, ok });
  const [message, setMessage] = createSignal<Message>({ id: 'grouped', role: 'assistant', at: 0, status: 'streaming', text: '', tools: [read('a', true), read('b', true)] });
  const dispose = render(() => createComponent(Thread, { get messages() { return [message()]; }, from: 0, conversationId: 'grouped', options: [], onBranch: () => {} }), root);
  try {
    const head = root.querySelector<HTMLButtonElement>('.steps-head')!;
    // At work the steps are open (board 4-12); folded, the head summarizes them and names the one running.
    equal(head.getAttribute('aria-expanded'), 'true');
    equal(root.querySelectorAll('.steps-list .step').length, 2);
    setMessage({ ...message(), tools: [...message().tools!, read('c')] });
    equal(head.getAttribute('aria-expanded'), 'true');
    equal(root.querySelectorAll('.steps-list .step').length, 3);
    head.click();
    ok(head.textContent!.includes('Reading · c.ts'));
    setMessage({ ...message(), tools: [read('a', true), read('b', false), read('c', true)] });
    ok(head.textContent!.includes('1 failed'));
    setMessage({ ...message(), status: 'done' });
    ok(head.textContent!.includes('Read 3 files'), 'an ended reply summarizes its steps');
    head.click();
    equal(root.querySelectorAll('.step[data-state="failed"]').length, 1);
  } finally { dispose(); root.remove(); }
});

check('worklog: a long run of steps folds while the reply works, so hundreds of live rows never stay on screen', () => {
  useLanguage('en');
  const root = document.createElement('div'); document.body.append(root);
  const reads = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, name: 'Read', input: { file_path: `${i}.ts` }, ok: true }));
  const [message, setMessage] = createSignal<Message>({ id: 'long', role: 'assistant', at: 0, status: 'streaming', text: '', tools: reads(20) });
  const dispose = render(() => createComponent(Thread, { get messages() { return [message()]; }, from: 0, conversationId: 'long', options: [], onBranch: () => {} }), root);
  try {
    const head = root.querySelector<HTMLButtonElement>('.steps-head')!;
    equal(head.getAttribute('aria-expanded'), 'true', 'twenty steps stay open');
    setMessage({ ...message(), tools: reads(21) });
    equal(head.getAttribute('aria-expanded'), 'false', 'the twenty-first folds them');
    equal(root.querySelector('.steps-list'), null);
    head.click();
    equal(root.querySelectorAll('.steps-list .step').length, 21, 'the person can still open them');
  } finally { dispose(); root.remove(); }
});

check('worklog: folded steps fit a 720 px window in English and German', () => {
  try {
    for (const language of ['en', 'de']) {
      useLanguage(language);
      const root = document.createElement('div'); applyLook(sala({ motion: 'none' }), root); root.style.width = '720px'; document.body.append(root);
      const tools: ToolUse[] = [{ id: 'a', name: 'Read', input: { file_path: 'a.ts' }, ok: true }, { id: 'b', name: 'Read', input: { file_path: 'b.ts' }, ok: false }];
      const dispose = render(() => createComponent(Thread, { messages: [{ id: 'look', role: 'assistant', at: 0, status: 'done', text: 'Done.', tools }], from: 0, conversationId: 'look', options: [], onBranch: () => {} }), root);
      try {
        const head = root.querySelector<HTMLButtonElement>('.steps-head')!;
        head.click();
        ok(root.querySelector('.step[data-state=failed] .st-failed'), 'a failed step uses the shared failure mark');
        head.click();
        for (const open of [false, true]) {
          equal(head.getAttribute('aria-expanded'), String(open));
          ok(head.getBoundingClientRect().right <= root.getBoundingClientRect().right + 1, language);
          if (!open) head.click();
        }
        equal(root.querySelectorAll('.steps-list .step').length, 2);
      } finally { dispose(); root.remove(); }
    }
  } finally { useLanguage('en'); }
});

// The time a subagent took, from the engine's own stamps on its call: shown once it ended, never for a quick or a refused one.
check('worklog: a subagent that ended says how long it took, and a quick or unfinished one does not', () => {
  useLanguage('en');
  const root = document.createElement('div');
  document.body.append(root);
  const agent = (over: object) => ({ id: 'ag', name: 'Agent', input: { description: 'Read the docs', subagent_type: 'Explore', prompt: 'Read.' }, started: 1_000_000, ...over });
  const [message, setMessage] = createSignal<Message>({ id: 'took', role: 'assistant', at: 0, status: 'streaming', text: '', tools: [agent({})] });
  const dispose = render(() => createComponent(Thread, { get messages() { return [message()]; }, from: 0, conversationId: 'took', options: [], onBranch: () => {} }), root);
  try {
    const meta = () => root.querySelector('.agents .agent')!.getAttribute('title');
    equal(meta(), 'looks things up · Explore · working · 0 steps', 'a running subagent has no time');
    setMessage({ ...message(), tools: [agent({ ok: true, ended: 1_000_000 + 150_000 })] });
    equal(meta(), 'looks things up · Explore · finished · 0 steps · 2 min');
    setMessage({ ...message(), tools: [agent({ ok: false, ended: 1_000_000 + 45_000 })] });
    equal(meta(), 'looks things up · Explore · failed · 0 steps · 45 s');
    setMessage({ ...message(), tools: [agent({ ok: true, ended: 1_000_400 })] });
    equal(meta(), 'looks things up · Explore · finished · 0 steps', 'under a second is no time worth saying');
    setMessage({ ...message(), tools: [agent({ ok: false, declined: true, ended: 1_000_000 + 45_000 })] });
    equal(meta(), 'looks things up · Explore · declined · 0 steps', 'a refused one never ran');
    setMessage({ ...message(), tools: [{ id: 'ag', name: 'Agent', input: { description: 'Old', prompt: 'x' }, ok: true }] });
    equal(meta(), 'takes care of one part of the work · finished · 0 steps', 'a subagent recorded before the stamps existed shows none');
  } finally {
    dispose();
    root.remove();
  }
});

check('settings_search: the settings operation reads as the changed choice without raw input', () => {
  useLanguage('en');
  deepEqual(toolRow({ id: 'settings-search', name: 'Settings', input: { web_search: 'cached' } }), {
    label: 'Changing web search', detail: t('set.webSearch.cached'),
  });
});

check('settings_search: unknown choices never leak into the settings work log', () => {
  useLanguage('en');
  deepEqual(toolRow({ id: 'bad-settings-search', name: 'Settings', input: { web_search: '<script>not a choice</script>' } }), { label: t('tool.settingsWebSearch'), detail: '' });
  deepEqual(
    toolRow({
      id: 'ps-wrapped',
      name: 'commandExecution',
      input: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe -NoProfile -Command \'[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); $env:RUSTUP_HOME = "E:\\Apps\\rust\\rustup"; cargo t --suite ui\'',
    }),
    { label: t('tool.cmd.test'), detail: 'cargo t --suite ui' },
  );
});

check('worklog: linked child updates and opens from its tool call', () => {
  useLanguage('en');
  const root = document.createElement('div');
  document.body.append(root);
  const [child, setChild] = createSignal<import('../../ui/api.ts').Summary>({ id: 'child', title: 'First title', area: 'project', updatedAt: 0, startedBy: 'lead', childState: 'working', childLine: 'Reading files' });
  const message: Message = { id: 'answer', role: 'assistant', at: 0, status: 'done', text: 'Done.', tools: [{ id: 'call', name: 'Conversation', input: { action: 'start', title: 'First title' }, ok: true, output: 'Started.\n{"childId":"child"}' }] };
  let opened = '';
  const dispose = render(() => createComponent(Thread, { messages: [message], from: 0, conversationId: 'lead', options: [], onBranch: () => {}, get conversations() { return [child()]; }, onOpenChild: (c) => { opened = c.id; } }), root);
  try {
    const row = () => root.querySelector<HTMLButtonElement>('.child-conversation')!;
    ok(row().textContent!.includes('First title') && row().textContent!.includes('Working'));
    setChild({ ...child(), title: 'Renamed', childState: 'waiting', waitingOn: { note: 'Review' }, childLine: 'Ready for review' });
    ok(row().textContent!.includes('Renamed') && row().textContent!.includes('Waiting') && row().textContent!.includes('Review'));
    setChild({ ...child(), startedBy: 'another-lead' });
    equal(root.querySelector('.child-conversation'), null, 'another conversation cannot claim this child');
    setChild({ ...child(), startedBy: 'lead' });
    setChild({ ...child(), archived: true });
    ok(row().textContent!.includes('Archived'));
    row().click();
    equal(opened, 'child');
  } finally { dispose(); root.remove(); }
});

check('worklog: only successful starts with a returned child id link a child', () => {
  const child = { id: 'child', title: 'Child', area: 'project' as const, updatedAt: 0, startedBy: 'lead' };
  for (const tool of [
    { id: 'read', name: 'Conversation', input: { action: 'read', id: 'child' }, ok: true, output: '{"childId":"child"}' },
    { id: 'implicit-read', name: 'Conversation', input: { id: 'child' }, ok: true, output: 'Read.' },
    { id: 'start', name: 'Conversation', input: { action: 'start', id: 'child' }, ok: true, output: 'Started.' },
    { id: 'failed', name: 'Conversation', input: { action: 'start' }, ok: false, output: '{"childId":"child"}' },
  ]) {
    const root = document.createElement('div'); document.body.append(root);
    const message: Message = { id: 'answer', role: 'assistant', at: 0, text: '', status: 'done', tools: [tool] };
    const dispose = render(() => createComponent(Thread, { messages: [message], from: 0, conversationId: 'lead', options: [], onBranch: () => {}, conversations: [child], onOpenChild: () => {} }), root);
    try { equal(root.querySelector('.child-conversation'), null, tool.id); } finally { dispose(); root.remove(); }
  }
});

check('worklog: shell starts link only the confirmed child of this conversation', () => {
  const root = document.createElement('div'); document.body.append(root);
  const [child, setChild] = createSignal<import('../../ui/api.ts').Summary>({ id: 'child', title: 'Child', area: 'project', updatedAt: 0, startedBy: 'lead', childState: 'working' });
  const [tool, setTool] = createSignal<ToolUse>({ id: 'start', name: 'Bash', input: { command: 'faber start Work brief' }, ok: true, output: 'child\n{"event":"conversation_started","childId":"child"}' });
  let opened = '';
  const dispose = render(() => createComponent(Thread, { get messages(): Message[] { return [{ id: 'answer', role: 'assistant', at: 0, text: '', status: 'done', tools: [tool()] }]; }, from: 0, conversationId: 'lead', options: [], onBranch: () => {}, get conversations() { return [child()]; }, onOpenChild: (c) => { opened = c.id; } }), root);
  try {
    const row = () => root.querySelector<HTMLButtonElement>('.child-conversation');
    ok(row()?.textContent?.includes('Working'));
    setTool({ ...tool(), name: 'commandExecution' });
    ok(row(), 'a Codex command links the same child');
    setTool({ ...tool(), output: 'before\n{"childId":"child","event":"conversation_started"}\nafter' });
    ok(row(), 'marker between other output links the child');
    setTool({ ...tool(), output: '{"event":"conversation_started","childId":"other"}\n{"event":"conversation_started","childId":"child"}\ndone' });
    ok(row(), 'the last marker wins');
    setTool({ ...tool(), output: '{"event":"conversation_started","childId":"child"}\n{"event":"conversation_started","childId":"other"}\ndone' });
    equal(row(), null, 'an earlier marker does not override the last');
    setTool({ ...tool(), output: 'prefix {"event":"conversation_started","childId":"child"} suffix' });
    equal(row(), null, 'embedded text is not a marker');
    setTool({ ...tool(), output: '{"event":"conversation_started","childId":"child","extra":true}' });
    equal(row(), null, 'extra fields are not a marker');
    setTool({ ...tool(), output: '{"event":"conversation_started","childId":"child"}\ndone' });
    setChild({ ...child(), childState: 'waiting', waitingOn: { note: 'Review' } });
    ok(row()?.textContent?.includes('Review'));
    row()!.click(); equal(opened, 'child');
    setChild({ ...child(), startedBy: 'other' }); equal(row(), null);
    setChild({ ...child(), startedBy: 'lead' });
    setTool({ ...tool(), ok: false }); equal(row(), null);
    setTool({ ...tool(), ok: true, output: '{"childId":"child"}' }); equal(row(), null);
    setTool({ ...tool(), output: '{"event":"conversation_started","childId":"child"}', name: 'Read' }); equal(row(), null);
  } finally { dispose(); root.remove(); }
});

check('worklog: a finished message keeps the child conversation waiting until its summary changes', async () => {
  useLanguage('en');
  const before = { open: api.open, state: api.state, warm: api.warm, routeDraft: api.routeDraft, setClock: api.setClock, setShellTexts: api.setShellTexts };
  const saved = localStorage.getItem('faber.place');
  const lead: Conversation = { id: 'lead', title: 'Lead', area: 'project', projectId: 'p', createdAt: 0, updatedAt: 1, sessions: {}, messages: [{ id: 'answer', role: 'assistant', at: 0, text: '', status: 'done', tools: [{ id: 'start', name: 'Conversation', input: { action: 'start' }, ok: true, output: '{"childId":"child"}' }] }] };
  const child = { id: 'child', title: 'Child', area: 'project' as const, projectId: 'p', updatedAt: 1, startedBy: 'lead', childState: 'waiting' as const };
  const initial = { conversations: [{ id: lead.id, title: lead.title, area: lead.area, projectId: 'p', updatedAt: 1 }, child], projects: [{ id: 'p', name: 'Project', path: 'E:/project' }], vendors: ['claude'], settings: { setup: 'done', tutorialDone: true, language: 'en', appearance: { base: 'sala' } }, running: { revision: store.list().revision + 1, items: [] }, quotas: [], usage: [], models: [], version: 'test', look: sala({ motion: 'none' }) } as AppState;
  api.open = async () => lead; api.state = async () => initial;
  api.warm = async () => {}; api.routeDraft = async () => {}; api.setClock = async () => {}; api.setShellTexts = async () => {};
  localStorage.setItem('faber.place', JSON.stringify({ area: 'project', projectId: 'p', id: 'lead' }));
  store.offer(initial.running);
  let hear!: (event: AppEvent) => void;
  const root = document.createElement('div'); document.body.append(root);
  const dispose = render(() => createComponent(App, { initial, inbox: { take: (listener) => { if (listener) hear = listener; } } }), root);
  try {
    await new Promise((resolve) => setTimeout(resolve, 30));
    hear({ type: 'message', conversationId: 'child', message: { id: 'child-answer', role: 'assistant', at: 1, text: 'Waiting for my children', status: 'done' } });
    ok(root.querySelector('.child-conversation')?.textContent?.includes('Waiting'), 'a completed turn does not conclude a waiting conversation');
  } finally {
    dispose(); root.remove(); Object.assign(api, before);
    store.offer({ revision: store.list().revision + 1, items: [] });
    if (saved === null) localStorage.removeItem('faber.place'); else localStorage.setItem('faber.place', saved);
  }
});

check('timeline: words, thoughts, steps and agents keep their places and unchanged objects', () => {
  const tools: ToolUse[] = [
    { id: 'read', name: 'Read', input: {}, at: 3, ok: true },
    { id: 'agent', name: 'Agent', input: {}, at: 3, ok: true },
    { id: 'run', name: 'Bash', input: {}, at: 6, ok: true },
  ];
  const m: Message = { id: 't', role: 'assistant', at: 0, text: 'oneTWOend', tools, thinking: 'firstsecond',
    thinkingMarks: [{ from: 0, at: 3, steps: 0 }, { from: 5, at: 3, steps: 1 }] };
  const parts = timeline(m, m.text);
  deepEqual(parts.map((p) => p.kind), ['text', 'steps', 'agent', 'text', 'steps', 'text']);
  const first = parts[1]!;
  ok(first.kind === 'steps');
  if (first.kind === 'steps') deepEqual(first.items.map((item) => item.kind === 'thought' ? item.text : item.tool.id), ['first', 'read', 'second']);
  const kept = keepParts(parts, timeline(m, m.text));
  equal(kept, parts, 'an unchanged timeline retains its array');
  const grown = keepParts(parts, timeline({ ...m, text: m.text + '!' }, m.text + '!'));
  equal(grown[1], parts[1], 'unchanged steps keep their object');
  equal(grown[2], parts[2], 'the agent keeps its object');
  ok(grown[5] !== parts[5], 'the grown words get a new object');
  for (const end of [undefined, 3]) {
    const old = timeline({ ...m, thinking: '', thinkingMarks: [], activityEnd: end, tools: tools.filter((tool) => tool.name !== 'Agent').map(({ at: _at, ...tool }) => tool) }, m.text);
    deepEqual(old.map((p) => p.kind), end ? ['text', 'steps', 'text'] : ['steps', 'text']);
    const steps = old.find((p) => p.kind === 'steps');
    ok(steps?.kind === 'steps' && steps.items.length === 2, 'all old steps stay together at the old boundary');
  }
});

check('timeline: nested helpers stay beside their ancestor before the next step', () => {
  const m: Message = { id: 'nested', role: 'assistant', at: 0, text: 'before after', tools: [
    { id: 'parent', name: 'Agent', input: {}, at: 6 },
    { id: 'next', name: 'Read', input: {}, at: 6 },
    { id: 'child', name: 'Agent', input: {}, parent: 'parent' },
    { id: 'grandchild', name: 'Task', input: {}, parent: 'child' },
    { id: 'child-work', name: 'Read', input: {}, parent: 'child' },
  ] };
  const parts = timeline(m, m.text);
  deepEqual(parts.map((part) => part.kind === 'agent' ? part.tool.id : part.kind), ['text', 'parent', 'child', 'grandchild', 'steps', 'text']);
});

check('worklog: completed steps use past tense and summaries count ended work', () => {
  useLanguage('en');
  const read: ToolUse = { id: 'r', name: 'Read', input: { file_path: 'a' }, ok: true };
  const run: ToolUse = { id: 'c', name: 'Bash', input: { command: 'test' }, ok: true };
  equal(toolRow(read).label, t('tool.read'));
  equal(toolRow(read, true).label, t('step.read'));
  equal(toolRow(run, true).label, t('step.command'));
  equal(stepsSummary([read, run, { ...read, id: 'pending', ok: undefined }, { id: 'other', name: 'Unknown', input: {}, ok: false }]),
    'Read 1 file · Ran 1 command · 1 other step');
  equal(stepsSummary([{ ...run, ok: undefined }]), '');
  equal(stepsSummary([{ ...run, ok: undefined }], true), '1 step', 'a step cut with its reply still has words, and is never told as done');
  const write = (id: string, more: Partial<ToolUse>): ToolUse => ({ id, name: 'Write', input: { file_path: `${id}.txt`, content: 'x' }, ...more });
  equal(stepsSummary([write('a', { ok: true }), write('b', { ok: false, declined: true })]), 'Changed 1 file · 1 other step', 'a write the person denied changed no file');
});

check('worklog: automatic decisions show the actor mark and keep their words', () => {
  const route = { kind: 'route', actor: { who: 'ai', vendor: 'codex', role: 'router' }, what: 'act.route.chose', params: { model: 'A', effort: 'medium' } } as const;
  const root = document.createElement('div'); document.body.append(root);
  const dispose = render(() => [
    createComponent(FaberActs, { acts: [{ kind: 'wake', actor: { who: 'faber' }, what: 'wake.keepGoing' }, route] }),
    createComponent(FaberActs, { acts: [route] }),
  ], root);
  try {
    const lines = root.querySelectorAll('.faber-act-group > summary');
    equal(lines.length, 2);
    ok(lines[0]?.querySelector('.mk-faber'), 'Faber and the router together: Faber’s mark');
    ok(lines[1]?.querySelector('.mk.codex'), 'the router alone: its own mark');
    ok(lines[0]?.textContent && lines[1]?.textContent);
  } finally { dispose(); root.remove(); }
});

// Boards 4-11 and 4-12: the work summary counts the tests that passed, from the newest run of each check command.
check('worklog: the tests that passed are counted from the latest run of each check', () => {
  const run = (id: string, command: string, output: string, ok = true): ToolUse => ({ id, name: 'Bash', input: { command }, check: true, ok, output });
  equal(testsPassed([run('a', 'npm test', ' Test Files  3 passed (3)\n      Tests  12 passed (12)')]), 12, 'vitest says the tests, after the files');
  equal(testsPassed([run('a', 'npm test', 'Tests  3 passed'), run('b', 'npm test', 'Tests  5 passed')]), 5, 'a check run again counts once, as its newest run');
  equal(testsPassed([run('a', 'npm test', 'Tests  3 passed'), run('b', 'cargo test', 'test result: ok. 4 passed; 0 failed')]), 7, 'two checks add up');
  equal(testsPassed([run('a', 'node --test', '# pass 6')]), 6, "node's test runner");
  equal(testsPassed([run('a', 'npm test', 'Tests  3 passed', false)]), undefined, 'a failed check is never a pass count');
  equal(testsPassed([run('a', 'npm run lint', 'all clean')]), undefined, 'a check with no count says nothing');
  equal(testsPassed([{ id: 'x', name: 'Bash', input: { command: 'ls' }, ok: true, output: '2 passed' }]), undefined, 'a command that is no check never counts');
});

// Board 4-12: a reply at work keeps its steps open under "Task steps" with the tests that passed, and its helpers read as a
// table: who runs each, what it does now or found, and where it stands; copy and more stay in the header.
check('worklog: a reply at work shows its steps open and its helpers as a table', () => {
  useLanguage('en');
  const root = document.createElement('div');
  document.body.append(root);
  const agent = (id: string, title: string): ToolUse => ({ id, name: 'Agent', input: { description: title, subagent_type: 'general-purpose' } });
  const [message, setMessage] = createSignal<Message>({
    id: 'run', role: 'assistant', at: 0, status: 'streaming', text: '', vendor: 'claude',
    tools: [
      { id: 'r', name: 'Read', input: { file_path: 'ui/Login.tsx' }, ok: true },
      { id: 't', name: 'Bash', input: { command: 'npm test' }, check: true, ok: true, output: 'Tests  8 passed (8)' },
      agent('a1', 'Review the OAuth flow'),
      { ...agent('a2', 'Write the screen tests'), ok: true, output: '4 new tests passed', facts: { checks: 1, failed: 0 } },
      { id: 'a1-now', name: 'Read', input: { file_path: 'ui/auth/google.ts' }, parent: 'a1' },
    ],
  });
  const dispose = render(() => createComponent(Thread, { get messages() { return [message()]; }, from: 0, conversationId: 'run', options: [], onBranch: () => {} }), root);
  try {
    const head = () => root.querySelector<HTMLButtonElement>('.steps-head')!;
    equal(head().getAttribute('aria-expanded'), 'true', 'the steps of a reply at work are open');
    ok(root.querySelector('.steps-list'), 'and listed');
    equal(head().querySelector('.steps-title')?.textContent, t('steps.title'));
    equal(head().querySelector('.steps-tally')?.textContent, t('steps.passed', { n: 8 }));
    equal(root.querySelector('.steps-disclosure'), null, 'no collapse word while it works');
    ok(root.querySelector('.answer-header-actions .answer-more'), 'more stays in the header while it works');
    ok(root.querySelector('.agents-step'), 'the helpers are one more step');
    equal(root.querySelector('.agents-head > span')?.textContent, `${t('agents.running', { n: 1 })} · ${t('agents.ready', { n: 1 })}`);
    ok(root.querySelector('.agents-activity'), 'their activity is one click away');
    const rows = [...root.querySelectorAll('.agents .agent')];
    equal(rows.length, 2);
    equal(rows[0]!.querySelector('.agent-ai')?.textContent, `Claude · ${t('agent.why.general')}`, 'a subagent is run by the reply’s own AI, and says what it was called for');
    ok(rows[0]!.querySelector('.agent-now')?.textContent?.includes('google.ts'), 'a working one says what it does now');
    equal(rows[0]!.querySelector('.agent-meta')?.textContent, t('agent.row.running'));
    equal(rows[1]!.querySelector('.agent-meta')?.textContent, t('agent.row.ready'));
    ok(rows[1]!.getAttribute('title')?.includes(t('agent.checked')), 'ready only once its checks passed; its kind and word move to the row title');
    const before = message();
    setMessage({ ...before, status: 'stopped', tools: [...before.tools!, agent('a3', 'Check the styles')] });
    equal(root.querySelector('.agents-head > span')?.textContent, `${t('agents.ready', { n: 1 })} · ${t('agents.stopped', { n: 2 })}`, 'helpers Stop cut off are not counted as finished');
    setMessage({ ...before, tools: before.tools!.map((tool) => tool.id === 'a1' ? { ...tool, ok: false } : tool) });
    equal(root.querySelector('.agents-head > span')?.textContent, `${t('agents.ready', { n: 1 })} · ${t('agents.failed', { n: 1 })}`);
    setMessage(before);
    setMessage({ ...message(), status: 'done' });
    equal(head().getAttribute('aria-expanded'), 'false', 'an ended reply folds its steps');
    ok(root.querySelector('.steps-disclosure'), 'and offers to open them');
    head().click();
    ok(root.querySelector('.steps-list'), 'a click opens them');
    head().click();
    equal(root.querySelector('.steps-list'), null, 'and closes them');
  } finally {
    dispose();
    root.remove();
  }
});
