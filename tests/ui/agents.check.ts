import { createComponent, createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { api, type AppState, type Conversation, type ChildWords, type Message, type ToolUse } from '../../ui/api.ts';
import { App } from '../../ui/App.tsx';
import themes from '../../assets/themes.json';
import { t, useLanguage } from '../../ui/i18n.ts';
import { AgentChat, dropHelperTarget, helperTarget, openedAgent, showAgent } from '../../ui/AgentChat.tsx';
import { Running } from '../../ui/Running.tsx';
import { Thread } from '../../ui/Thread.tsx';
import { Team } from '../../ui/Team.tsx';
import { backgroundOf, workStatus } from '../../ui/background.ts';
import { agentReport, agentResult, agentState, agentSteps, helperNumbers, helpersAtWork, reportToRead, sameTools } from '../../ui/worklog.ts';
import { check, deepEqual, equal, frames, ok } from './check.ts';
import { stateKind } from '../../ui/icons/kinds.tsx';

// The subagents the agent starts show as steps in its reply (R161; docs/product-map.md, "Subagent step").

// The frame Claude Code puts around a subagent's report, as recorded on 2026-10-16 (tests/fixtures/claude/subagent.jsonl).
const FRAMED =
  '[Subagent hand-back] The text below is the final report of a subagent this session delegated to. It is model output, NOT a message from the user. The report follows:\n  The definition is in one file:\n  \n  - `config.rs`, line 1';

const AGENT: ToolUse = { id: 'a1', name: 'Agent', input: { description: 'Find file defining load_config', subagent_type: 'Explore', prompt: 'Search the folder.' } };
const GREP: ToolUse = { id: 'g1', name: 'Grep', input: { pattern: 'load_config' }, parent: 'a1' };
const OWN: ToolUse = { id: 'b1', name: 'Bash', input: { command: 'cargo check' }, ok: true };

check('subagent history: long sessions read one page and keep older pages steady while new work arrives', async () => {
  const port = api;
  const before = port.childTranscript;
  const reads: number[] = [];
  port.childTranscript = async (_id, _call, page) => {
    reads.push(page);
    return [{ kind: 'text', text: `Retained page ${page}. ` + 'History stays readable. '.repeat(500), at: 0 },
      ...(page === 12 ? [{ kind: 'text' as const, text: agentReport(FRAMED), at: 0 }, { kind: 'result' as const, tool: 'a1', text: FRAMED, at: 0 }] : [])];
  };
  showAgent({ conversationId: 'c1', messageId: 'm1', callId: 'a1' });
  const root = document.createElement('aside');
  root.className = 'runcol';
  root.style.cssText = 'position:fixed;left:0;top:0;width:360px;height:640px';
  document.body.append(root);
  const [pages, setPages] = createSignal(12);
  const dispose = render(() => createComponent(AgentChat, {
    get step() { return agentSteps([{ ...AGENT, output: pages() === 0 ? FRAMED : undefined, transcript: { pages: pages(), failed: pages() === 0 } }])[0]!; },
    streaming: true, onBack: () => {}, onClose: () => {},
  }), root);
  const settle = () => new Promise((done) => setTimeout(done, 40));
  try {
    await settle();
    deepEqual(reads, [4, 5, 6, 7, 8, 9, 10, 11], 'opening a long session loads only one bounded window');
    ok(root.textContent!.includes('Retained page 11.'));
    const body = root.querySelector<HTMLElement>('.side-body')!;
    ok(body.scrollTop > 0 && body.scrollHeight - body.scrollTop - body.clientHeight < 2, 'the live reader opens at its latest visible output');
    root.querySelector<HTMLElement>('.side-said')!.style.paddingBlockEnd = '160px';
    await settle();
    ok(body.scrollHeight - body.scrollTop - body.clientHeight < 2, 'a late content resize keeps the live tail visible');
    root.querySelector<HTMLButtonElement>('[data-history="older"]')!.click();
    await settle();
    deepEqual(reads, [4, 5, 6, 7, 8, 9, 10, 11, 0, 1, 2, 3]);
    setPages(13);
    await settle();
    deepEqual(reads, [4, 5, 6, 7, 8, 9, 10, 11, 0, 1, 2, 3], 'new output never replaces the older page being read');
    ok(root.textContent!.includes('Retained page 1.'));
    equal(root.querySelector('.agent-pages .side-meta')?.textContent, 'Sections 1–4 of 13', 'the label describes the exact window while work grows');
    root.querySelector<HTMLButtonElement>('[data-history="latest"]')!.click();
    await settle();
    deepEqual(reads, [4, 5, 6, 7, 8, 9, 10, 11, 0, 1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12]);
    equal(root.querySelectorAll('.side-said').length, 8, 'old pages leave the DOM');
    ok(root.textContent!.includes('Retained page 12.'));
    ok(root.querySelector('.agent-report'), 'the final report keeps the usual Markdown reader');
    ok(!root.textContent!.includes('[Subagent hand-back]'), 'internal delivery framing never becomes user-facing text');
    const stable = [...root.querySelectorAll('.side-said')].find((node) => node.textContent?.includes('Retained page 6.'));
    setPages(14);
    await settle();
    equal(reads.at(-1), 13, 'only the newly appended immutable page is read');
    equal([...root.querySelectorAll('.side-said')].find((node) => node.textContent?.includes('Retained page 6.')), stable, 'new work keeps the existing text nodes in place');
    const heard = reads.length;
    // Exercise page pinning without a native wheel scroll racing the explicit reset below.
    const wheel = new WheelEvent('wheel', { deltaY: -60, bubbles: true, cancelable: true });
    wheel.preventDefault();
    root.querySelector('.side-said')!.dispatchEvent(wheel);
    setPages(15);
    await settle();
    equal(reads.length, heard, 'scrolling up pins the current window instead of evicting text being read');
    body.scrollTop = 0; body.dispatchEvent(new Event('scroll'));
    root.querySelector<HTMLElement>('.side-said')!.style.paddingBlockEnd = '320px';
    await settle();
    ok(body.scrollTop < 2, 'a late resize never pulls a pinned reader back to the end');
    const latest = root.querySelector<HTMLButtonElement>('.toend')!;
    ok(latest, 'the usual Latest action remains available while reading up');
    const bounds = latest.getBoundingClientRect(), view = body.getBoundingClientRect();
    ok(bounds.top >= view.top && bounds.bottom <= view.bottom, 'Latest stays visible instead of sitting below the long history');
    latest.click();
    await settle();
    equal(reads.at(-1), 14, 'Latest loads the newest retained output');
    ok(body.scrollHeight - body.scrollTop - body.clientHeight < 2, 'Latest returns to the end after its read completes');
    port.childTranscript = async () => { throw new Error('error.store.read'); };
    root.querySelector<HTMLButtonElement>('[data-history="older"]')!.click();
    await settle();
    ok(root.querySelector('[role="alert"]'), 'a read error is shown inside the reader');
    ok(!root.querySelector('[role="alert"]')!.textContent!.includes('error.store.read'), 'the read error uses the selected language');
    ok(root.querySelector('[data-history="retry"]'), 'the person can retry without reopening the conversation');
    let retries = 0;
    port.childTranscript = async () => { retries++; return [{ kind: 'text', text: 'Recovered history.', at: 0 }]; };
    const retry = root.querySelector<HTMLButtonElement>('[data-history="retry"]')!;
    retry.click(); retry.click();
    await settle();
    equal(retries, 7, 'repeated activation reads the selected window once');
    ok(root.textContent?.includes('Recovered history.'));
    equal(root.querySelector('[role="alert"]'), null, 'successful retry clears the read error');
    setPages(0);
    await settle();
    ok(root.querySelector('.agent-report'), 'a failed first save keeps the available preview readable');
    ok(root.querySelector('[role="alert"]'), 'a failed first save explains that its history is incomplete');
  } finally {
    dispose(); root.remove(); port.childTranscript = before; showAgent(undefined);
  }
});

check('subagent history: a paused arrival keeps Latest inside the reader viewport', async () => {
  const before = api.childTranscript;
  api.childTranscript = async (_id, _call, page) => [{ kind: 'text', text: `Synthetic page ${page}. ` + 'Retained history. '.repeat(500), at: 0 }];
  const root = document.createElement('aside');
  root.className = 'runcol';
  root.dataset.motion = 'full';
  root.style.cssText = 'position:fixed;left:0;top:0;width:360px;height:640px';
  root.addEventListener('faber-motion', (event) => {
    const target = event.target;
    if (target instanceof HTMLElement && target.tagName === 'SECTION' && target.querySelector('.agent-pages')) {
      // A hidden webview may hold an arrival indefinitely; the reader must stay usable during it.
      for (const animation of target.getAnimations()) animation.pause();
    }
  });
  document.body.append(root);
  showAgent({ conversationId: 'synthetic-paused-reader', messageId: 'm1', callId: 'a1' });
  const dispose = render(() => createComponent(AgentChat, {
    step: agentSteps([{ ...AGENT, transcript: { pages: 12, failed: false } }])[0]!,
    streaming: true, onBack: () => {}, onClose: () => {},
  }), root);
  const settle = () => new Promise((done) => setTimeout(done, 40));
  try {
    await settle();
    const body = root.querySelector<HTMLElement>('.side-body')!;
    const wheel = new WheelEvent('wheel', { deltaY: -60, bubbles: true, cancelable: true });
    wheel.preventDefault();
    root.querySelector('.side-said')!.dispatchEvent(wheel);
    body.scrollTop = 0; body.dispatchEvent(new Event('scroll'));
    await settle();
    const latest = root.querySelector<HTMLButtonElement>('.toend');
    ok(latest, 'Latest is available while reading retained history');
    const bounds = latest.getBoundingClientRect(), view = body.getBoundingClientRect();
    ok(bounds.top >= view.top && bounds.bottom <= view.bottom, 'a paused arrival never puts Latest below the retained history');
    latest.click();
    await settle();
    ok(body.scrollHeight - body.scrollTop - body.clientHeight < 2, 'Latest still returns to the live tail');
  } finally {
    dispose(); root.remove(); api.childTranscript = before; showAgent(undefined);
  }
});

check('subagent history: new pages and save failures reach an already open reader', () => {
  const call = { ...AGENT, transcript: { pages: 1, failed: false } };
  equal(sameTools([call], [{ ...call, transcript: { pages: 2, failed: false } }]), false);
  equal(sameTools([call], [{ ...call, transcript: { pages: 1, failed: true } }]), false);
});

check('subagent history: a reused call id never reuses another conversation page', async () => {
  const before = api.childTranscript;
  api.childTranscript = async (id) => [{ kind: 'text', at: 0, text: `History owned by ${id}.` }];
  const root = document.createElement('aside'); document.body.append(root);
  showAgent({ conversationId: 'first-owner', messageId: 'm1', callId: 'a1' });
  const dispose = render(() => createComponent(AgentChat, { step: agentSteps([{ ...AGENT, transcript: { pages: 1, failed: false } }])[0]!, streaming: true, onBack: () => {}, onClose: () => {} }), root);
  try {
    await new Promise((done) => setTimeout(done, 30));
    ok(root.textContent?.includes('History owned by first-owner.'));
    showAgent({ conversationId: 'second-owner', messageId: 'm1', callId: 'a1' });
    ok(!root.textContent?.includes('History owned by first-owner.'), 'a pending read never flashes the previous conversation');
    await new Promise((done) => setTimeout(done, 30));
    ok(root.textContent?.includes('History owned by second-owner.'), 'page reuse is scoped to the owning conversation');
    ok(!root.textContent?.includes('History owned by first-owner.'));
  } finally { dispose(); root.remove(); api.childTranscript = before; showAgent(undefined); }
});

check('subagent history: the real reader includes a background task step from a later turn', async () => {
  const conversation: Conversation = { id: 'history-turns', title: 'Synthetic helper history', area: 'chat', sessions: {}, createdAt: 0, updatedAt: 1,
    messages: [
      { id: 'm1', role: 'assistant', text: 'First answer.', at: 0, status: 'done', vendor: 'claude', tools: [{ ...AGENT, transcript: { pages: 1, failed: false } }] },
      { id: 'm2', role: 'assistant', text: 'Second answer.', at: 1, status: 'done', vendor: 'claude', tools: [{ ...GREP, id: 'later', input: { pattern: 'retained-neighbour' } }] },
    ] };
  const effects = { ambient: false, texture: false, glow: false };
  const initial: AppState = { vendors: ['claude'], models: [], quotas: [], projects: [], version: '0.0.0', running: { revision: 0, items: [] },
    conversations: [{ id: conversation.id, title: conversation.title, area: 'chat', updatedAt: 1 }],
    settings: { setup: 'done', tutorialDone: true, language: 'en', appearance: { base: 'sala' } },
    look: { vars: themes.css.base, scheme: 'dark', motion: 'none', effects, checks: [], notices: [],
      appearance: { base: 'sala', ground: 'sala', accent: '#f3f0e8', textFont: 'archivo', headingFont: 'narrow', textSize: 14, density: 1, corners: 1, motion: 'none', effects } } };
  const before = { open: api.open, setClock: api.setClock, childTranscript: api.childTranscript, notesSeen: api.notesSeen };
  const place = localStorage.getItem('faber.place');
  api.open = async () => conversation; api.setClock = async () => {}; api.notesSeen = async () => Number.MAX_SAFE_INTEGER;
  api.childTranscript = async () => [{ kind: 'tool', tool: 'later', text: '', at: 0 }];
  localStorage.setItem('faber.place', JSON.stringify({ area: 'chat', id: conversation.id }));
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;inset:0';
  document.body.append(root);
  const dispose = render(() => createComponent(App, { initial, inbox: { take: () => {} } }), root);
  try {
    await new Promise((done) => setTimeout(done, 50));
    showAgent({ conversationId: conversation.id, messageId: 'm1', callId: 'a1' });
    await new Promise((done) => setTimeout(done, 50));
    ok(root.querySelector('.side-body')?.textContent?.includes('retained-neighbour'), 'a later-turn step is visible inside its original helper session');
  } finally {
    showAgent(undefined); dispose(); root.remove(); Object.assign(api, before);
    if (place === null) localStorage.removeItem('faber.place'); else localStorage.setItem('faber.place', place);
  }
});

check('why a helper ended reads in the language of the person, never as the note written for the main AI', async () => {
  await useLanguage('pt-BR');
  equal(reportToRead('The helper stopped: No reviewer model is connected. Disclose an unavailable optional review in result.'), 'Nenhuma outra IA que possa fazer isso está conectada agora.');
  equal(reportToRead('The helper stopped: that AI has no quota left right now (error.quotaOut).'), 'Essa IA está sem cota agora.');
  equal(reportToRead('Metade.\n\nThe helper stopped before it finished: api_error.'), 'Metade.\n\nEste ajudante terminou sem resposta. A IA principal soube o motivo e decide o que fazer.');
  equal(reportToRead('A plain report.'), 'A plain report.');
  await useLanguage('en');
});

check('subagent step: the report loses the hand-back frame and its indent, and an unframed report stays as it is', () => {
  equal(agentReport(FRAMED), 'The definition is in one file:\n\n- `config.rs`, line 1');
  equal(agentReport('  plain report \n'), 'plain report');
  equal(agentReport(undefined), '');
  const cut = 'Half done.\n\nThe helper stopped before it finished: the person stopped this helper.\n\nFor interrupted edits, inspect the same folder before recovery.';
  equal(agentReport(cut, true), 'Half done.', 'a stopped one shows its words only');
  equal(agentReport(cut), 'Half done.\n\nThe helper stopped before it finished: the person stopped this helper.', 'a failed one keeps why, never the words for the AI');
  const step = { call: { id: 'h', name: 'Helper', input: {}, ok: false, interrupted: true }, tools: [] } as unknown as Parameters<typeof agentState>[0];
  equal(agentState(step, true), 'stopped', 'a stopped helper is not a failed one');
});

check('subagent step: each agent call collects the tools its subagent ran, and one with no title is named by its place', () => {
  useLanguage('en');
  const steps = agentSteps([OWN, AGENT, GREP, { id: 'a2', name: 'Task', input: { prompt: 'Review the diff for mistakes.' } }]);
  deepEqual(steps.map((s) => [s.title, s.named, s.kind, s.tools.map((t) => t.id)]), [
    ['Find file defining load_config', 'Find file defining load_config', 'Explore', ['g1']],
    ['Helper 2', '', '', []],
  ]);
  deepEqual(agentSteps(undefined), []);
  // Each nested agent owns its work; its parent retains the handoff without claiming the child's steps.
  const child: ToolUse = { id: 'a3', name: 'Agent', input: { description: 'Inspect parser' }, parent: 'a1' };
  const nested = agentSteps([AGENT, child, { id: 'r1', name: 'Read', input: {}, parent: 'a3' }]);
  deepEqual(nested.map((s) => [s.title, s.tools.map((t) => t.id)]), [['Find file defining load_config', ['a3']], ['Inspect parser', ['r1']]]);
  equal(nested[1]!.parent?.id, 'a1', 'the nested view can return to the parent task');
  const background = agentSteps([{ ...AGENT, input: { run_in_background: true } }, child]);
  equal(agentState(background[1]!, false), 'background', 'a child of a background task remains at work after the parent reply ends');
  const cycle = agentSteps([{ ...AGENT, parent: 'a3' }, child]);
  equal(cycle.length, 2, 'malformed ancestry is bounded and does not hide either task');
});

check('subagent in the column: a nested handoff opens its own session and returns to its parent', () => {
  useLanguage('en');
  const childTitle = 'Inspect parser ' + 'deeply/nested/long-name/'.repeat(12);
  const child: ToolUse = { id: 'nested', name: 'Agent', parent: 'a1', input: { description: childTitle, prompt: 'Read parser.rs.' } };
  const steps = agentSteps([AGENT, child, { id: 'read', name: 'Read', parent: 'nested', input: { file_path: 'parser.rs' } }]);
  const root = document.createElement('aside');
  root.className = 'runcol';
  root.style.cssText = 'position:fixed;left:0;top:0;width:300px;height:640px';
  document.body.append(root);
  let backs = 0;
  showAgent({ conversationId: 'nested-test', messageId: 'reply', callId: 'a1' });
  const dispose = render(() => createComponent(AgentChat, {
    get step() { return steps.find((s) => s.call.id === openedAgent()?.callId)!; },
    streaming: true, onBack: () => { backs++; }, onClose: () => {},
  }), root);
  try {
    const handoff = root.querySelector<HTMLButtonElement>('.agent-handoff');
    ok(handoff, 'a delegated task is an actual button');
    equal(getComputedStyle(handoff!).whiteSpace, 'normal', 'a long task title wraps');
    ok(handoff!.scrollWidth <= handoff!.clientWidth + 1, 'the delegated task button has no hidden sideways text');
    ok(handoff!.getBoundingClientRect().right <= root.getBoundingClientRect().right, 'the button stays inside the column');
    handoff!.click();
    equal(openedAgent()?.callId, 'nested');
    equal(root.querySelector('h2')!.textContent, childTitle);
    ok(root.querySelector('.side-brief')!.textContent!.includes('Read parser.rs.'));
    root.querySelector<HTMLButtonElement>('.back')!.click();
    equal(openedAgent()?.callId, 'a1', 'back returns to the task that delegated this one');
    equal(backs, 0, 'the running list is not opened instead of the parent');
    root.querySelector<HTMLButtonElement>('.back')!.click();
    equal(backs, 1, 'a root task still returns to the running list');
  } finally { dispose(); root.remove(); showAgent(undefined); }
});

check('subagent step: a running helper is its own row in the reply, apart from the agent’s own steps, and opens in the running column', async () => {
  useLanguage('en');
  const root = document.createElement('div');
  // On screen, measured after a frame: until then WebKit skips the reply (`.ai` has content-visibility: auto), lays it out
  // at its 240 px placeholder and stretches the row to fill it (69.9 px in WebKit, 40.8 px drawn; macOS saw 69.5, 62.125).
  root.style.cssText = 'position:fixed;left:0;right:0;top:0';
  document.body.append(root);
  const [message, setMessage] = createSignal<Message>({ id: 'sub', role: 'assistant', at: 0, status: 'streaming', text: '', tools: [OWN, AGENT, GREP] });
  const dispose = render(
    () => createComponent(Thread, { get messages() { return [message()]; }, from: 0, conversationId: 'sub', options: [], onBranch: () => {} }),
    root,
  );
  try {
    const row = () => root.querySelector<HTMLButtonElement>('.agents .agent')!;
    equal(root.querySelectorAll('.agents .agent').length, 1);
    equal(row().dataset.state, 'running');
    ok(row().querySelector('.st-working'), 'a running helper shows the working ring');
    equal(row().querySelector('b')!.textContent, 'Find file defining load_config');
    equal(row().querySelector('.agent-meta')!.textContent, t('agent.row.running'), 'the table says where it stands');
    equal(row().title, 'looks things up · Explore · working · 1 step', 'its kind and steps are in the row title');
    ok(row().querySelector('.agent-now')?.textContent?.includes('load_config'), 'the main thread shows the helper current task');
    await frames();
    const workingHeight = row().getBoundingClientRect().height;
    setMessage({ ...message(), tools: [OWN, AGENT, { ...GREP, ok: true }] });
    equal(row().getBoundingClientRect().height, workingHeight, 'the row keeps its height between observed tool steps');
    ok(row().querySelector('.agent-now')?.textContent?.includes(t('agent.done')), 'the latest completed step is labelled honestly');
    root.style.width = '420px';
    setMessage({ ...message(), tools: [OWN, AGENT, { ...GREP, id: 'g2', input: { pattern: 'load_config ' + 'long-path/'.repeat(30) }, ok: true }] });
    const caption = row().querySelector<HTMLElement>('.agent-now')!;
    const status = document.createRange();
    const at = caption.textContent!.lastIndexOf(t('agent.done'));
    status.setStart(caption.firstChild!, at); status.setEnd(caption.firstChild!, at + t('agent.done').length);
    ok(status.getBoundingClientRect().right <= caption.getBoundingClientRect().right, 'a long detail cannot hide the completed state beyond the ellipsis');
    root.style.width = '';
    setMessage({ ...message(), tools: [OWN, AGENT, GREP] });
    equal(root.querySelectorAll('.steps .step').length, 1, 'only the agent’s own tool is in its steps');
    setMessage({ ...message(), tools: [OWN, AGENT, GREP, { id: 'nested', name: 'Agent', input: { description: 'Inspect parser' }, parent: 'a1' }, { id: 'read', name: 'Read', input: { file_path: 'parser.rs' }, parent: 'nested' }] });
    equal(root.querySelectorAll('.agents .agent').length, 2, 'a nested task has its own clickable row');
    const childRow = root.querySelectorAll<HTMLButtonElement>('.agents .agent')[1]!;
    ok(childRow.querySelector('.agent-now')!.textContent!.includes('parser.rs'));
    childRow.click();
    equal(openedAgent()?.callId, 'nested', 'the main thread opens the child, not its parent');
    showAgent(undefined);
    setMessage({ ...message(), tools: [OWN, AGENT, GREP] });
    equal(row().getAttribute('aria-current'), null);
    row().click();
    deepEqual(openedAgent(), { conversationId: 'sub', messageId: 'sub', callId: 'a1' }, 'a click opens the subagent in the column');
    equal(row().getAttribute('aria-current'), 'true', 'the row open in the column is marked');
    // The row survives the helper's progress, so it stays marked.
    const before = row();
    setMessage({ ...message(), tools: [OWN, { ...AGENT, ok: true, output: FRAMED }, { ...GREP, ok: true }] });
    equal(row(), before);
    equal(row().dataset.state, 'done');
    equal(row().querySelector('.agent-now')!.textContent, 'The definition is in one file:', 'completed work shows what it found, never a stale current task');
    equal(row().getAttribute('aria-current'), 'true');
    showAgent(undefined);
    equal(row().getAttribute('aria-current'), null);
    setMessage({ ...message(), status: 'stopped', tools: [OWN, AGENT, GREP] });
    equal(row().dataset.state, 'stopped', 'a helper that never finished is not shown as working once the reply ended');
    equal(row().querySelector('.st-working'), null);
    // A refusal is not a failure, and a helper sent to the background keeps working after the reply ends.
    setMessage({ ...message(), tools: [{ ...AGENT, ok: false, declined: true, output: 'The user declined.' }] });
    equal(row().dataset.state, 'declined');
    equal(row().title, 'looks things up · Explore · declined · 0 steps');
    equal(row().querySelector('.agent-meta')!.textContent, t('agent.declined'));
    setMessage({ ...message(), tools: [{ ...AGENT, input: { ...(AGENT.input as object), run_in_background: true } }] });
    equal(row().dataset.state, 'background');
    ok(row().querySelector('.st-working'), 'a background helper still shows the working ring');
    setMessage({ ...message(), status: 'done', tools: [{ ...AGENT, input: { ...(AGENT.input as object), run_in_background: true }, interrupted: true }] });
    equal(row().dataset.state, 'stopped', 'a restored background helper has no live owner');
    equal(row().querySelector('.st-working'), null);
    equal(row().querySelector('.agent-now'), null);
  } finally {
    dispose();
    root.remove();
  }
});

// R161: a helper from the other AI (Faber's own `Helper` tool) is the same kind of step, named by its title and by the AI that ran it.
const HELPER: ToolUse = { id: 'h1', name: 'Helper', input: { title: 'Review the parser', brief: 'Read parser.rs and list mistakes.' } };
const HELPER_RUN: ToolUse = { id: 'c1', name: 'commandExecution', input: 'rg -n parse', parent: 'h1', ok: true };

check('helper step: a helper call collects the other AI’s commands, is named by its title, and its kind is the AI that ran it', () => {
  const steps = agentSteps([OWN, HELPER, HELPER_RUN], 'Codex');
  deepEqual(steps.map((s) => [s.title, s.kind, s.helper, s.tools.map((t) => t.id)]), [['Review the parser', 'Codex', true, ['c1']]]);
  deepEqual(agentSteps([{ ...HELPER, input: { brief: 'Read parser.rs and list mistakes.' } }], 'Codex')[0].title, 'Helper 1');
  equal(agentSteps([AGENT], 'Codex')[0].helper, false);
});

check('helper row shows the selected model and effort', () => {
  useLanguage('en');
  const acts: NonNullable<Message['acts']> = [{ kind: 'helper', actor: { who: 'ai', vendor: 'claude', model: 'claude-haiku-5-5', role: 'helper' }, what: 'act.helper.started', params: { call: 'h1', effort: 'medium', job: 'read' } }];
  const root = document.createElement('div');
  document.body.append(root);
  const message: Message = { id: 'help', role: 'assistant', at: 0, status: 'done', vendor: 'claude', text: 'Done.', tools: [HELPER], acts };
  const dispose = render(() => createComponent(Team, { members: agentSteps(message.tools, 'Codex', undefined, undefined, acts), streaming: false, lead: 'claude', conversationId: 'help', messageId: 'help' }), root);
  try {
    root.querySelector<HTMLButtonElement>('.team-fold')!.click();
    ok(root.querySelector('.team-model')!.textContent!.includes('Haiku 5.5 · Medium'));
    equal(root.querySelector('.team-deliveries .team-job'), null, 'deliveries keep the model, with no repeated job label');
    equal(root.querySelector('.team-state')!.textContent, 'stopped', 'an old unfinished call keeps its stopped state');
  } finally {
    dispose();
    root.remove();
  }
});

check('helper step: in a reply on Claude Code the helper row names Codex, and its report is the helper’s own words', async () => {
  useLanguage('en');
  const root = document.createElement('div');
  document.body.append(root);
  const tools = [OWN, { ...HELPER, ok: true, output: 'Two mistakes in parser.rs.' }, HELPER_RUN];
  const [message, setMessage] = createSignal<Message>({ id: 'help', role: 'assistant', at: 0, status: 'done', vendor: 'claude', text: 'Done.', tools });
  const dispose = render(() => createComponent(Team, { get members() { return agentSteps(message().tools, 'Codex').filter((step) => step.helper); }, streaming: false, lead: 'claude', conversationId: 'help', messageId: 'help' }), root);
  try {
    root.querySelector<HTMLButtonElement>('.team-fold')!.click();
    const row = root.querySelector<HTMLButtonElement>('.team-member')!;
    equal(row.querySelector('b')!.textContent, 'Review the parser');
    equal(row.querySelector('.team-model'), null, 'an unknown model stays unknown');
    equal(row.querySelector('.team-state')!.textContent, '', 'finished deliveries show only their check');
    equal(row.querySelector('.team-state [role=img]')!.getAttribute('aria-label'), 'finished', 'a helper that ran no check is finished, not done');
    ok(row.getAttribute('aria-label')!.includes('1 step'));
    equal(row.querySelector('.team-outcome')!.textContent, 'Two mistakes in parser.rs.');
    setMessage({ ...message(), tools: [OWN, { ...tools[1]!, output: 'Two mistakes in render.rs.' }, HELPER_RUN] });
    equal(root.querySelector('.team-member'), row, 'a revised report leaves the open fold in place');
    equal(row.querySelector('.team-outcome')!.textContent, 'Two mistakes in render.rs.', 'a correction of the same length replaces the old report');
  } finally {
    dispose();
    root.remove();
  }
});

// Task 130: on a Portuguese screen an English or missing title gives way to "Ajudante 1, 2…" by its place in its reply, never
// a guessed translation, and the helper's view keeps the AI's words; "pronto" only when the engine counted checks and none
// failed; and talking to the main AI about one leaves the box empty, names the helper above it, and sends its words once.
check('helper names: a Portuguese screen names helpers in Portuguese, says pronto only after checks, and talks about one with an empty box', async () => {
  useLanguage('pt-BR');
  const pt: ToolUse = { id: 'a4', name: 'Agent', input: { description: 'Conferir a gravação', subagent_type: 'Explore', prompt: 'Confira.' } };
  const bare: ToolUse = { id: 'a5', name: 'Task', input: { prompt: 'Review the diff for mistakes.' } };
  const steps = agentSteps([OWN, AGENT, GREP, pt, bare]);
  deepEqual(steps.map((s) => [s.title, s.named]), [['Ajudante 1', 'Find file defining load_config'], ['Conferir a gravação', 'Conferir a gravação'], ['Ajudante 3', '']]);
  // A view that reads several replies numbers a helper by its own reply, as the reply's rows do.
  equal(agentSteps([pt, AGENT], '', helperNumbers([AGENT]))[1]!.title, 'Ajudante 1');
  const conversation: Conversation = { id: 'helper-names', title: 'Ajudantes', area: 'chat', sessions: {}, createdAt: 0, updatedAt: 1,
    messages: [{ id: 'm1', role: 'assistant', text: '', at: 0, status: 'streaming', vendor: 'claude',
      tools: [{ ...AGENT, ok: true, facts: { checks: 2, failed: 0 } }, { ...pt, ok: true }, { ...AGENT, id: 'a6', sign: 'failing' }, { ...GREP, parent: 'a6', ok: false }] }] };
  const effects = { ambient: false, texture: false, glow: false };
  const initial: AppState = { vendors: ['claude'], models: [], quotas: [], projects: [], version: '0.0.0', running: { revision: 0, items: [] },
    conversations: [{ id: conversation.id, title: conversation.title, area: 'chat', updatedAt: 1 }],
    settings: { setup: 'done', tutorialDone: true, language: 'pt-BR', appearance: { base: 'sala' } },
    look: { vars: themes.css.base, scheme: 'dark', motion: 'none', effects, checks: [], notices: [],
      appearance: { base: 'sala', ground: 'sala', accent: '#f3f0e8', textFont: 'archivo', headingFont: 'narrow', textSize: 14, density: 1, corners: 1, motion: 'none', effects } } };
  const before = { open: api.open, send: api.send, warm: api.warm, routeDraft: api.routeDraft, setClock: api.setClock, notesSeen: api.notesSeen };
  const place = localStorage.getItem('faber.place');
  const sent: string[] = [];
  api.open = async () => conversation; api.setClock = async () => {}; api.notesSeen = async () => Number.MAX_SAFE_INTEGER;
  api.warm = async () => {}; api.routeDraft = async () => {};
  api.send = async (request) => { sent.push(request.text); return conversation.id; };
  localStorage.setItem('faber.place', JSON.stringify({ area: 'chat', id: conversation.id }));
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;inset:0';
  document.body.append(root);
  const dispose = render(() => createComponent(App, { initial, inbox: { take: () => {} } }), root);
  const settle = () => new Promise((done) => setTimeout(done, 50));
  try {
    await settle();
    const rows = [...root.querySelectorAll<HTMLButtonElement>('.agents .agent')];
    deepEqual(rows.map((row) => row.querySelector('b')!.textContent), ['Ajudante 1', 'Conferir a gravação', 'Ajudante 3']);
    equal(root.querySelectorAll('.agents-head').length, 1, 'a run of helpers says its counts once, above the first row');
    ok(/d/.test(root.querySelector('.agents-head')!.textContent!), 'and the counts are numbers');

    const ends = rows.map((row) => row.getBoundingClientRect().right - row.querySelector('.agent-meta')!.getBoundingClientRect().right);
    ok(ends.every((gap) => Math.abs(gap - ends[0]!) < 1), `every state stands at the end of its row, with or without a result beside it: ${ends}`);
    const doing = root.querySelector<HTMLElement>('.agents .agent-now')!;
    const list = doing.closest<HTMLElement>('.agents')!;
    list.style.width = '400px';
    ok(doing.getBoundingClientRect().top >= doing.parentElement!.querySelector('.agent-name')!.getBoundingClientRect().bottom - 1, 'in a narrow column what a helper does goes under its name');
    list.style.width = '';
    equal(rows[0]!.title, 'procura informações · Explore · pronto e conferido · 0 passos', 'its checks passed');
    equal(rows[0]!.querySelector('.agent-meta')!.textContent, 'conferido');
    ok(rows[0]!.querySelector('.agent-ai')!.textContent!.includes('procura informações'), 'the row says what it was called for');
    ok(rows[1]!.querySelector('.agent-meta')!.textContent!.includes('terminou'), 'it only ended: no check proves it is ready');
    const talk = root.querySelector<HTMLButtonElement>('.agent-stuck button:last-child')!;
    equal(talk.textContent, 'Falar com a IA principal sobre este ajudante');
    talk.click();
    await settle();
    const field = root.querySelector<HTMLTextAreaElement>('.composer textarea')!;
    equal(field.value, '', 'nothing looks written for the person');
    equal(root.querySelector('.composer-about span')!.textContent, 'Para a IA principal, sobre Ajudante 3');
    ok(field.getAttribute('aria-describedby')?.includes('composer-about'), 'a screen reader hears who receives it');
    field.value = 'Tente outro caminho.';
    field.dispatchEvent(new InputEvent('input', { bubbles: true }));
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settle();
    deepEqual(sent, ['Sobre o ajudante “Find file defining load_config”: Tente outro caminho.'], 'the main AI hears the words it named the helper with, once');
    equal(root.querySelector('.composer-about'), null, 'the line goes with the message');
    talk.click();
    await settle();
    root.querySelector<HTMLButtonElement>('.composer-about button')!.click();
    await settle();
    equal(root.querySelector('.composer-about'), null, 'the person can drop it');
    showAgent({ conversationId: conversation.id, messageId: 'm1', callId: 'a1' });
    await settle();
    ok([...root.querySelectorAll('.side-meta')].some((line) => line.textContent === 'Nome dado pela IA: Find file defining load_config'), 'its view keeps the AI’s words');
  } finally {
    showAgent(undefined); dropHelperTarget(); dispose(); root.remove(); Object.assign(api, before); useLanguage('en');
    if (place === null) localStorage.removeItem('faber.place'); else localStorage.setItem('faber.place', place);
  }
});

// R161 step 6: a subagent waiting on the person's answer says so, and one that seems stuck turns amber with what the engine
// saw, "Look" (opens it in the running column) and "Talk to the main AI about this helper" (the conversation's box, empty,
// naming the helper; task 130). Nothing of it outlives the reply.
check('subagent step: waiting for you, and a stuck subagent is amber with Look and Talk to the main AI', () => {
  useLanguage('en');
  const root = document.createElement('div');
  const box = document.createElement('div');
  box.className = 'composer';
  box.append(document.createElement('textarea'));
  document.body.append(root, box);
  const [message, setMessage] = createSignal<Message>({ id: 'stuck', role: 'assistant', at: 0, status: 'streaming', text: '', tools: [{ ...AGENT, sign: 'waiting' }, GREP] });
  const dispose = render(
    () => createComponent(Thread, { get messages() { return [message()]; }, from: 0, conversationId: 'stuck', options: [], onBranch: () => {} }),
    root,
  );
  try {
    const row = () => root.querySelector<HTMLButtonElement>('.agents .agent')!;
    equal(row().dataset.state, 'waiting');
    equal(row().title, 'looks things up · Explore · waiting for you · 1 step');
    equal(row().querySelector('.agent-meta')!.textContent, t('agent.waiting'));
    ok(row().querySelector('.agent-now')?.textContent?.includes('load_config'), 'a waiting helper names the observed action that needs attention');
    equal(root.querySelector('.agent-stuck'), null, 'waiting for the person is never stuck');
    setMessage({ ...message(), tools: [{ ...AGENT, sign: 'failing' }, { ...GREP, ok: false }] });
    equal(row().dataset.state, 'stuck');
    equal(row().title, 'looks things up · Explore · seems stuck · 1 step');
    ok(row().querySelector('.agent-now')?.textContent?.startsWith(t('agent.failed')), 'the stuck row keeps the failed action and its result visible');
    ok(row().querySelector('.agent-now')?.textContent?.includes('load_config'));
    const line = root.querySelector('.agent-stuck')!;
    equal(line.querySelector('.agent-why')!.textContent, 'The same check failed three times with nothing changed.');
    equal(line.querySelector('.agent-hint')!.textContent, 'It is still working. If it stays like this, tell the agent to try another way, or press Stop.', 'it says what to do, and that nothing stopped');
    const [look, tell] = [...line.querySelectorAll('button')];
    deepEqual([look!.textContent, tell!.textContent], ['Look', 'Talk to the main AI about this helper']);
    look!.click();
    deepEqual(openedAgent(), { conversationId: 'stuck', messageId: 'stuck', callId: 'a1' }, 'Look opens it in the running column');
    showAgent(undefined);
    tell!.click();
    const area = box.querySelector('textarea')!;
    equal(area.value, '', 'the box stays empty: nothing looks written for the person');
    deepEqual(helperTarget(), { conversationId: 'stuck', name: 'Find file defining load_config', about: 'Find file defining load_config' });
    equal(document.activeElement, area);
    tell!.click();
    equal(area.value, '', 'a second click writes nothing either');
    dropHelperTarget();
    setMessage({ ...message(), tools: [{ ...AGENT, sign: 'silent' }, GREP] });
    equal(root.querySelector('.agent-why')!.textContent, 'It has done nothing for a long while.');
    setMessage({ ...message(), status: 'stopped', tools: [{ ...AGENT, sign: 'silent' }, GREP] });
    equal(row().dataset.state, 'stopped', 'a reply that ended shows no sign');
    equal(root.querySelector('.agent-stuck'), null);
  } finally {
    dispose();
    root.remove();
    box.remove();
  }
});

// R161 step 3: an opened subagent is the running column's content, with the way back to the list: its brief word for word,
// the steps it ran and its report without the hand-back frame; while it works, "Talk to the main AI about this helper" says
// where the words go.
check('subagent in the column: its brief, steps and report, back to the list, and Talk to the main AI only while it works', () => {
  useLanguage('en');
  const root = document.createElement('div');
  document.body.append(root);
  const [tools, setTools] = createSignal<ToolUse[]>([AGENT, GREP]);
  const [streaming, setStreaming] = createSignal(true);
  let back = 0;
  let closed = 0;
  const told: string[] = [];
  const dispose = render(
    () =>
      createComponent(Running, {
        items: [],
        projects: [],
        modal: false,
        onOpen: () => {},
        onClose: () => closed++,
        onBack: () => back++,
        onTell: (text) => told.push(text),
        ref: () => {},
        get agent() {
          return { step: agentSteps(tools())[0]!, streaming: streaming(), helpable: false };
        },
      }),
    root,
  );
  try {
    equal(root.querySelector('.rc-empty'), null, 'the list makes way for the subagent');
    equal(root.querySelector('#running-title')!.textContent!.trim(), 'Find file defining load_config');
    equal(root.querySelector('.side-meta')!.textContent, 'looks things up · Explore · working · 1 step');
    equal(root.querySelector('.side-brief .you')!.textContent!.trim(), 'Search the folder.', 'the brief, word for word');
    equal(root.querySelectorAll('.side-body .tools > span').length, 1);
    equal(root.querySelector('.side-tell p')!.textContent, t('agent.side.note'));
    showAgent({ conversationId: 'column', messageId: 'm', callId: 'a1' });
    root.querySelector<HTMLButtonElement>('.side-tell .btn')!.click();
    deepEqual(told, [''], 'it goes through the app, which makes way for the box, and writes nothing in it');
    deepEqual(helperTarget(), { conversationId: 'column', name: 'Find file defining load_config', about: 'Find file defining load_config' });
    dropHelperTarget();
    showAgent(undefined);
    setTools([{ ...AGENT, ok: true, output: FRAMED }, { ...GREP, ok: true }]);
    ok(root.querySelector('.agent-report')!.textContent!.startsWith('The definition is in one file'), 'the report shows without its frame');
    ok(!root.textContent!.includes('Subagent hand-back'));
    equal(root.querySelector('.side-tell'), null, 'a finished subagent has nothing to be told');
    setTools([{ ...AGENT, sign: 'repeat' }, GREP]);
    equal(root.querySelector('.side-body')!.getAttribute('data-state'), 'stuck');
    equal(root.querySelector('.side-body .agent-why')!.textContent, 'It keeps starting the same step.');
    const [backButton, close] = [...root.querySelectorAll<HTMLButtonElement>('.side-head button')];
    equal(backButton!.getAttribute('aria-label'), "Back to what's running");
    backButton!.click();
    close!.click();
    deepEqual([back, closed], [1, 1]);
    setStreaming(false);
    equal(root.querySelector('.side-meta')!.textContent, 'looks things up · Explore · stopped · 1 step');
  } finally {
    dispose();
    root.remove();
  }
});

// The column is narrow, so nothing in the subagent's view is cut: the brief and its long words wrap, a tool line wraps to two
// lines, and a click shows the rest. Nothing scrolls sideways.
check('subagent in the column: a long brief and a long command wrap instead of being cut, and a click shows the rest', () => {
  useLanguage('en');
  const box = document.createElement('aside');
  box.className = 'runcol';
  box.style.cssText = 'position:fixed;left:0;top:0;width:360px;height:640px';
  document.body.append(box);
  const path = 'crates/engine/src/very/deeply/nested/folder/with_a_long_name/'.repeat(5);
  const command = `cargo test --workspace --all-targets -- --nocapture ${path}`;
  const call: ToolUse = { ...AGENT, input: { description: 'Find file defining load_config', subagent_type: 'Explore', prompt: `Search ${path} and report.\n\nDone when both files are named.\n\nName both.\nStop there.` } };
  const [bash, setBash] = createSignal<ToolUse>({ id: 'b2', name: 'Bash', input: { command }, parent: 'a1', ok: true });
  const dispose = render(() => createComponent(AgentChat, { get step() { return agentSteps([call, bash()])[0]!; }, streaming: false, onBack: () => {}, onClose: () => {} }), box);
  try {
    const body = box.querySelector<HTMLElement>('.side-body')!;
    const chip = body.querySelector<HTMLElement>('.tools span.full')!;
    const line = chip.querySelector<HTMLElement>('i')!;
    equal(line.textContent, command, 'the whole command is in the line, not its middle');
    equal(getComputedStyle(line).getPropertyValue('-webkit-line-clamp'), '2', 'and is cut at two lines');
    const closed = line.getBoundingClientRect().height;
    ok(closed > 0 && body.scrollWidth <= body.clientWidth, 'no sideways scroll');
    ok(chip.getBoundingClientRect().right <= body.getBoundingClientRect().right + 1, 'the chip stays inside the column');
    ok(body.querySelector<HTMLElement>('.side-brief .you')!.getBoundingClientRect().right <= body.getBoundingClientRect().right + 1, 'so does the brief');
    const [asked, done, last] = [...body.querySelectorAll<HTMLElement>('.side-brief .you p')];
    const gap = done!.getBoundingClientRect().top - asked!.getBoundingClientRect().bottom;
    ok(gap < parseFloat(getComputedStyle(done!).lineHeight), `the paragraphs of the brief stand close, with no empty lines between them (${gap})`);
    ok(last!.getBoundingClientRect().height > 1.5 * parseFloat(getComputedStyle(last!).lineHeight), 'a line the AI broke stays broken');
    equal(chip.getAttribute('role'), 'button');
    equal(chip.getAttribute('aria-expanded'), 'false');
    chip.click();
    equal(chip.getAttribute('aria-expanded'), 'true');
    ok(line.getBoundingClientRect().height > closed, 'a click shows the rest of the line');
    ok(body.scrollWidth <= body.clientWidth, 'still no sideways scroll');
    // The reply's progress replaces the tool objects: a line the person opened stays the same open element.
    setBash({ ...bash(), output: 'done', ok: false });
    equal(body.querySelector('.tools span.full'), chip, 'the chip is not made again');
    equal(chip.getAttribute('aria-expanded'), 'true');
    ok(['bad', 'full', 'more'].every((name) => chip.classList.contains(name)), 'a tool that failed keeps its wrapping and stays open');
    chip.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    equal(chip.getAttribute('aria-expanded'), 'false', 'Enter folds it back');
  } finally {
    dispose();
    box.remove();
  }
});

// R161 step 3: what the subagent wrote between its steps is read while its view is open and shows between runs of its steps,
// drawn like the conversation's own words, in the column's narrowest width (a 720 px window) and in the longest language.
check('subagent in the column: its own words load when it opens, show between its steps outside their chip rules, wrap in German at 720 px and say when they stop', async () => {
  useLanguage('de');
  const width = Object.getOwnPropertyDescriptor(window, 'innerWidth')!;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 720 });
  window.dispatchEvent(new Event('resize'));
  const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
  const before = api.childWords;
  const asked: string[] = [];
  const long = 'Donaudampfschifffahrtsgesellschaftskapitänsmützenaufbewahrungsvorschrift/crates/engine/src/sehr/tief/verschachtelt/';
  let stored: ChildWords[] = [
    { at: 0, text: `Ich suche zuerst im Ordner \`${long}\` nach der **Definition**.\n\n\`\`\`rust\nfn load_config() {}\n\`\`\`` },
    { at: 1, text: 'Gefunden: sie steht in config.rs.' },
  ];
  const size = () => stored.reduce((n, w) => n + [...w.text].length, 0);
  api.childWords = async (id, callId) => {
    asked.push(`${id}/${callId}`);
    return stored;
  };
  showAgent({ conversationId: 'c1', messageId: 'm1', callId: 'a1' });
  const box = document.createElement('aside');
  box.className = 'runcol';
  box.style.cssText = 'position:fixed;left:0;top:0;width:360px;height:640px';
  document.body.append(box);
  const grep: ToolUse = { ...GREP, ok: true };
  const [call, setCall] = createSignal<ToolUse>({ ...AGENT, wordsChars: size() });
  const dispose = render(() => createComponent(AgentChat, { get step() { return agentSteps([call(), grep])[0]!; }, streaming: true, onBack: () => {}, onClose: () => {} }), box);
  try {
    await settle();
    deepEqual(asked, ['c1/a1'], 'the words are read once, when the view opens');
    const body = box.querySelector<HTMLElement>('.side-body')!;
    const order = () => [...body.querySelectorAll('.side-said, .tools, .side-cut')].map((el) => (el.classList.contains('side-said') ? 'said' : el.classList.contains('side-cut') ? 'cut' : 'steps'));
    deepEqual(order(), ['said', 'steps', 'said'], 'its words come before the step and after it, in the order they were written');
    equal(body.querySelector('.tools .side-said'), null, 'the words are outside the steps, so no step rule reaches them');
    const said = body.querySelectorAll<HTMLElement>('.side-said');
    equal(said[0]!.querySelector('strong')?.textContent, 'Definition', "drawn with the conversation's own markdown");
    ok(said[0]!.textContent!.includes(long), 'the words are whole');
    // A fenced block in the words keeps its own look: none of the step chip's border or padding reaches its spans.
    const language = said[0]!.querySelector<HTMLElement>('.cb-lang')!;
    const swap = said[0]!.querySelector<HTMLElement>('.swap')!;
    equal(language.textContent, 'rust');
    for (const el of [language, swap]) {
      const style = getComputedStyle(el);
      deepEqual([style.borderTopWidth, style.paddingLeft], ['0px', '0px'], `${el.className} is not drawn as a step chip`);
    }
    equal(getComputedStyle(swap).display, 'grid');
    ok(body.scrollWidth <= body.clientWidth, 'no sideways scroll');
    for (const el of said) ok(el.getBoundingClientRect().right <= body.getBoundingClientRect().right + 1, 'the words stay inside the column');
    // More words arrive with no step between (the engine joins them into the entry): they are read again and join the open view.
    const first = said[0]!;
    stored = [stored[0]!, { at: 1, text: `${stored[1]!.text}\n\nIch prüfe noch die Tests.` }];
    setCall({ ...call(), wordsChars: size() });
    await settle();
    deepEqual(asked, ['c1/a1', 'c1/a1'], 'and read again when there are more');
    deepEqual(order(), ['said', 'steps', 'said']);
    equal(body.querySelectorAll('.side-said')[0], first, 'the first words are not drawn again');
    ok(body.querySelectorAll('.side-said')[1]!.textContent!.includes('Ich prüfe noch die Tests.'), 'words with no step between join the last ones');
    // The engine stopped keeping words: one calm line says so, right after the last ones kept.
    setCall({ ...call(), wordsCut: true });
    deepEqual(order(), ['said', 'steps', 'said', 'cut']);
    equal(body.querySelector('.side-cut')!.textContent, t('agent.words.cut'));
    ok(body.querySelector('.side-cut')!.textContent!.length > 20 && !/agent\./.test(body.querySelector('.side-cut')!.textContent!), 'in words, in German');
    equal(asked.length, 2, 'nothing is read again for a change that adds no words');
  } finally {
    dispose();
    box.remove();
    api.childWords = before;
    showAgent(undefined);
    Object.defineProperty(window, 'innerWidth', width);
    window.dispatchEvent(new Event('resize'));
    useLanguage('en');
  }
});

