// Where the time agents wait on their own commands goes, by kind, read from the conversations Faber already saved.
//
//   node scripts/measure/waits.mjs [--since 2026-12-27] [--until <date>] [--data <Faber's data folder>]
//
// Run it before and after a change meant to make work faster. It only reads, and prints counts and times, never the words
// of a conversation or a command.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

/** The first that fits names the command. */
const KINDS = [
  ['screen checks', /ui-suite|tests\/(?:screen|ui)\/|test:(?:ui|screen)/],
  ['whole proofs', /npm run (?:proof|test:all)|npm test|test-changed|proof\.mjs/],
  ['landing and live edition', /ship\.mjs|dev-edition/],
  ['Node tests', /node --test/],
  ['Vitest and Jest', /\b(?:vitest|jest)\b/],
  ['Rust', /\bcargo\b|native-build/],
  ['Python tests', /\b(?:pytest|unittest)\b/],
  ['types and lint', /\btsc\b|typecheck|\blint\b|eslint/],
  ['screen or app build', /vite(?:\.js)? build|npm run (?:build|dist)/],
  ['sleeping', /(?:^|[;&|\s(])sleep\s+\d{2,}/],
  ['network', /\b(?:gh|curl) |git (?:push|fetch|pull)/],
  ['Python scripts', /\bpython3?\b|\bpy /],
  ['Node scripts', /\bnode /],
];
const SHELLS = new Set(['Bash', 'PowerShell', 'commandExecution']);
/** A turn cut with its command open leaves an end that says nothing. */
const LONGEST = 2 * 3_600_000;

export const kindOf = (command) => KINDS.find(([, words]) => words.test(command))?.[0] ?? 'other commands';

/** Time by kind over each conversation's messages. Commands of one reply that ran together count the time they share once, for the first that started. */
export function tally(conversations, since = 0, until = Infinity) {
  const kinds = new Map();
  for (const messages of conversations) {
    const calls = messages
      .flatMap((m) => m.tools ?? [])
      .filter((t) => SHELLS.has(t.name) && t.started >= since && t.started < until && t.ended >= t.started)
      .sort((a, b) => a.started - b.started);
    let over = 0;
    for (const { started, ended, input } of calls) {
      const end = Math.min(ended, started + LONGEST);
      const ms = Math.max(0, end - Math.max(started, over));
      over = Math.max(over, end);
      const command = typeof input === 'string' ? input : String(input?.command ?? '');
      const kind = kindOf(command);
      const row = kinds.get(kind) ?? { kind, ms: 0, runs: [] };
      row.ms += ms;
      row.runs.push(end - started);
      kinds.set(kind, row);
    }
  }
  return [...kinds.values()].map(({ kind, ms, runs }) => ({ kind, ms, runs: runs.length, median: runs.sort((a, b) => a - b)[runs.length >> 1] })).sort((a, b) => b.ms - a.ms);
}

/** The messages of every saved conversation that changed since then, one conversation at a time. */
function* saved(folder, since) {
  for (const name of readdirSync(folder).filter((n) => n.endsWith('.json'))) {
    const file = join(folder, name);
    if (statSync(file).mtimeMs < since) continue;
    const parts = join(folder, name.replace(/\.json$/, '.parts'));
    const files = [file, ...(existsSync(parts) ? readdirSync(parts).filter((n) => n.endsWith('.json')).map((n) => join(parts, n)) : [])];
    yield files.flatMap((path) => {
      // One being written now is read the next time.
      try {
        const read = JSON.parse(readFileSync(path, 'utf8'));
        return Array.isArray(read) ? read : (read.messages ?? []);
      } catch {
        return [];
      }
    });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { values } = parseArgs({ options: { since: { type: 'string', default: '' }, until: { type: 'string', default: '' }, data: { type: 'string', default: join(process.env.APPDATA ?? '', 'Faber') } } });
  const at = (date, none) => (date === '' ? none : new Date(`${date}T00:00`).getTime());
  const since = at(values.since, Date.now() - 7 * 86_400_000);
  const rows = tally(saved(join(values.data, 'conversations'), since), since, at(values.until, Infinity));
  const all = rows.reduce((sum, { ms }) => sum + ms, 0);
  console.log('| Kind | Hours | Share | Runs | Median |\n| --- | --- | --- | --- | --- |');
  for (const { kind, ms, runs, median } of rows) console.log(`| ${kind} | ${(ms / 3_600_000).toFixed(1)} | ${Math.round((100 * ms) / all)}% | ${runs} | ${(median / 1000).toFixed(1)} s |`);
}
