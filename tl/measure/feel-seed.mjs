// The data both apps are measured on: 100 made-up chats (one of 28 MB, four of 1,000 messages, 20 in a project) and a git
// project of 400 files. Written as plain records; feel.mjs then has the public 2.0.0 save each one, so both apps open what a
// person of 2.0 has on disk.
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const HOUR = 3_600_000;
const one = (n, title) => ({ id: `5f2e0000-0000-4000-8000-${String(n).padStart(12, '0')}`, title, marker: `END-${n}-END` });
export const STREAM = one(1, 'Streaming chat');
export const USED = one(2, 'Chat in use');
export const HUGE = one(3, 'Huge chat');
export const TEXT = one(4, 'Long text chat');
export const LONG = Array.from({ length: 4 }, (_, i) => one(10 + i, `Long chat ${i + 1}`));
export const SHORT = Array.from({ length: 72 }, (_, i) => one(100 + i, `Short chat ${i + 1}`));
export const WORK = Array.from({ length: 20 }, (_, i) => one(300 + i, `Project chat ${i + 1}`));
export const ALL = [STREAM, TEXT, USED, HUGE, ...LONG, ...SHORT, ...WORK];
export const PROJECT = { id: 'feel-project', name: 'Feel project' };

const WORDS = 'the engine reads each file once and keeps what it learned so the next answer starts from there without asking again'.split(' ');
const prose = (seed, count) => Array.from({ length: count }, (_, i) => WORDS[(seed * 7 + i * 5) % WORDS.length]).join(' ');
/** A reply as an AI writes one: words, a list, a table, code. */
export const reply = (seed) => `## Step ${seed}\n\n${prose(seed, 60)}. **${prose(seed + 1, 4)}** and \`src/part-${seed}.ts\`.\n\n- ${prose(seed + 2, 12)}\n- ${prose(seed + 3, 9)}\n- ${prose(seed + 4, 14)}\n\n| File | Lines | What |\n| --- | --- | --- |\n| a-${seed}.ts | 120 | ${prose(seed, 5)} |\n| b-${seed}.ts | 80 | ${prose(seed + 5, 5)} |\n\n\`\`\`ts\nexport function step${seed}(items: readonly string[]): number {\n  return items.filter((item) => item.length > ${seed}).length;\n}\n\`\`\`\n\n${prose(seed + 6, 50)}.\n`;

function conversation({ id, title, marker }, { count, at, tools = 0, output = 0, extra = {} }) {
  const messages = Array.from({ length: count }, (_, i) => {
    const own = `${id.slice(-4)}${String(i).padStart(4, '0')}-0000-4000-8000-000000000000`;
    if (i % 2 === 0) return { id: own, role: 'user', text: `Request ${i / 2}: ${prose(i, 14)}?`, at: at + i * 1000 };
    const calls = Array.from({ length: tools }, (_, t) => ({
      id: `tool-${i}-${t}`, name: t % 3 === 2 ? 'Bash' : 'Read', ok: true,
      input: t % 3 === 2 ? { command: `npm test -- part-${i}` } : { file_path: `src/part-${i + t}.ts` },
      output: `${prose(i + t, 12)}\n`.repeat(Math.ceil(output / 70)),
    }));
    return {
      id: own, role: 'assistant', text: reply(i) + (i === count - 1 ? `\n${marker}\n` : ''), at: at + i * 1000, vendor: 'claude', model: 'claude-haiku-5-5', status: 'done',
      durationMs: 9000, ...(tools && { tools: calls }),
    };
  });
  return { id, title, area: 'chat', sessions: {}, createdAt: at, updatedAt: at + count * 1000, messages, ...extra };
}