// The report is cut to 4,000 characters, and a failed, declined or stopped subagent's "report" is an error text, so the words after
// its last step give way only to a report that starts with them; otherwise they say what the report does not.
check('subagent in the column: the words after its last step give way only to a report that starts with them', async () => {
  useLanguage('en');
  const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
  const before = api.childWords;
  let stored: ChildWords[] = [{ at: 1, text: 'The definition is in one file:' }];
  api.childWords = async () => stored;
  showAgent({ conversationId: 'c1', messageId: 'm1', callId: 'a1' });
  const box = document.createElement('aside');
  box.className = 'runcol';
  box.style.cssText = 'position:fixed;left:0;top:0;width:360px;height:640px';
  document.body.append(box);
  const [call, setCall] = createSignal<ToolUse>({ ...AGENT, wordsChars: 30 });
  const dispose = render(() => createComponent(AgentChat, { get step() { return agentSteps([call(), { ...GREP, ok: true }])[0]!; }, streaming: true, onBack: () => {}, onClose: () => {} }), box);
  try {
    await settle();
    const body = box.querySelector<HTMLElement>('.side-body')!;
    equal(body.querySelectorAll('.side-said').length, 1, 'while it works its last words are shown');
    setCall({ ...call(), output: FRAMED, ok: true });
    equal(body.querySelectorAll('.side-said').length, 0, 'the report starts with them, so they are not drawn twice');
    equal(body.querySelectorAll('.agent-report').length, 1);
    stored = [{ at: 1, text: 'I skipped the tests folder on purpose.' }];
    setCall({ ...call(), wordsChars: 38 });
    await settle();
    equal(body.querySelector('.side-said')?.textContent?.trim(), 'I skipped the tests folder on purpose.', 'words the report does not start with are shown');
    stored = [{ at: 1, text: 'Found it in config.rs.' }];
    setCall({ ...call(), output: 'The subagent stopped before it finished.', ok: false, wordsChars: 22 });
    await settle();
    equal(body.querySelector('.side-said')?.textContent?.trim(), 'Found it in config.rs.', 'a failed subagent keeps the words its error text does not say');
  } finally {
    dispose();
    box.remove();
    api.childWords = before;
    showAgent(undefined);
  }
});

