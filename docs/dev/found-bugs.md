# Found bugs

Since 2026-12-26 (R633) a bug seen while doing something else is never left to somebody's memory. Fix it in the same turn when it is
small; otherwise save it at once: `node scripts/bugs.mjs add "<what a person sees>" --body-file <path>`. The body says how to see it,
the cause if known, and what done looks like. The issue is public: no names, addresses, personal paths or private words.

- It becomes a GitHub issue labelled `fix before release`. `preview.yml` and `promote-stable.yml` stop, naming the open ones,
  until none is left, and the landing that fixes the last one carries what waited; when GitHub cannot be read they stop too. `tasks.mjs next` shows them before it gives a new task.
- The commit that fixes one ends with `Fixes #<number>`. GitHub closes the issue when the commit reaches `main`; if it
  stays open there, close it by hand with the commit's address. A stable is a preview at least a day old: it has the fixes that preview had.
- To let one wait, the owner says so and the label is taken off; the issue stays open as an ordinary bug. That is also the way out
  for an urgent release. A report from a person outside gets the label once a session has seen the bug happen.
- An idea or a wish is not a bug: it goes to `docs/ideas/` or `docs/tasks/later/`.
