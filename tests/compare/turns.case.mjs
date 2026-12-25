// Turns of every AI, replayed from recordings.
import { PROJECT, SITE } from './seeds.mjs';

const SKY = 'In one sentence: why is the sky blue?';
const PONG = 'Reply with just the word: pong';
const send = (vendor, text, more = {}, extra = {}) => ({ cmd: 'send', args: { req: { area: 'chat', text, choice: { vendor }, ...more }, ...extra }, save: { c: '' } });
const more = (vendor, text) => send(vendor, text, { conversationId: '$c' });
const work = (vendor, text, access) => send(vendor, text, { area: 'project', projectId: 'bakery' }, access ? { access } : {});
const use = (vendor, name, any) => ({ use: { [vendor]: any ? { file: `${vendor === 'gemini' ? 'agy' : vendor}/${name}.jsonl`, any } : `${vendor === 'gemini' ? 'agy' : vendor}/${name}.jsonl` } });
const answer = (allow, always = false) => ({ cmd: 'answer', args: { id: '$c', turnId: '$turn', requestId: '$request', allow, always } });
const mine = (cmd, args = {}, rest = {}) => ({ cmd, args: { id: '$c', ...args }, ...rest });
const idle = { idle: true };
/** At rest, and the chat has the name its first answer gives it: where a title is asked for, whatever reads the chat waits. */
const titled = { titled: '$c' };
const other = { restart: true, engine: 'other' };
const held = [{ held: true }, { wait: { event: { type: 'commands' } }, fromStart: true }];
/** The files of a finished turn are read in the background once its process ended. */
const sealed = mine('rewind_points', {}, { until: (points) => points.every((point) => point.sealed) });
const ends = [idle, mine('open'), mine('conversation')];
const named = [titled, ...ends.slice(1)];
const both = ['claude', 'codex'];
/** Faber reads that both accounts are subscriptions, so it may use them by itself. */
const paid = both.map((vendor) => ({ cmd: 'setup_check', args: { vendor } }));
const known = { files: { ...SITE, 'data/projects.json': [PROJECT] }, repos: ['site'] };
const agy = { cmd: 'setup_check', args: { vendor: 'antigravity' } };
const reply = (view) => view.messages.findLast((message) => message.role === 'assistant').id;
const words = (view) => view.messages.find((message) => message.role === 'user').id;

const CL_TOOLS = "Create a.txt containing 'one'. Then create b.txt containing 'two'. Use the Write tool for each, one at a time.";
const CX_TOOLS = 'Create a.txt containing one. Then create b.txt containing two. Make each file in a separate step.';
const CX_ASK = 'I want a tiny note file in this folder. Before you plan, ask me exactly one question with two options: should the note be in English or Portuguese? Then give a two-step plan.';