check('subagent in the column: a Codex subagent with no brief shows no empty bubble', () => {
  useLanguage('en');
  const root = document.createElement('div');
  document.body.append(root);
  const call: ToolUse = { id: 'c', name: 'Agent', input: { description: 'read docs' } };
  const dispose = render(() => createComponent(AgentChat, { step: agentSteps([call])[0]!, streaming: true, onBack: () => {}, onClose: () => {} }), root);
  try {
    equal(root.querySelector('.side-brief'), null);
    equal(agentSteps([call])[0]!.brief, '');
  } finally {
    dispose();
    root.remove();
  }
});

// R161 step 4: an ended subagent shows facts the engine counted, never the main agent's word: the files it changed, its
// checks and how they ended, and the files its brief never named.
check('subagent in the column: what it did, from its steps', () => {
  useLanguage('en');
  const root = document.createElement('div');
  document.body.append(root);
  const facts = { edited: ['src/parser.rs', 'build.rs'], checks: 2, failed: 1, unnamed: ['build.rs'] };
  const [call, setCall] = createSignal<ToolUse>({ ...AGENT, ok: true, output: 'Done.', facts });
  const dispose = render(() => createComponent(AgentChat, { get step() { return agentSteps([call()])[0]!; }, streaming: false, onBack: () => {}, onClose: () => {} }), root);
  try {
    const block = () => root.querySelector('.side-facts')!;
    equal(block().getAttribute('aria-label'), 'What it did');
    deepEqual([...block().querySelectorAll('p')].map((p) => p.textContent), ['Changed 2 files', 'Ran 2 checks · 1 failed', 'Not named in its brief']);
    deepEqual([...block().querySelectorAll('.paths li')].map((li) => li.textContent), ['src/parser.rs', 'build.rs', 'build.rs']);
    ok(block().querySelector('p.bad'), 'a failed check is marked');
    setCall({ ...call(), facts: { checks: 0, failed: 0 } });
    deepEqual([...block().querySelectorAll('p')].map((p) => p.textContent), ['Ran no checks']);
    setCall({ ...call(), facts: { checks: 1, failed: 0 } });
    equal(block().querySelector('p')!.textContent, 'Ran 1 check · none failed');
    setCall({ ...AGENT });
    equal(root.querySelector('.side-facts'), null, 'a call that has not ended has no facts');
  } finally {
    dispose();
    root.remove();
  }
});

