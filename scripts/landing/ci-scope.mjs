// Which parts of CI a change set needs, so it starts only those jobs (R163). `scripts/landing/land.mjs` reads the same rules.
//
//   git diff --name-only A...B | node scripts/landing/ci-scope.mjs
//
// prints one line per decision for $GITHUB_OUTPUT: `lints=`, `node=`, `ui=`, `screen=`, each `true` or `false`. The lints
// run for any file that is not only words. An empty list proves nothing, so everything runs.

export const SUITES = ['node', 'ui', 'screen'];

/** The first rule that matches a path wins; a path no rule matches needs every suite. */
const RULES = [
  // The queue's, the release's and the reports' own scripts, and the scripts' tests: only `npm run test:scripts` reads them.
  { files: ['scripts/landing/land.mjs', 'scripts/tasks.mjs', 'scripts/release/channel.mjs', 'scripts/landing/pace.mjs', 'scripts/landing/direction.mjs'], suffixes: ['.test.mjs'], suites: [], lints: true },
  { prefixes: ['docs/'], suffixes: ['.md'], suites: [] },
  { prefixes: ['tests/ui/'], suites: ['ui'] },
  { prefixes: ['tests/screen/'], suites: ['screen'] },
  { prefixes: ['tests/node/'], suites: ['node'] },
  // The installer's sources and proofs: the node tests read them as text, `installer-proof.yml` and the release run them.
  { files: ['scripts/release/prove-install.mjs', 'scripts/release/probe-install.mjs'], prefixes: ['installer/windows/'], suites: ['node'] },
];

function ruleFor(file) {
  const path = file.replace(/^\.\//, '');
  return RULES.find((r) => (r.files ?? []).includes(path) || (r.prefixes ?? []).some((p) => path.startsWith(p)) || (r.suffixes ?? []).some((s) => path.endsWith(s)));
}

/** The suites one path needs. */
export const suitesFor = (file) => ruleFor(file)?.suites ?? SUITES;

/** Words need no suite and no lint. */
export function isWords(file) {
  const rule = ruleFor(file);
  return rule !== undefined && rule.suites.length === 0 && !rule.lints;
}

/** Every decision for a change set. */
export function scope(files) {
  if (files.length === 0) return { lints: true, node: true, ui: true, screen: true };
  const needed = new Set(files.flatMap(suitesFor));
  return { lints: !files.every(isWords), ...Object.fromEntries(SUITES.map((s) => [s, needed.has(s)])) };
}

/** The suites the PC runs before queueing a change to `files`: the ones CI would run, the lints aside. */
export function toCheck(files) {
  const needed = scope(files);
  return SUITES.filter((suite) => needed[suite]);
}

/** The cheap checks the PC runs before queueing, so a lint error never costs a queue round. */
export function lintsFor(files) {
  return [
    ...(files.some((f) => /\.rs$|(^|\/)(Cargo\.(toml|lock)|rustfmt\.toml)$|^\.cargo\//.test(f)) ? ['fmt'] : []),
    ...(files.some((f) => /^(ui|src|tests)\/.*\.(tsx?|js)$/.test(f)) ? ['lint'] : []),
    ...(files.some((f) => /\.tsx?$|(^|\/)tsconfig[^/]*\.json$/.test(f)) ? ['typecheck'] : []),
    'docs',
  ];
}

/** The commit status the PC posts when its full check of a queued tree passed (R190 V2). */
export const STATUS = 'faber/verify';

/** What that status says: the very tree it checked and the suites that passed on it. */
export const statusText = (tree, suites) => `tree ${tree} covers ${suites.join(' ')}`;

/** The suites a `faber/verify` description covers for `tree`: none unless it names that very tree, in its exact words. */
export function covered(description, tree) {
  const found = /^tree ([0-9a-f]{40}) covers ((?:node|ui|screen)(?: (?:node|ui|screen))*)$/.exec(description ?? '');
  return found && found[1] === tree ? [...new Set(found[2].split(' '))] : [];
}

if (process.argv[1]?.endsWith('ci-scope.mjs')) {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const files = Buffer.concat(chunks).toString('utf8').split('\n').map((line) => line.trim()).filter(Boolean);
  const decided = scope(files);
  // A green `faber/verify` of this very tree leaves out the suites it covers. The lints always run.
  const done = covered(process.env.FABER_VERIFY, process.env.TREE);
  if (done.length) process.stderr.write(`${STATUS} covers ${done.join(' ')} on this tree: CI leaves them out\n`);
  for (const suite of done) decided[suite] = false;
  for (const [name, needed] of Object.entries(decided)) process.stdout.write(`${name}=${needed}\n`);
}
