# Test runs

What the AI reads after a test run: in Verify, and in a run it starts in its own shell. How checks run is in
[projects](projects.md#how-checks-run).

A test run costs the AI every line it prints, passing ones included, each time it runs. Faber reads Cargo's libtest,
Vitest, Jest, pytest and `go test` (`engine-projects/src/project/proof/output/runs.rs`): Verify returns each failure
with its place and message and the runner's own tally, never the run's last lines, and the whole output stays in its log.
What a test prints between the runner's own lines (`--nocapture`, `-s`, console blocks, parallel `go test -v`) stays in
the log.

The same reading gives `summary`, the short form of a run the AI starts in its own shell: one line with the runner, its
verdict and tally, each failure (at most 20, of 8 lines) and the path of the whole output. It shortens only when the
command names exactly one of those runners, beside nothing but a change of folder or a variable, with no pipe or
redirection but `2>&1`; the run has more than 40 lines; the runner's tally was read and every failure it counts was
read; nothing else failed (a build, a test program that died, panicked or printed no tally, a package that failed with
no test failing, an error no test owns, a coverage threshold, a pytest collection it interrupted); the exit code is known
and agrees; and the short form is under half the size. Anything else passes through untouched. Cargo and `go test` are
checked on recorded runs; no pytest, Vitest or Jest was installed, so theirs follow each runner's documented output.

The whole output goes to `.faber/verify/<millis>-run.log` in the conversation's folder, ignored by git, where the AI may
read it; run logs keep their own last 20, apart from the checks' logs. A name already taken, by a link or another run's
log, is left alone and the next number is tried; no log or `.gitignore` is written through a link. No log written whole,
no short form. Not covered: a `.faber/verify` swapped for a link between Faber's check of it and its write.

Which AI gets it for the commands it runs itself, read on 2026-12-03 on the makers' pages (Claude Code 2.1.335, Codex
0.173.0):

- Claude Code: yes. The settings reference says `disableAllHooks` outside managed settings turns off user, project,
  local and plugin hooks, while hooks the Agent SDK registers in process keep running, and the hooks reference says a
  `PostToolUse` answer's `updatedToolOutput` replaces a built-in tool's output. Faber's driver already answers the
  stream-json control protocol those hooks use (`can_use_tool`, `mcp_message`), so its hook is a callback of its own, never
  a command, and guarded modes keep `"disableAllHooks": true`: the person's and the project's hooks stay exactly as off.
  Two limits, not confirmed without a live run: whether `--safe-mode` (Isolated) keeps such a hook, since that page lists
  hooks among what it turns off without naming these; and failing runs. A command that exits with an error comes back as
  an error result (`tests/fixtures/security-probes/claude.json`: `Exit code 1`, not ok), and the Bash output type has no
  exit code, its `returnCodeInterpretation` being only for "non-error exit codes". Such a result most likely fires
  `PostToolUseFailure`, which may only add `additionalContext`, so there the hook would shorten only runs that pass.
  The hook waits for task 450, which changes the same driver.
- Codex: no. A hook that is not managed runs only after the person trusts its exact definition, recorded against its
  hash in Codex's own state. The only way past that, `--dangerously-bypass-hook-trust`, would run the person's and the
  project's hooks too, and guarded modes start Codex with `--disable hooks`. The app-server reports hooks
  (`hook/started`, `hook/completed`) but gives the client none of its own. Codex keeps today's output.
- Antigravity keeps today's output: its hooks page does not say a hook may replace a tool's output.