// R161 step 5: a helper is a session of its own, so its view has a box that writes to it; what was written shows with where
// it got to. A finished subagent offers "Continue with a helper" where a helper can work, through the conversation's box.
check('helper in the column: a box that writes to it, its messages, and Continue with a helper once it ended', async () => {
  useLanguage('en');
  const root = document.createElement('div');
  document.body.append(root);
  const HELPER: ToolUse = { id: 'h1', name: 'Helper', input: { title: 'Check config', brief: 'Check config.toml.' } };
  const RUN: ToolUse = { id: 'c1', name: 'commandExecution', input: { command: 'cat config.toml' }, parent: 'h1' };
  const [tools, setTools] = createSignal<ToolUse[]>([HELPER, RUN]);
  const [helpable, setHelpable] = createSignal(true);
  const started: string[] = [];
  const sent: string[][] = [];
  const before = api.tellHelper;
  api.tellHelper = async (id: string, callId: string, text: string) => {
    sent.push([id, callId, text]);
  };
  showAgent({ conversationId: 'p1', messageId: 'm1', callId: 'h1' });
  const dispose = render(
    () =>
      createComponent(AgentChat, {
        streaming: true,
        onBack: () => {},
        onClose: () => {},
        onTell: (text) => started.push(text),
        get helpable() {
          return helpable();
        },
        get step() {
          return agentSteps(tools(), 'Codex')[0]!;
        },
      }),
    root,
  );
  const settle = () => new Promise((done) => setTimeout(done, 0));
  try {
    equal(root.querySelector('.side-tell'), null, 'a helper at work is written to, not told about');
    const area = root.querySelector<HTMLTextAreaElement>('.side-write textarea')!;
    equal(root.querySelector('.side-write label')!.textContent, 'This helper is a session of its own, so what you write here goes straight to it.');
    const send = root.querySelector<HTMLButtonElement>('.side-write .btn')!;
    ok(send.disabled, 'nothing to send yet');
    area.value = '  Also check the retries.  ';
    area.dispatchEvent(new Event('input', { bubbles: true }));
    area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settle();
    deepEqual(sent, [['p1', 'h1', 'Also check the retries.']], 'Enter sends it to that helper of that conversation');
    equal(area.value, '', 'the box empties once the helper has it');
    setTools([{ ...HELPER, told: [{ id: 't1', text: 'Also check the retries.' }] }, RUN]);
    equal(root.querySelector('.side-told .you')!.textContent, 'Also check the retries.');
    equal(root.querySelector('.side-told p')!.textContent, 'Sent to the helper');
    setTools([{ ...HELPER, told: [{ id: 't1', text: 'Also check the retries.', taken: true }] }, RUN]);
    equal(root.querySelector('.side-told p')!.textContent, 'The helper read it');
    api.tellHelper = async () => {
      throw 'error.helperDone';
    };
    area.value = 'One more thing';
    area.dispatchEvent(new Event('input', { bubbles: true }));
    root.querySelector<HTMLFormElement>('.side-write')!.requestSubmit();
    await settle();
    equal(root.querySelector('.side-write [role=alert]')!.textContent!.trim(), 'This helper has finished, so it can no longer be written to.');
    equal(area.value, 'One more thing', 'what was not sent stays in the box');
    const box = () => root.querySelector<HTMLTextAreaElement>('.side-write textarea')!.value;
    setTools([{ ...HELPER, id: 'h2' }, { ...RUN, parent: 'h2' }]);
    equal(box(), '', 'another helper opened: its own box, never the words meant for the first');
    setTools([HELPER, RUN]);
    equal(box(), 'One more thing', 'back on the first helper, its unsent words are there again');
    setTools([{ ...HELPER, ok: true, output: 'Nothing risky.', told: [{ id: 't1', text: 'Also check the retries.', taken: false }] }, { ...RUN, ok: true }]);
    equal(root.querySelector('.side-write'), null, 'an ended helper cannot be written to');
    equal(root.querySelector('.side-told p')!.textContent, 'The helper ended before it read it');
    equal(root.querySelector('.side-tell p')!.textContent, 'Not done yet? Another AI can pick up where this one stopped.');
    root.querySelector<HTMLButtonElement>('.side-tell .btn')!.click();
    deepEqual(started, ['Have a helper from the other AI continue “Check config”: '], 'Continue starts the conversation box, through the app');
    setHelpable(false);
    equal(root.querySelector('.side-tell'), null, 'no helper can work here: nothing is offered');
  } finally {
    api.tellHelper = before;
    showAgent(undefined);
    dispose();
    root.remove();
  }
});

