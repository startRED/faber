// Every numeric limit and time the Rust source names (const NAME: usize, u64, f64, Duration, …) with no equal in src/: what the
// new engine may do sooner, later, or without an end. Usage: node scripts/compare/rust-limits.mjs <folder with the Rust>.
// Ends 1 while one of them has no reason below.
// One is equal when src/ has a constant of the same name and value (seconds and milliseconds are the same time). A constant
// under another name, or a bare number, is named below with the text that holds it, and that text is checked.
// Read from source text: tests and comments are left out, and a number the Rust writes in the middle of a line is not found here.
// Not read: winproc/, which the new engine still uses as it is, and the numbers of Windows' own interface.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

/** By file and name. `at`: the file of src/ and the text in it that holds the same limit. */
const EXPLAINED = {
  'engine-projects/src/tools/moving.rs RECORD_LIMIT': { at: ['src/projects/tools/kits/files.ts', 'const SMALL_FILE = 1024 * 1024;'] },
  'engine-projects/src/verify/admit.rs RESERVE': { at: ['src/projects/verify/admit.ts', 'RESERVE: number = 2 * GB;'] },
  'engine/src/engine/quota_watch.rs CODEX_TIMEOUT': { at: ['src/drivers/codex/open.ts', 'const CONTROL_MS = 20_000;'] },
  'engine/src/engine/save.rs BEHIND': { at: ['src/engine/conversations.ts', 'const SAVE_AFTER = 100;'] },
  'engine/src/engine/schedules.rs RECHECK_MS': { at: ['src/engine/goals.ts', 'const TICK = 30_000;'], why: 'every look is one of the standing goals' },
  'host/src/tools.rs LOG_READ_MAX': { at: ['src/engine/tools/commands.ts', 'const RECORD_READ = 256 * 1024;'] },
  'src-tauri/src/legacy_drafts.rs MAX_REPLY': { why: 'the old window sent the drafts as one message; the new one reads them in the engine of the page itself' },
  'src-tauri/src/legacy_drafts.rs MAX_SNAPSHOT': { at: ['src/desktop/legacy_drafts.ts', 'const MAX_SNAPSHOT = 1024 * 1024 * 1024;'], why: 'more on purpose: 2.0 kept whole pictures there, and it is copied once' },
  'src-tauri/src/update/handoff.rs INSTALL_WAIT': { why: 'only when to write "still installing" in the log; the new installer changes the files itself and waits for no other' },
  'channel/src/secret.rs BLOCK': { why: 'the block of an HMAC written by hand; node:crypto brings its own (src/channel/secret.ts)' },
  'engine-core/src/browser.rs MAX_ID_BYTES': { at: ['src/core/browser.ts', 'bytes.length > 120'] },
  'engine-drivers/src/codex.rs THREAD_OPEN_GRACE': { at: ['src/drivers/codex/opening.ts', 'const START_GRACE = 30_000;'] },
  'engine-drivers/src/codex.rs THREAD_RESTORE_GRACE': { at: ['src/drivers/codex/opening.ts', 'const RESTORE_GRACE = 90_000;'] },
  'engine-drivers/src/codex.rs MCP_HEALTH_QUIET': { at: ['src/drivers/codex/timers.ts', 'const QUIET_TOOL_SERVER = 900_000;'] },
  'engine-drivers/src/codex.rs RELEASE_FIRST_RECHECK': { at: ['src/drivers/codex/release.ts', 'const FIRST_RECHECK = 15_000;'] },
  'engine-drivers/src/codex.rs RELEASE_RECHECK': { at: ['src/drivers/codex/release.ts', 'const RECHECK = 75_000;'] },
  'engine-drivers/src/codex.rs RELEASE_RESUME_GRACE': { at: ['src/drivers/codex/opening.ts', 'const RESUME_GRACE = 90_000;'] },
  'engine-drivers/src/codex.rs RELEASE_RESUME_DELAY': { at: ['src/drivers/codex/release.ts', 'const RESUME_DELAY = 100;'] },
  'engine-drivers/src/helper.rs ROOM': { at: ['src/drivers/helper.ts', 'const room = 24_000;'] },
  'engine-projects/src/crash.rs AHEAD_MAX_MS': { at: ['src/projects/crash.ts', 'const AHEAD_MAX = 5 * 60 * 1000;'] },
  'engine-projects/src/open_search.rs BODY_LIMIT': { at: ['src/projects/open_search.ts', 'const BODY_LIMIT = 128 * 1024;'], why: 'a quarter on purpose: an answer takes 3 KB, and a larger one would hold the main loop' },
  'engine-projects/src/open_search.rs QUERY_LIMIT': { at: ['src/projects/open_search.ts', 'const QUERY_BYTES = 256;'] },
  'engine-projects/src/open_search.rs TIMEOUT': { at: ['src/projects/open_search.ts', 'const ANSWER_TIME = 4_000;'] },
  'engine-projects/src/open_search.rs TTL': { at: ['src/projects/open_search.ts', 'const KEPT = 600_000;'] },
  'engine-projects/src/open_search.rs PARTIAL_TTL': { at: ['src/projects/open_search.ts', 'PARTLY_KEPT = 60_000;'] },
  'engine-projects/src/project/remote.rs OVER': { at: ['src/projects/project/remote.ts', 'cut ? 125 : code'] },
  'engine-projects/src/project/remote.rs REFUSED': { at: ['src/projects/project/remote.ts', 'code: 126'] },
  'engine-projects/src/project_instructions.rs KEPT_FOR': { at: ['src/projects/project_instructions.ts', 'const KEPT_FOR_MS = 30 * 24 * 60 * 60 * 1000;'] },
  'engine-projects/src/project_settings.rs TREE_FILES': { at: ['src/projects/project_settings.ts', '{ files: 400, bytes: 4 * 1024 * 1024 }'] },
  'engine-projects/src/project_settings.rs TREE_BYTES': { at: ['src/projects/project_settings.ts', '{ files: 400, bytes: 4 * 1024 * 1024 }'] },
  'engine-projects/src/project_skills.rs FOLDER_BYTES': { at: ['src/projects/project_skills/files.ts', '{ files: 64, bytes: 1024 * 1024 }'] },
  'engine-projects/src/project_skills.rs FOLDER_FILES': { at: ['src/projects/project_skills/files.ts', '{ files: 64, bytes: 1024 * 1024 }'] },
  'engine-projects/src/project_skills.rs KEEP_COPIES': { at: ['src/projects/project_skills/copies.ts', 'const KEEP_FOR_MS = 30 * 24 * 60 * 60 * 1000;'] },
  'engine-projects/src/rewind.rs SCAN_TIME': { at: ['src/projects/rewind.ts', 'const SCAN_MS = 10_000;'] },
  'engine-projects/src/rewind/pack.rs BUFFER': { at: ['src/projects/rewind/pack.ts', 'const BLOCK = 1024 * 1024;'] },
  'engine-projects/src/rewind/store.rs LOAD_THREADS': { why: 'threads that read at once; Node reads with a fixed pool of four' },
  'engine-projects/src/tool_inventory.rs READ_TIMEOUT': { at: ['src/projects/tool_inventory.ts', 'const READ_WITHIN = 2_000;'] },
  'engine-projects/src/toolbox.rs BIGGER_CHARS': { at: ['src/projects/toolbox/bigger.ts', 'const LONGEST = 200;'] },
  'engine-projects/src/toolbox.rs SELF_CHANGES_MAX': { at: ['src/engine/approvals/decision_log.ts', 'const MAX = 200_000;'] },
  'engine-projects/src/tools/kits.rs DISCOVERY_BUDGET': { why: 'an older index, which the Rust only kept for its driver checks; the one sessions get is COMPACT_INDEX_BUDGET' },
  'engine-projects/src/tools/moving.rs CHUNK': { at: ['src/projects/tools/moving/tree.ts', 'const PIECE = 1024 * 1024;'], why: 'larger pieces, only a matter of speed' },
  'engine-projects/src/verify.rs METADATA_MOST': { at: ['src/projects/verify.ts', '{ most: 4, millis: 60_000, bytes: 16 * 1024 * 1024 }'] },
  'engine-projects/src/verify.rs METADATA_TIME': { at: ['src/projects/verify.ts', '{ most: 4, millis: 60_000, bytes: 16 * 1024 * 1024 }'] },
  'engine-projects/src/verify.rs METADATA_BYTES': { at: ['src/projects/verify.ts', '{ most: 4, millis: 60_000, bytes: 16 * 1024 * 1024 }'] },
  'engine-projects/src/verify/run.rs CHANNEL': { at: ['src/projects/verify/run.ts', 'await to.push(chunk);'], why: 'each piece is written before the next is read, so the pipe holds the check back' },
  'engine-store/src/prompt_history.rs LIMIT': { at: ['src/store/jobs.ts', 'PROMPTS = 200;'] },
  'engine-store/src/prompt_history.rs PAYLOAD_LIMIT': { at: ['src/store/jobs.ts', 'PROMPT_BYTES = 2 << 20;'] },
  'engine-store/src/storage.rs PROJECT_HEADER_BYTES': { at: ['src/store/storage.ts', 'const HEADER_BYTES = 256 * 1024;'] },
  'engine-store/src/storage.rs TIME_LIMIT': { at: ['src/store/storage.ts', 'const TIME_LIMIT_MS = 3_000;'] },
  'engine-store/src/store.rs KEEP_LIST_EVERY': { at: ['src/store/list.ts', 'const KEEP_EVERY_MS = 30_000;'] },
  'engine-store/src/transcript.rs MAX_CALL_ID_BYTES': { at: ['src/store/transcript.ts', 'const MAX_CALL_ID = 1024;'] },
  'engine-store/src/transcript.rs MAX_CONVERSATION_ID_BYTES': { at: ['src/store/transcript.ts', 'const MAX_CONVERSATION_ID = 128;'] },
  'engine-store/src/transcript.rs MAX_ENTRIES_PER_PAGE': { at: ['src/store/transcript.ts', 'const MAX_ENTRIES = 128;'] },
  'engine-store/src/transcript.rs PAGE_VERSION': { at: ['src/store/transcript.ts', 'const VERSION = 1;'] },
  'engine/src/engine.rs TRANSCRIPT_SAVE_EVERY': { at: ['src/engine/conversations.ts', 'const SAVE_AFTER = 100;'], why: 'sooner than two seconds: a save writes only the parts that changed, off the main loop' },
  'engine/src/engine.rs WARM_MARGIN_MS': { at: ['src/engine/turns.ts', 'event.secs * 1000 - 5000'] },
  'engine/src/engine/answer.rs MAX_EDITED_PLAN': { at: ['src/engine/approvals/plan_card.ts', 'const MAX_EDITED = 100_000;'] },
  'engine/src/engine/aside.rs CARRIED_LIMIT': { at: ['src/engine/aside.ts', 'const CARRIED_CHARS = 8_000;'] },
  'engine/src/engine/aside.rs CARRIED_TURNS': { at: ['src/engine/aside.ts', 'const CARRIED = 6;'] },
  'engine/src/engine/aside.rs KEPT_TURNS': { at: ['src/engine/aside.ts', 'const KEPT = 50;'] },
  'engine/src/engine/aside.rs RECORD_LIMIT': { at: ['src/engine/aside.ts', 'FULL_LIMIT'] },
  'engine/src/engine/auto_archive.rs EVERY': { at: ['src/engine/auto_archive.ts', 'const EVERY_MS = 24 * 3600 * 1000;'] },
  'engine/src/engine/auto_archive.rs FIRST': { at: ['src/engine/auto_archive.ts', 'const FIRST_MS = 60_000;'] },
  'engine/src/engine/browse.rs FLOW_TIMEOUT': { at: ['src/engine/browse.ts', 'const FLOW = 135_000;'] },
  'engine/src/engine/browse.rs OPEN_TIMEOUT': { at: ['src/engine/browse.ts', 'const OPEN = 45_000;'] },
  'engine/src/engine/browse.rs LIVE_PICTURE_INTERVAL': { at: ['src/engine/browser/pictures.ts', 'const LIVE_EVERY = 10_000;'] },
  'engine/src/engine/clarify.rs BUDGET': { at: ['src/engine/clarify.ts', 'CLARIFY_BUDGET = 12_000;'] },
  'engine/src/engine/closed.rs CONTINUES_SECS': { at: ['src/engine/closed.ts', 'CONTINUES_MS = 5 * 60_000;'] },
  'engine/src/engine/dry_run.rs WINDOW_SECS': { at: ['src/engine/dry_run.ts', 'const HOUR_MS = 3_600_000;'] },
  'engine/src/engine/expiring_quota.rs CHECK_EVERY': { at: ['src/engine/expiring_quota.ts', 'const EVERY = 300;'] },
  'engine/src/engine/faber_tool.rs RUN_TIMEOUT': { at: ['src/engine/faber_tool.ts', 'const PATIENCE = 120_000;'] },
  'engine/src/engine/keep_going.rs MAX_WAIT_SECS': { at: ['src/engine/waits/next.ts', 'MAX_WAIT = 8 * 24 * 3600;'] },
  'engine/src/engine/keep_going.rs RETRY_SECS': { at: ['src/engine/waits/next.ts', 'RETRY = 600;'] },
  'engine/src/engine/local.rs ASLEEP_LOOK': { at: ['src/engine/local/server.ts', 'const ASLEEP_LOOK_MS = 60_000;'] },
  'engine/src/engine/local/fetch.rs TELL_EVERY': { at: ['src/engine/local/fetch.ts', 'const TELL_EVERY_MS = 500;'] },
  'engine/src/engine/local/fetch.rs TRIES': { at: ['src/engine/local.ts', 'tries: 6,'] },
  'engine/src/engine/local/trial.rs ANSWER': { at: ['src/engine/local/trial.ts', 'const ANSWER_MS = 600_000;'] },
  'engine/src/engine/local/trial.rs LOOK': { at: ['src/engine/local/trial.ts', 'await served.ready'], why: 'told when the model is loaded, so nothing is looked at again and again' },
  'engine/src/engine/local/usage.rs LOOK': { at: ['src/engine/local/usage.ts', 'const LOOK_MS = 500;'] },
  'engine/src/engine/pictures.rs CAPTURE_TIMEOUT': { at: ['src/engine/pictures.ts', 'const CAPTURE = 8_000;'] },
  'engine/src/engine/quota_watch.rs ANTIGRAVITY_TIMEOUT': { at: ['src/engine/quota_watch.ts', 'const ANTIGRAVITY_LIMIT = 12_000;'] },
  'engine/src/engine/quota_watch.rs CLAUDE_TIMEOUT': { at: ['src/engine/quota_watch.ts', 'const CLAUDE_LIMIT = 45_000;'] },
  'engine/src/engine/review.rs TOLD_NOTE': { at: ['src/engine/review.ts', 'const NOTE_CHARS = 300;'] },
  'engine/src/engine/terminals.rs CHANNEL_CHUNKS': { at: ['src/engine/terminals.ts', 'const HELD_MAX = 512 * 1024;'], why: 'counted in bytes, not in reads' },
  'engine/src/engine/wait.rs SAVE_RETRY_MS': { at: ['src/engine/wait.ts', 'const SAVE_RETRY = 15_000;'] },
  'host/src/ask.rs LIFE': { at: ['src/host/asks.ts', 'const LIFE_MS = 600_000;'] },
  'host/src/storage_choice/storage_move.rs WAIT': { at: ['src/host/storage_choice/storage_move.ts', 'const WAIT_MS = 120_000;'] },
  'src-tauri/src/update/handoff.rs CLOSE_WAIT': { at: ['installer/windows/faber.nsi', 'WaitForSingleObject(p r0, i 60000)'] },
};
const WINDOWS_API = /^(CREATE_|DETACHED_|BELOW_NORMAL|ERROR_|ES_|RRF_|REG_SZ|REPARSE_POINT|SND_|FILE_SHARE|PIPE_BUSY)/;

