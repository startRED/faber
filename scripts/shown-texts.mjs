// Every text in `ui/locales/en.ts` is shown somewhere: a screen or the standalone demo names it, the engine or the shell
// returns the key, or the screen builds it from a fixed start (`look.${id}.name`). A text nothing shows still has to be
// translated and reviewed in every language, so a key that loses its last use goes in the same commit.
//
//   node scripts/shown-texts.mjs

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** The keys of the English texts: each entry starts a line, indented by two spaces and quoted either way. */
export const keys = (en) => [...en.matchAll(/^  (['"])((?:(?!\1).)*)\1:/gm)].map((found) => found[2]);

/** The fixed starts of keys built at run time: a template literal or a Rust format string with a dot before its first hole. */
export function builtStarts(code) {
  const starts = [];
  for (const text of code) {
    for (const [quote, hole] of [['`', '${'], ['"', '{']]) {
      for (const piece of text.split(quote).slice(1)) {
        const at = piece.indexOf(hole);
        const start = piece.slice(0, Math.max(at, 0));
        if (start.includes('.') && /^[A-Za-z0-9._]+$/.test(start)) starts.push(start);
      }
    }
  }
  return starts;
}

/** Every text between two quotes of one kind with no quote of any kind inside, and between two escaped ones. One pass. */
export function quoted(code) {
  const found = new Set();
  for (const text of code) {
    let last = null;
    for (const { 0: quote, index } of text.matchAll(/['"`]/g)) {
      if (last?.quote === quote) {
        const inside = text.slice(last.index + 1, index);
        found.add(inside);
        if (quote === '"' && text[last.index - 1] === '\\' && inside.endsWith('\\')) found.add(inside.slice(0, -1));
      }
      last = { quote, index };
    }
  }
  return found;
}

// "What's new" reads every `notes.<id>.<kind>` from the English file itself (ui/notes.ts). Old saved replies still render
// their halt reason, route reason and act lines through the screen.
const listed = (key) => /^notes\.(\d+|next(-\d+)?)\./.test(key) || ['reason.keepGoing.checks', 'reason.autoCheaper', 'wake.secondOpinion'].includes(key);

export function unshown(english, code) {
  const [starts, named] = [builtStarts(code), quoted(code)];
  return keys(english).filter((key) => !listed(key) && !named.has(key) && !starts.some((start) => key.startsWith(start)));
}

const root = resolve(import.meta.dirname, '..');
// The Rust folders count while they are in the repository.
const FOLDERS = ['ui', 'src', 'engine/src', 'engine-core/src', 'engine-drivers/src', 'engine-projects/src', 'engine-store/src', 'src-tauri/src', 'host/src', 'channel/src', 'cli/src'];

function sources() {
  const files = FOLDERS.filter((folder) => existsSync(join(root, folder)))
    .flatMap((folder) => readdirSync(join(root, folder), { recursive: true }).map((name) => join(root, folder, name)))
    .filter((file) => /\.(tsx?|c?js|rs)$/.test(file) && !/[\\/]ui[\\/]locales[\\/]/.test(file));
  // The standalone demo stages its texts outside the app.
  return [...files, join(root, 'scripts', 'stageshow.mjs')].map((file) => readFileSync(file, 'utf8'));
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const english = readFileSync(join(root, 'ui/locales/en.ts'), 'utf8');
  if (keys(english).length <= 500) throw new Error('The keys of ui/locales/en.ts were not found');
  const unused = unshown(english, sources());
  if (unused.length) console.error(`Texts in ui/locales/en.ts that nothing shows: ${unused.join(', ')}`);
  process.exitCode = unused.length ? 1 : 0;
}