check('restarted agents: a persisted interruption stops background and nested work without replacing known results', () => {
  const calls = [
    { id: 'restart-root', name: 'Agent', input: { run_in_background: true }, interrupted: true },
    { id: 'restart-child', name: 'Task', input: {}, parent: 'restart-root', interrupted: true },
  ] as ToolUse[];
  const steps = agentSteps(calls);
  for (const step of steps) equal(agentState(step, false), 'stopped');
  equal(helpersAtWork([{ id: 'restart', role: 'assistant', at: 1, text: '', status: 'done', tools: calls }]), 0);
  equal(sameTools([{ ...calls[0]!, interrupted: false } as ToolUse], [calls[0]!]), false, 'the saved status refreshes a reused row');
  const done = agentSteps([{ ...calls[0]!, ok: true }])[0]!;
  equal(agentState(done, false), 'done');
  const live = calls.map(({ ...call }) => ({ ...call, interrupted: false }));
  equal(helpersAtWork([{ id: 'live', role: 'assistant', at: 1, text: '', status: 'done', tools: live }]), 2, 'a live session still owns background work');
});

check('helper result: the row keeps file and function names whole and drops the marks of the text', () => {
  const step = (output: string) => agentSteps([{ id: 'r', name: 'Agent', input: { description: 'Rename' }, ok: true, output }])[0]!;
  equal(agentResult(step('**Renamed** get_user_id in src/user_store.ts, `__init__.py` and _all_ callers.')), 'Renamed get_user_id in src/user_store.ts, __init__.py and all callers.');
  equal(agentResult(step('{"rows": 1}')), '', 'data nobody reads says nothing');
});