export default [
  { name: 'claude-chat', clis: both, steps: [use('claude', 'chat'), send('claude', SKY), ...named, { cmd: 'quota' }, { cmd: 'state' }] },
  { name: 'codex-chat', clis: both, steps: [use('codex', 'chat'), send('codex', SKY), titled, more('codex', PONG), ...ends, { cmd: 'quota' }, other, mine('open'), mine('context_parts')] },
  { name: 'antigravity-chat', clis: ['gemini'], steps: [agy, use('gemini', 'acp-plain'), send('gemini', 'Reply with exactly: pong'), idle, sealed, ...ends, { cmd: 'state' }] },
  {
    name: 'claude-asks', clis: both, seed: known,
    steps: [use('claude', 'tools'), send('claude', CL_TOOLS, {}, { access: 'ask' }), { asked: '$c' }, { cmd: 'state' }, answer(true), { asked: '$c' }, answer(false), ...named, mine('results'), { cmd: 'project_results', args: { projectId: 'bakery' } }, mine('changes'), { cmd: 'answer_changes', args: (saved) => ({ id: saved.c, messageId: saved.turn, offset: 0 }), either: true }, other, mine('open')],
  },
  { name: 'codex-asks', clis: both, seed: known, steps: [use('codex', 'tools'), send('codex', CX_TOOLS, {}, { access: 'ask' }), { asked: '$c' }, answer(true), { asked: '$c' }, answer(false), ...named, mine('results')] },
  { name: 'antigravity-asks', clis: ['gemini'], seed: known, steps: [agy, use('gemini', 'acp-approval-allow'), work('gemini', 'Run exactly this command and nothing else, then say done: cmd /c "echo made> made.txt"', 'ask'), { asked: '$c' }, answer(true), idle, sealed, ...ends] },
  { name: 'codex-question', clis: both, seed: known, steps: [use('codex', 'question'), work('codex', CX_ASK), { asked: '$c' }, { cmd: 'answer_question', args: { id: '$c', turnId: '$turn', requestId: 'none', answers: {} }, bad: true }, { cmd: 'answer_question', args: { id: '$c', turnId: '$turn', requestId: '$request', answers: { 'Should the note be in English or Portuguese?': 'Português' } } }, ...named] },
  { name: 'antigravity-question', clis: ['gemini'], seed: known, steps: [agy, use('gemini', 'acp-question'), work('gemini', 'Use your ask_question tool to ask me which color I prefer, with the options red and blue. Then reply with only the color I chose.'), idle, sealed, ...ends] },
  { name: 'claude-plan', clis: both, seed: known, steps: [use('claude', 'approve-plan'), work('claude', 'Plan this change.', 'plan'), { asked: '$c' }, { cmd: 'approve_plan', args: { id: '$c', turnId: '$turn', requestId: '$request', mode: 'acceptEdits' } }, use('claude', 'approve-plan-run', true), ...named] },
  // A reply streams before its CLI has the words, and a Stop there never sends them: only the CLI says this model, so it has them.
  { name: 'claude-interrupt', clis: both, steps: [use('claude', 'interrupt'), send('claude', 'Write a 600-word essay about the history of bread.'), { wait: { event: { type: 'message', message: { role: 'assistant', status: 'streaming', model: 'claude-haiku-5-5' } } } }, mine('interrupt'), idle, more('claude', PONG), ...ends] },
  {
    name: 'queue', clis: both,
    steps: [use('claude', 'chat-held'), send('claude', SKY), held, more('claude', 'Second'), more('claude', 'Third'), more('claude', 'Fourth'), { ...mine('open'), save: { q1: 'queued.0.id', q2: 'queued.1.id', q3: 'queued.2.id' } },
      mine('move_queued', { turnId: '$q3', up: true }), mine('edit_queued', { turnId: '$q1', text: 'Second, again' }), mine('remove_queued', { turnId: '$q2' }), mine('time_queued', { turnId: '$q3', after: true }), mine('move_queued', { turnId: 'none', up: true }, { either: true }), mine('edit_queued', { turnId: 'none', text: 'x' }, { bad: true }), mine('open'),
      mine('interrupt'), { release: true }, titled, mine('open'), other, mine('open'), { cmd: 'state' }],
  },
  { name: 'queue-sends', clis: both, steps: [{ use: { claude: { file: 'claude/chat-held.jsonl', any: true } } }, send('claude', SKY), held, more('claude', 'Second'), { ...mine('open'), save: { q1: 'queued.0.id' } }, mine('send_queued', { turnId: 'none' }, { bad: true }), mine('send_queued', { turnId: '$q1' }, { either: true }), { release: true }, mine('open', {}, { until: (view) => view.messages.length > 3 && view.messages.at(-1).status === 'done' && view.title === 'A short title', skip: 'both turns ended' }), idle, ...ends] },
  { name: 'cli-dies', clis: both, steps: [use('claude', 'chat-held'), send('claude', SKY), held, { kill: 'claude' }, idle, sealed, ...ends, use('claude', 'chat'), mine('continue_closed', { turnId: (saved) => saved.c }, { either: true }), idle, more('claude', SKY), ...ends] },
  {
    name: 'closed-mid-turn', clis: both, seed: { files: { 'data/settings.json': { resumeInterrupted: false } } },
    steps: [use('claude', 'chat-held'), send('claude', SKY), held, other, { release: true }, { ...mine('open'), save: { t: reply } }, { cmd: 'state' }, use('claude', 'chat', true), mine('continue_closed', { turnId: '$t' }, { either: true }), ...ends],
  },
  {
    name: 'branches', clis: both,
    steps: [use('claude', 'chat', true), use('codex', 'chat', true), send('claude', SKY), titled, more('claude', PONG), idle, { ...mine('open'), save: { u: words, a: reply } },
      { cmd: 'branch', args: { req: { conversationId: '$c', messageId: '$u', text: 'Why is grass green?', choice: { vendor: 'claude' } } }, save: { b: '' } }, idle, { cmd: 'open', args: { id: '$b' } }, mine('versions'), { cmd: 'versions', args: { id: '$b' } },
      { cmd: 'branch_here', args: { conversationId: '$c', messageId: '$a' }, save: { h: '' } }, { cmd: 'send', args: { req: { conversationId: '$h', area: 'chat', text: 'With another AI', choice: { vendor: 'codex' } } } }, idle, { cmd: 'open', args: { id: '$h' } }, { cmd: 'branch', args: { req: { conversationId: '$c', messageId: 'none', text: 'x', choice: { vendor: 'claude' } } }, bad: true }, { cmd: 'state' }],
  },
  {
    name: 'rewind', clis: both, seed: known,
    // Asked while the AI waits for its next message, and taken back once its process ended: before that Rust refuses.
    steps: [use('claude', 'chat-held'), work('claude', SKY), held, { write: { 'site/src/price.js': 'export const price = () => 1;\n' } }, { release: true }, titled, { ...mine('open'), save: { u: words } }, mine('rewind_points'),
      ...['files', 'conversation', 'both'].map((mode) => ({ cmd: 'rewind_preview', args: { request: { conversationId: '$c', messageId: '$u', mode, savedVersions: [] } }, either: true })), { kill: 'claude' }, sealed, { cmd: 'rewind_restore', args: { request: { conversationId: '$c', messageId: 'none', mode: 'both', savedVersions: [] } }, bad: true }, other,
      { cmd: 'rewind_restore', args: { request: { conversationId: '$c', messageId: '$u', mode: 'both', savedVersions: [] } }, either: true }, idle, mine('open'), { read: 'site/src/price.js' }, { ...mine('rewind_redos'), save: { r: '0.id' } }, { cmd: 'rewind_redo_preview', args: { request: { conversationId: '$c', id: '$r', savedVersions: [] } }, either: true }, { cmd: 'rewind_redo', args: { request: { conversationId: '$c', id: '$r', savedVersions: [] } }, either: true }, mine('open'), { read: 'site/src/price.js' }],
  },
  {
    name: 'rewind-files', clis: both, seed: known,
    steps: [use('claude', 'chat-held'), work('claude', SKY), held, { write: { 'site/src/price.js': 'export const price = () => 1;\n', 'site/made.txt': 'made' } }, { remove: 'site/README.md' }, { release: true }, titled, { ...mine('open'), save: { u: words } }, { kill: 'claude' }, sealed, other, sealed, mine('changes'), mine('answer_changes', { messageId: '$u', offset: 0 }), mine('answer_change_patch', { messageId: '$u', path: 'src/price.js', offset: 0 }), { write: { 'site/index.html': 'the person’s own change' } },
      ...['files', 'both'].map((mode) => ({ cmd: 'rewind_preview', args: { request: { conversationId: '$c', messageId: '$u', mode, savedVersions: [] } } })), { cmd: 'rewind_restore', args: { request: { conversationId: '$c', messageId: '$u', mode: 'files', savedVersions: [] } } }, { git: ['status', '--short'] }, { read: 'site/src/price.js' }, { ...mine('rewind_redos'), save: { r: '0.id' } }, other,
      { cmd: 'rewind_redo_preview', args: { request: { conversationId: '$c', id: '$r', savedVersions: [] } } }, { cmd: 'rewind_redo', args: { request: { conversationId: '$c', id: '$r', savedVersions: [] } } }, { read: 'site/src/price.js' }, mine('open')],
  },
  {
    name: 'asides-and-jobs', clis: both, seed: known,
    steps: [use('claude', 'chat', true), work('claude', SKY), titled, mine('ask_aside', { question: 'And at night?' }), idle, mine('asides'), mine('clear_asides'), mine('asides'), mine('commands'), { cmd: 'commands', args: { vendor: 'claude' } }, { write: { 'site/new.txt': 'x' } }, mine('commit_message', { paths: ['new.txt'] }, { either: true }), { ...mine('open'), save: { s: (view) => view.messages.at(-1).sent.find((one) => one.kind === 'instructions').text } }, mine('sent_text', { text: '$s' }), mine('sent_text', { text: '0'.repeat(64) }, { bad: true }), mine('start_card')],
  },
  { name: 'contract-question', clis: both, seed: known, steps: [use('claude', 'tools'), work('claude', CL_TOOLS, 'ask'), { asked: '$c' }, { ...mine('open'), until: (view) => view.messages.at(-1).sent }, mine('interrupt'), ...ends] },
  { name: 'compact', clis: both, steps: [use('claude', 'compact-now'), send('claude', SKY), titled, mine('context_parts'), { wait: { event: { type: 'contextParts' } }, fromStart: true }, mine('compact_now'), ...ends] },
  { name: 'visual', clis: both, steps: [paid[0], use('claude', 'visual-pieces'), send('claude', 'Show small visual answers.'), { ...mine('open'), until: (view) => view.messages.at(-1).status === 'done' && view.title === 'A short title' && view.spentUsd > 0, save: { a: reply } }, idle, { cmd: 'visual_pieces', args: { id: '$c', messageId: '$a' } }, { cmd: 'visual_answers', args: { id: '$c' } }, mine('save_piece_value', { messageId: '$a', block: 0, value: { n: 2 } }, { bad: true }), mine('save_piece_value', { messageId: '$a', block: 3, value: 4 }), mine('save_piece_value', { messageId: '$a', block: 4, value: [true, false] }), mine('open'), mine('conversation_markdown')] },
  { name: 'temporary', clis: both, steps: [use('claude', 'chat'), { cmd: 'start_temporary_chat', save: { c: '' } }, more('claude', SKY), ...named, { cmd: 'state' }, mine('close_chat'), { cmd: 'state' }] },
  { name: 'auto', clis: both, steps: [...paid, use('claude', 'chat', true), use('codex', 'chat', true), { cmd: 'route_draft', args: { req: { area: 'chat', choice: { vendor: 'auto' } }, text: SKY } }, { cmd: 'send', args: { req: { area: 'chat', text: SKY, choice: { vendor: 'auto' } } }, save: { c: '' } }, ...ends] },
  { name: 'helpers', clis: both, seed: known, steps: [use('claude', 'subagent'), { ...work('claude', 'Use the Agent tool exactly once (subagent_type Explore) to find which file in this folder defines load_config. Then answer in one short sentence.'), save: { c: '' } }, ...named] },
  {
    name: 'an-ai-starts-work', clis: both, seed: known,
    steps: [...paid, use('claude', 'chat', true), use('codex', 'chat', true), work('claude', SKY), titled, { cmd: 'start_conversation', by: '$c', args: { title: 'Look at the prices', brief: 'Read src/price.js and say what one loaf costs.' }, save: { k: (made) => made?.id ?? made } }, idle, { cmd: 'message_conversation', by: '$c', args: { id: '$k', message: 'And two?' }, either: true }, idle, { cmd: 'mark_waiting', by: '$c', args: { note: 'The oven' }, either: true }, { cmd: 'conversations', by: '$c', args: {} }, { cmd: 'resume_conversation', by: '$c', args: { id: '$k' }, either: true }, idle, { cmd: 'open', args: { id: '$k' } }, mine('open'), { cmd: 'state' }],
  },
];
