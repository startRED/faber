// A pattern that takes quadratic time on a long run of one character freezes the engine for minutes, and a project, a page or a
// CLI chooses the text. No rule on how a pattern is written tells them apart (`/ +$/` is slow, `/(?<! ) +$/` is not), so each
// one in `src` is run on such text.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseSync } from 'vite';

const SRC = join(import.meta.dirname, '../../src');
/** Known ones, by file and pattern. contract-request: lane git owns `copy.ts`; the entry goes away with its fix. */
const KNOWN = new Set(['projects/project/copy.ts /\\/+$/']);

/** What a run may be made of: signs, blanks, a digit, letters, and each fixed text the pattern itself repeats. */
const SIGNS = [...' \t\n\r/\\.,;:"\'`()[]{}*_#-=0aA!?&<>|@$%+~\0\u00e9\u201c'];
const repeated = (pattern: string): string[] =>
  [...pattern.matchAll(/\((?:\?:)?((?:\\?[^()[\]\\|?*+^$])+|(?:\\[^a-zA-Z0-9]|[^()[\]\\|?*+^$])+)\)[+*]/g)].map(([, text]) => text!.replaceAll('\\', ''));
const AROUND = [['', '\u0001'], ['a', 'a'], ['\n', '/x']] as const;

/** The least of some tries: a busy computer stops any one of them. */
const spent = (pattern: RegExp, text: string, tries = 1): number =>
  Math.min(...Array.from({ length: tries }, () => {
    const from = performance.now();
    pattern.test(text);
    return performance.now() - from;
  }));
/** The run that makes a pattern slow. Its own time grows by sixteen between the two lengths; a linear one stays under a
 * millisecond. */
export function slowRun(source: string, flags: string): string | undefined {
  const pattern = new RegExp(source, flags.replace(/[gy]/g, ''));
  for (const run of [...SIGNS, ...repeated(source)]) {
    for (const [before, after] of AROUND) {
      const text = (length: number): string => before + run.repeat(length) + after;
      // One that doubles with each character would never end on the longer ones.
      if (spent(pattern, text(22)) > 25 && spent(pattern, text(22), 3) > 25) return run;
      if (spent(pattern, text(3_000)) > 2 && spent(pattern, text(12_000), 4) > 25) return run;
    }
  }
  return undefined;
}

interface Found { readonly file: string; readonly line: number; readonly source: string; readonly flags: string }
function patternsIn(file: string, code: string): Found[] {
  const out: Found[] = [];
  const visit = (node: unknown): void => {
    if (typeof node !== 'object' || node === null) return;
    if ('regex' in node && 'start' in node) {
      const { pattern, flags } = node.regex as { pattern: string; flags: string };
      out.push({ file, line: code.slice(0, node.start as number).split('\n').length, source: pattern, flags });
    } else for (const value of Object.values(node)) visit(value);
  };
  visit(parseSync(file, code).program);
  return out;
}

test('a slow pattern is told from one that only looks like it', () => {
  for (const slow of [/\s+$/, /[.,]+$/, /^["']+|["']+$/, /(?:\.exe)+$/, /^\d+\.?\d*$/, /[ \t]*\n/, /(?:\s*\(recommended\))*\s*$/i, /^(a+)+$/]) {
    assert.notEqual(slowRun(slow.source, slow.flags), undefined, String(slow));
  }
  for (const quick of [/(?<!\s)\s+$/, /^\s+/, /\.git$/, /^\d+(?:\.\d*)?$/, /\.[a-z]+$/, /^\s*(?:\d+\s*)?\|/]) {
    assert.equal(slowRun(quick.source, quick.flags), undefined, String(quick));
  }
});

test('no pattern of the engine takes quadratic time on a long run', () => {
  const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).map((name) => name.replaceAll('\\', '/')).filter((name) => name.endsWith('.ts'));
  const found = files.flatMap((file) => patternsIn(file, readFileSync(join(SRC, file), 'utf8')));
  assert.ok(found.length > 500, 'the patterns are read');
  const slow = found.flatMap(({ file, line, source, flags }) => {
    if (KNOWN.has(`${file} /${source}/${flags}`)) return [];
    const run = slowRun(source, flags);
    return run === undefined ? [] : [`src/${file}:${line} /${source}/${flags} on ${JSON.stringify(run)}: use withoutLast or withoutEnds of src/lib/text.ts, or start it with (?<!...)`];
  });
  assert.deepEqual(slow, []);
});