check('subagent history: the answer kept with the reply shows when the steps before it cannot be read', async () => {
  const before = api.childTranscript;
  let fail = (_: unknown) => {};
  api.childTranscript = () => new Promise((_, reject) => { fail = reject; });
  showAgent({ conversationId: 'c1', messageId: 'm1', callId: 'a1' });
  const root = document.createElement('aside');
  document.body.append(root);
  const step = agentSteps([{ ...AGENT, ok: true, output: FRAMED, transcript: { pages: 1, failed: false } }])[0]!;
  const dispose = render(() => createComponent(AgentChat, { step, streaming: false, onBack: () => {}, onClose: () => {} }), root);
  const settle = () => new Promise((done) => setTimeout(done, 20));
  try {
    await settle();
    ok(root.textContent!.includes(t('feedback.openingConversation')), 'reading it says so instead of an empty panel');
    fail(new Error('error.store.read'));
    await settle();
    ok(root.querySelector('[role="alert"]'), 'it says the steps are missing');
    ok(root.querySelector('.agent-report')?.textContent?.includes('The definition is in one file'), 'and still what the helper answered');
  } finally { dispose(); root.remove(); api.childTranscript = before; showAgent(undefined); }
});

check('review names: a review and its reviewers have the same name in the reply, in the panel and on the button between them', () => {
  useLanguage('en');
  const reply = (id: string): ToolUse[] => [
    { id: `r${id}`, name: 'Review', input: {}, ok: true },
    { id: `h${id}`, name: 'Helper', input: { title: 'Review' }, parent: `r${id}`, ok: true, team: { name: `Helper ${id}4`, job: 'review', title: 'Review', messages: [] } as unknown as ToolUse['team'] },
  ];
  const [first, second] = [reply('1'), reply('2')];
  const names = (steps: ReturnType<typeof agentSteps>) => steps.map((step) => step.title);
  deepEqual(names(agentSteps(second)), ['Review 1', 'Reviewer 1'], 'the second reply counts its own reviews');
  const all = agentSteps([...first, ...second], '', new Map([...helperNumbers(first), ...helperNumbers(second)]));
  deepEqual(names(all), ['Review 1', 'Reviewer 1', 'Review 1', 'Reviewer 1'], 'and the panel, which reads the whole conversation, says the same');
  const running = second.map((tool) => ({ ...tool, ok: undefined }));
  const activity = backgroundOf([{ id: 'm', role: 'assistant', at: 0, status: 'streaming', text: '', tools: running }], [], 'c1');
  deepEqual(activity.map((row) => row.title).sort(), ['Review 1', 'Reviewer 1'], 'and so does what is running now');
  const root = document.createElement('div'); document.body.append(root);
  const dispose = render(() => createComponent(AgentChat, { step: all[2]!, streaming: false, onBack: () => {}, onClose: () => {} }), root);
  try { equal(root.querySelector('.agent-handoff')?.textContent, 'Reviewer 1', 'never "A piece of work"'); }
  finally { dispose(); root.remove(); }
});