export function seed(data, site) {
  rmSync(data, { recursive: true, force: true });
  mkdirSync(path.join(data, 'conversations'), { recursive: true });
  const now = Date.now();
  const write = (which, given) => writeFileSync(path.join(data, 'conversations', `${which.id}.json`), JSON.stringify(conversation(which, given)));
  const choice = { choice: { vendor: 'claude', model: 'haiku', effort: 'low' } };
  SHORT.forEach((which, i) => write(which, { count: 4 + (i % 9) * 2, tools: i % 3, output: 1500, at: now - (i + 3) * 5 * HOUR }));
  WORK.forEach((which, i) => write(which, { count: 6 + (i % 5) * 4, tools: 4, output: 3000, at: now - (i + 1) * 9 * HOUR, extra: { area: 'project', projectId: PROJECT.id } }));
  LONG.forEach((which, i) => write(which, { count: 1000, tools: 2, output: 600, at: now - (i + 2) * HOUR }));
  write(HUGE, { count: 1200, tools: 6, output: 7400, at: now - HOUR });
  write(USED, { count: 12, at: now - 0.7 * HOUR, extra: choice });
  write(TEXT, { count: 40, tools: 2, output: 1500, at: now - 0.6 * HOUR, extra: choice });
  write(STREAM, { count: 40, tools: 2, output: 1500, at: now - 0.5 * HOUR, extra: choice });
  writeFileSync(path.join(data, 'projects.json'), JSON.stringify([{ ...PROJECT, path: site }]));
  // Else what is new since the last version covers the first conversation.
  writeFileSync(path.join(data, 'notes-seen'), '4294967295');
  writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ language: 'en', setup: 'done', tutorialDone: true }));

  rmSync(site, { recursive: true, force: true });
  for (let i = 0; i < 400; i += 1) {
    const folder = path.join(site, `src/part-${i % 20}`);
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, `file-${i}.ts`), `export const value${i} = ${i};\n// ${prose(i, 12)}\n`.repeat(30));
  }
  const git = (...args) => {
    const { status, stderr } = spawnSync('git', ['-c', 'user.name=feel', '-c', 'user.email=feel@localhost', '-c', 'core.autocrlf=false', ...args], { cwd: site, windowsHide: true, encoding: 'utf8' });
    if (status !== 0) throw new Error(stderr);
  };
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'start');
}

/** What the stand-in AI says to any words: `steps` replies of an AI in a hurry, a few letters every timer tick, with a file
 * read between two steps, or all of it one long text (`whole`). Replayed by scripts/compare/fake-cli.mjs. */
export function recording(file, steps, end, whole = false) {
  const session_id = '5f2e0000-0000-4000-8000-0000000000aa';
  const lines = [{ dir: 'in', msg: { type: 'user', message: { role: 'user', content: 'any' } } }];
  const out = (msg) => lines.push({ dir: 'out', msg: { session_id, parent_tool_use_id: null, ...msg } });
  const event = (inner) => out({ type: 'stream_event', event: inner });
  out({ type: 'system', subtype: 'init', model: 'claude-haiku-5-5', tools: [], mcp_servers: [] });
  const texts = Array.from({ length: steps }, (_, step) => reply(step) + (step === steps - 1 ? `\n${end}\n` : ''));
  for (const [step, text] of (whole ? [texts.join('\n\n')] : texts).entries()) {
    const id = `msg-${step}`;
    event({ type: 'message_start', message: { model: 'claude-haiku-5-5', id, role: 'assistant', content: [] } });
    event({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
    for (let at = 0; at < text.length; at += 14) {
      event({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: text.slice(at, at + 14) } });
      lines.push({ dir: 'out', msg: { faber_pause: 5 } });
    }
    out({ type: 'assistant', message: { role: 'assistant', model: 'claude-haiku-5-5', id, content: [{ type: 'text', text }] } });
    if (!whole && step < steps - 1) {
      out({ type: 'assistant', message: { role: 'assistant', model: 'claude-haiku-5-5', id, content: [{ type: 'tool_use', id: `call-${step}`, name: 'Read', input: { file_path: `src/part-${step}.ts` } }] } });
      out({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `call-${step}`, content: `${prose(step, 12)}\n`.repeat(40) }] } });
    }
  }
  out({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.001, result: '', usage: { input_tokens: 10, output_tokens: 2000 } });
  writeFileSync(file, lines.map((line) => JSON.stringify(line)).join('\n'));
}
