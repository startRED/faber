// Two checks on the retirement of the Rust engine and of Tauri. The only Rust left is the addon's (winproc/, native/).
//
//   node scripts/checks/retire-check.mjs                                  nothing of what left is named again (part of `npm run lint`,
//                                                                  so a merge cannot bring it back)
//   node scripts/checks/retire-check.mjs <before> [after, HEAD by default]  also: src/, ui/ and native/ are the same in both, so the
//                                                                  last comparisons of the two engines stand for the second
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

const GONE = [
  // The Tauri shell. `@tauri-apps/cli` stays: it signs the updates that every installed 2.0 checks.
  'src-tauri', 'tauri\\.conf', 'tauri-action', '@tauri-apps/api', '"tauri"[[:space:]]*:', 'run tauri',
  // The first engine, as a program to compare with.
  'FABER_REFERENCE', 'FABER_REFBIN', 'ts-refbin', 'reference\\.exe',
  // Its crates, and the launcher that compiled them.
  'scripts/cargo\\.mjs', '-p faber-(core|store|projects|drivers|engine|host|channel|testkit|builds)([^a-z]|$)',
];
/** Its source folders: a comment that points into one sends its reader after a file that is gone. */
const GONE_FOLDERS = ['(^|[^a-z/-])(engine(-(core|store|projects|drivers))?|host|channel|testkit|src-tauri)/src/'];
/** The lines of package.json, scripts/, .github/ and the code that name what left, as `file:line:text`. Tests may name it, to refuse it. */
export function named(root) {
  const search = (patterns, paths) => {
    try {
      return execFileSync('git', ['grep', '-n', '-I', '-E', ...patterns.flatMap((p) => ['-e', p]), '--', ...paths], { cwd: root, encoding: 'utf8', windowsHide: true }).trim().split('\n');
    } catch (error) {
      if (error.status === 1) return [];
      throw error;
    }
  };
  const out = [':(exclude)scripts/checks/retire-check.mjs', ':(exclude)scripts/*.test.mjs'];
  return [...search(GONE, ['package.json', 'scripts', '.github', ...out]), ...search(['cargo'], ['package.json']), ...search(GONE_FOLDERS, ['src/*.ts', 'src/*.js', 'ui', 'tests/screen', ':(exclude)src/core/route/labelled.ts'])];
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const root = resolve(import.meta.dirname, '../..');
  const [before, after = 'HEAD'] = process.argv.slice(2);
  const found = named(root);
  if (found.length) console.error(`What left is named again:\n${found.join('\n')}`);
  const changed = before
    ? execFileSync('git', ['diff', '--name-status', '--no-renames', before, after, '--', 'src', 'ui', 'native'], { cwd: root, encoding: 'utf8', windowsHide: true }).trim()
    : '';
  if (changed) console.error(`The retirement changes the app:\n${changed}`);
  else if (before) console.log(`src/, ui/ and native/ are the same in ${before} and ${after}.`);
  process.exitCode = found.length || changed ? 1 : 0;
}