check('review rounds: each review says its score and what follows, its reviewers what they found, and the reply the last score', () => {
  useLanguage('en');
  const root = document.createElement('div');
  document.body.append(root);
  const finding = { line: 1, file: 'src/a.ts', at: 8, what: 'Missing check', should: 'Add a check', reviewers: ['a', 'b'] };
  const round = { lines: [3, 4, 4, 3, 3] as [number, number, number, number, number], total: 17, reviewers: ['a', 'b'], jesters: [], agreed: [finding], notes: [finding] };
  const message: Message = { id: 'review', role: 'assistant', at: 0, status: 'done', text: 'Done.', tools: [
    { id: 'r1', name: 'Review', input: {}, ok: true },
    { id: 'h1', name: 'Helper', input: { title: 'Check changes' }, parent: 'r1', ok: true, output: `\`\`\`json\n${JSON.stringify({ lines: [3, 4, 4, 3, 3], rows: [{ line: 1, file: 'src/a.ts', at: 8, what: 'Missing check', should: 'Add a check', severity: 'p2' }] })}\n\`\`\`` },
    { id: 'r2', name: 'Review', input: {}, ok: true },
  ], review: { rounds: [{ ...round, call: 'r1' }, { ...round, call: 'r2', lines: [5, 4, 5, 4, 4], total: 22 }], stop: 'review.stop.target' } };
  const dispose = render(() => createComponent(Thread, { messages: [message], from: 0, conversationId: 'review', options: [], onBranch: () => {} }), root);
  try {
    const rows = [...root.querySelectorAll('.agents .agent')];
    deepEqual(rows.map((row) => row.querySelector('b')!.textContent), ['Review 1', 'Reviewer 1', 'Review 2']);
    deepEqual(rows.map((row) => row.querySelector('.agent-now')!.textContent), ['Score 17 of 25 · 1 confirmed problem to fix', 'Found 1 problem', 'Score 22 of 25 · approved']);
    equal(root.querySelector('.agents-step b')?.textContent, t('agents.reviewTitle'));
    ok(root.querySelector('.agents-step p')?.textContent?.includes(t('agents.reviewWhy')), 'one line says why other AIs read the work');
    const end = root.querySelector<HTMLButtonElement>('.review-end')!;
    ok(end.textContent!.includes(`${t('review.summary', { total: 22 })} · approved`), end.textContent!);
    ok(!root.textContent!.includes('"lines"'), 'never the data a reviewer answers with');
  } finally { dispose(); root.remove(); }
  const detail = document.createElement('div'); document.body.append(detail);
  const steps = agentSteps(message.tools, '', undefined, message.review!.rounds);
  const close = render(() => createComponent(AgentChat, { step: steps[0]!, streaming: false, onBack: () => {}, onClose: () => {} }), detail);
  try {
    const first = detail.querySelector('.review-lines > div')!;
    equal(first.querySelector('dt')!.textContent, t('review.line.asked'));
    ok(first.querySelector('dd')!.textContent!.includes('3 / 5'));
    ok(detail.textContent!.includes(t('review.scoreWhy', { target: 21 })), 'what the score means');
    ok(detail.textContent!.includes('Missing check') && detail.textContent!.includes(t('review.fix', { text: 'Add a check' })), 'the problem and how it should be');
    ok(detail.textContent!.includes('src/a.ts:8'));
    equal(detail.querySelector('details summary')?.textContent, t('review.notes', { n: 1 }));
    equal(detail.querySelector('details')?.open, false);
  } finally { close(); detail.remove(); }
  // A reviewer answers with data for the engine: the person reads its scores and what it found.
  const reviewer = document.createElement('div'); document.body.append(reviewer);
  const closeReviewer = render(() => createComponent(AgentChat, { step: steps[1]!, streaming: false, onBack: () => {}, onClose: () => {} }), reviewer);
  try {
    equal(reviewer.querySelectorAll('.review-lines > div').length, 5);
    ok(reviewer.textContent!.includes(t('agent.found', { n: 1 })) && reviewer.textContent!.includes('Missing check'));
    ok(!reviewer.textContent!.includes('{'), 'no raw data');
    equal(reviewer.querySelector('.finding-sev')?.textContent, t('review.sev.P2'), 'a severity in any case is read');
  } finally { closeReviewer(); reviewer.remove(); }
});

