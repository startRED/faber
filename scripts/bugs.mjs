// Bugs found while doing something else (docs/dev/found-bugs.md). A session that sees one and does not fix it in
// the same turn saves it here, so it does not depend on anybody remembering. Each is a GitHub issue with the label below;
// `auto-release.yml` and `promote-stable.yml` run `gate`, so no preview or stable goes out while one is open.
//
//   node scripts/bugs.mjs add "<what a person sees>" --body-file <path>   saves one and prints its address
//   node scripts/bugs.mjs list                                            the open ones, oldest first
//   node scripts/bugs.mjs gate                                            exits 1 and names them while any is open
//
// The commit that fixes one ends with `Fixes #<number>`: GitHub closes the issue when that commit reaches `main`. One the
// owner lets wait loses the label and stays open as an ordinary bug. Only people with write access can put labels on, so
// a stranger's report never holds a release.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const LABEL = 'fix before release';

const plain = (title) => title.trim().toLowerCase().replace(/\s+/g, ' ');
/** The open bug that already says this, so two sessions that find the same one save it once. */
export const same = (open, title) => open.find((bug) => plain(bug.title) === plain(title));

/** One line for each bug, oldest first. */
export const lines = (open) => [...open].sort((a, b) => a.number - b.number).map((bug) => `#${bug.number} ${bug.title}\n    ${bug.url}`);

/** What is wrong with the words of a new bug, or null. The issue is public and read by someone who was not there. */
export function problem(title, body) {
  if (!title?.trim()) return 'Say in the title what a person sees.';
  if (!body?.trim()) return 'Say in the body how to see it, the cause if known, and what done looks like.';
  if (/[\w.+-]+@[\w-]+\.\w+|[\\/](?:users|home)[\\/]\w/i.test(`${title}\n${body}`)) return 'The issue is public: take out e-mail addresses and paths of a personal folder.';
  return null;
}

const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
export const openBugs = () => JSON.parse(gh('issue', 'list', '--label', LABEL, '--state', 'open', '--limit', '100', '--json', 'number,title,url'));

function main([command, ...rest]) {
  if (command === 'list' || command === 'gate') {
    const open = openBugs();
    if (!open.length) console.log('No found bug waits for the next release.');
    else console.log([command === 'gate' ? 'No release goes out while these are open:' : 'To fix before the next release:', ...lines(open)].join('\n'));
    return command === 'gate' && open.length ? 1 : 0;
  }
  if (command === 'add' && rest.length === 3 && rest[1] === '--body-file') {
    const [title, , file] = rest;
    const body = readFileSync(file, 'utf8');
    const wrong = problem(title, body);
    if (wrong) return console.error(wrong), 1;
    const known = same(openBugs(), title);
    console.log(known ? `Already saved: ${known.url}` : gh('issue', 'create', '--title', title, '--label', 'bug', '--label', LABEL, '--body-file', file));
    return 0;
  }
  console.error('usage: node scripts/bugs.mjs add "<title>" --body-file <path> | list | gate');
  return 2;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    // Not knowing is not "none": the gate stays shut and says why.
    console.error(`The found bugs could not be read or saved: ${String(error.stderr || error.message).trim()}`);
    process.exitCode = 1;
  }
}