const ours = resolve(import.meta.dirname, '../..');
const rust = process.argv[2] && resolve(process.argv[2]);
if (!rust) {
  console.error('usage: rust-limits.mjs <folder with the Rust>');
  process.exit(64);
}
const files = (dir, end) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && end.test(e.name)).map((e) => join(e.parentPath, e.name));
const read = (file) => readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
const slashes = (path) => path.replaceAll('\\', '/');

/** The number of a sum of numbers and names, or undefined. Only digits and operators are ever worked out. */
const worth = (text, named, seen = new Set()) => {
  let sum = text.replace(/\/\*.*?\*\/|\/\/.*$/gm, '').replace(/if cfg!\(test\) \{.*?\} else \{(.*?)\}/gs, '$1').trim();
  sum = sum.replace(/(?:\w+::)*Duration::from_(secs(?:_f64)?|millis|mins|hours)\(/g, (_, unit) => `(${{ millis: 1, mins: 60_000, hours: 3_600_000 }[unit] ?? 1000}*(`);
  if (sum.includes('*(')) sum += ')'.repeat(Math.max(0, sum.split('(').length - sum.split(')').length));
  sum = sum.replace(/\bas \w+/g, '').replace(/\b(\d[\d_]*(?:\.[\d_]+)?|0x[\da-f_]+)_?(?:usize|[iuf]\d+|n)\b/gi, '$1').replaceAll('_', (_, at) => (/[\da-f]/i.test(sum[at + 1] ?? '') && /[\da-f]/i.test(sum[at - 1] ?? '') && !/[g-z]/i.test(sum.slice(0, at).match(/\w*$/)?.[0] ?? '') ? '' : '_'));
  sum = sum.replace(/(?:\w+(?:::|\.))*([A-Z][A-Z0-9_]+)\b/g, (whole, name) => {
    if (seen.has(name)) return whole;
    const value = named(name, new Set([...seen, name]));
    return value === undefined ? whole : `(${value})`;
  });
  if (!/^[\d\s.()*+\-/<e]+$/i.test(sum.replace(/0x[\da-f]+/gi, '0'))) return undefined;
  try {
    const value = Function(`return (${sum})`)();
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
  } catch {
    return undefined;
  }
};

const working = (text) => text.replace(/^([ \t]*)#\[cfg\(test\)\]\n\1(?:pub(?:\([^)]*\))? )?mod \w+ \{[\s\S]*?^\1\}/gm, '').replace(/^\s*\/\/.*$/gm, '');
const crates = readdirSync(rust, { withFileTypes: true }).filter((e) => e.isDirectory() && !['ui', 'src', 'testkit', 'node_modules', 'target', 'bench', 'winproc'].includes(e.name)).map((e) => join(rust, e.name, 'src'));
const sources = crates.flatMap((dir) => { try { return files(dir, /(?<!tests?)\.rs$/); } catch { return []; } });
const texts = new Map(sources.map((file) => [slashes(relative(rust, file)), working(read(file))]));
const every = [...texts].flatMap(([file, text]) => [...text.matchAll(/\b(?:const|static) ([A-Z][A-Z0-9_]*): ([^=;]+?) =\s*([^;]+);/g)].map(([, name, type, made]) => ({ file, name, type, made })));
const inRust = (file) => (name, seen) => {
  const one = every.find((c) => c.name === name && c.file === file) ?? every.find((c) => c.name === name);
  return one && worth(one.made, inRust(one.file), seen);
};
const limits = every.filter(({ type, name }) => /^(usize|[ui]\d+|f\d+|(\w+::)*Duration|Option<(\w+::)*Duration>)$/.test(type) && !WINDOWS_API.test(name));
if (limits.length === 0) {
  console.error(`no constant in ${rust}: is the Rust there?`);
  process.exit(64);
}

const mine = files(join(ours, 'src'), /\.(ts|mjs|cjs|js)$/).flatMap((file) =>
  [...read(file).matchAll(/(?:\bconst |[,{]\s*|^\s*(?:static |readonly )*)#?([A-Z][A-Z0-9_]*)(?::\s*number)?\s*(?:=|:)\s*([^;\n]+?)(?=[;,\n}]|$)/gm)].map(([, name, made]) => ({ file: slashes(relative(ours, file)), name, made })));
const inOurs = (file) => (name, seen) => {
  const one = mine.find((c) => c.name === name && c.file === file) ?? mine.find((c) => c.name === name);
  return one && worth(one.made, inOurs(one.file), seen);
};
const same = (a, b) => [1, 1000, 0.001].some((unit) => Math.abs(a - b * unit) <= Math.abs(a) * 1e-9);

let [equal, open] = [0, 0];
const lines = [];
for (const { file, name, made } of limits) {
  const value = worth(made, inRust(file));
  const here = mine.filter((c) => c.name === name).map((c) => ({ ...c, value: worth(c.made, inOurs(c.file)) }));
  if (value !== undefined && here.some((c) => c.value !== undefined && same(c.value, value))) {
    equal += 1;
    continue;
  }
  const { at, why } = EXPLAINED[`${file} ${name}`] ?? {};
  const reason = at ? read(join(ours, at[0])).includes(at[1]) && `${at[0]}: ${at[1]}${why ? ` (${why})` : ''}` : why;
  if (!reason) open += 1;
  const found = here.map((c) => `${c.file} = ${c.made}`).join(' | ');
  lines.push(`${reason ? 'ok  ' : 'OPEN'} ${file} ${name} = ${made.replace(/\s+/g, ' ')}${reason ? `: ${reason}` : found ? `; here ${found}` : ''}`);
}
console.log(`${limits.length} limits and times in the Rust, ${equal} with the same name and value in src/`);
for (const line of lines.sort()) console.log(line);
console.log(open === 0 ? 'every one is explained' : `${open} without a reason`);
process.exitCode = open === 0 ? 0 : 1;