check('team messages: helper row waits for the lead and the running view keeps exchanges in order', () => {
  useLanguage('en');
  const messages: NonNullable<ToolUse['team']>['messages'] = [
    { id: 'q', from: 'h1', to: 'lead', fromName: 'Parser', toName: 'lead', kind: 'ask', text: 'May I rename foo?', at: 10, question: 'q', state: 'waiting' },
    { id: 't', from: 'h2', to: 'h1', fromName: 'Caller', toName: 'Parser', kind: 'tell', text: 'I use bar now.', at: 11 },
  ];
  const [team, setTeam] = createSignal<NonNullable<ToolUse['team']>>({ name: 'Parser', title: 'Review the parser', job: 'build', files: ['parser.rs'], state: 'waitingLead', messages });
  const tool = (): ToolUse => ({ ...HELPER, team: team() });
  const root = document.createElement('div');
  document.body.append(root);
  showAgent({ conversationId: 'team', messageId: 'team-reply', callId: HELPER.id });
  const detail = document.createElement('div'); root.append(detail);
  const rows = document.createElement('div'); root.append(rows);
  const dispose = render(() => createComponent(Team, {
    get members() { return agentSteps([tool()]); }, streaming: true, lead: 'claude', conversationId: 'team', messageId: 'team-reply',
  }), rows);
  const close = render(() => createComponent(AgentChat, {
    get step() { return agentSteps([tool()])[0]!; }, streaming: true, onBack: () => {}, onClose: () => {},
  }), detail);
  try {
    equal(root.querySelector('.team-title')!.textContent, 'Review the parser');
    ok(root.querySelector('.team-state')!.textContent!.includes(t('team.waitingLead')));
    equal(agentState(agentSteps([tool()])[0]!, true), 'waitingLead', 'distinct from waiting on the person');
    const status = workStatus({ agent: agentSteps([tool()])[0]!, streaming: true });
    equal(status.state, 'waitingLead');
    equal(stateKind(status.state), 'working', 'waiting for the lead never uses the amber needs-you glyph');
    equal(status.need, false, 'a question for the lead never asks the person to intervene');
    const lines = [...root.querySelectorAll('.side-body .side-meta')].map((line) => line.textContent);
    deepEqual(lines.filter((line) => line?.includes('→')), [`Parser → ${t('agent.team.lead')}: May I rename foo?`, 'Caller → Parser: I use bar now.']);
    setTeam({ ...team(), state: 'running', messages: [...messages.map((m) => m.id === 'q' ? { ...m, state: 'answered' as const } : m), { id: 'a', from: 'lead', to: 'h1', fromName: 'lead', toName: 'Parser', kind: 'answer', text: 'Use bar.', at: 12, question: 'q' }] });
    ok(!root.querySelector('.team-state')!.textContent!.includes(t('agent.waitingLead')));
    ok(root.querySelector('.side-body')!.textContent!.includes(`${t('agent.team.lead')} → Parser: Use bar.`));
  } finally {
    dispose(); close(); root.remove(); showAgent();
  }
});
