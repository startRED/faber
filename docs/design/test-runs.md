# Test runs

What the AI reads after a test run: in Verify, and in a run it starts in its own shell. How checks run is in
[projects](projects.md#how-checks-run).

Verify picks its checks from what the conversation changed, counted from the branch its copy came from, here or on the
remote, whichever the copy holds more of (`forkPoints`): commits of others a copy brought in are never its own. The
Changes tab counts the same way.

A test run costs the AI every line it prints, passing ones included, each time it runs. Faber reads Cargo's libtest,
Vitest, Jest, pytest, `go test` and Node's own runner (`src/projects/project/proof/output/runs.ts`, `node.ts` beside it): Verify returns each failure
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
read it, and the short form names it by its whole path; run logs keep their own last 20, apart from the checks' logs. A
name already taken, by a link or another run's log, is left alone and the next number is tried; no log or `.gitignore`
is written through a link. No log written whole, no short form. Not covered: a `.faber/verify` swapped for a link
between Faber's check of it and its write, which would take a command racing Faber's own (in a guarded mode, one the
person approved); closing it needs file calls relative to a held folder handle.

A test run or a build Claude Code starts in its own shell also asks for room first (`src/projects/verify/room.ts`, a
`PreToolUse` callback beside the other). With 4 GB free nothing waits: six agents running tests at once ended in 18 s
together and in 21 s two by two (2027-01-02). Under 4 GB starts are 3 s apart; under 2 GB one waits for memory and
after 45 s runs anyway, those that waited together 3 s apart while the hook's minute allows it. The answer is always empty: it neither allows nor changes a command.

Which AI gets it for the commands it runs itself, read on 2026-12-03 on the makers' pages (Claude Code 2.1.335, Codex
0.173.0):

- Claude Code: yes. The settings reference says `disableAllHooks` outside managed settings turns off user, project,
  local and plugin hooks, while hooks the Agent SDK registers in process keep running, and the hooks reference says a
  `PostToolUse` answer's `updatedToolOutput` replaces a built-in tool's output. Faber's driver already answers the
  stream-json control protocol those hooks use (`can_use_tool`, `mcp_message`), so its hook is a callback of its own, never
  a command, and guarded modes keep `"disableAllHooks": true`: the person's and the project's hooks stay exactly as off.
  The driver (`src/drivers/claude/test_runs.ts`) registers it with the `initialize` request before a project
  session's first turn (its agent, a helper, a reviewer; never Chat, a side question or a quick question on the side),
  for `PostToolUse` after Bash and PowerShell only, and answers each `hook_callback`. A long run that passed comes back as
  its short form, its log named by its whole path, since the shell may have changed folder; anything else gets an empty
  answer and keeps its output. The answer never carries a permission decision, and the log goes to the folder Faber
  started the session in, never one the request names. Not confirmed without a live run: whether `--safe-mode`
  (Isolated) keeps such a hook, since that page lists hooks among what it turns off without naming these; whether the
  `tool_response` a hook gets holds the whole output or the copy Claude Code cut for the model (with a cut copy the
  tally or a failure may be missing, and the run passes through, or the log holds only that copy); and failing runs. A
  command that exits with an error comes back as an error result (`tests/fixtures/security-probes/claude.json`:
  `Exit code 1`, not ok), and the Bash output type has no exit code, its `returnCodeInterpretation` being only for
  "non-error exit codes". Such a result most likely fires `PostToolUseFailure`, which may only add `additionalContext`,
  so the hook registers only `PostToolUse` and shortens only runs that pass. A command Faber wraps for its sandbox in a
  guarded Windows session most likely reaches the hook as the wrapped command, which names no runner, so there the run
  keeps its output. The engine test's session
  (`tests/fixtures/claude/test-run-hook.jsonl`) is written in the recorded shape from the protocol, not recorded.
- Codex: no. A hook that is not managed runs only after the person trusts its exact definition, recorded against its
  hash in Codex's own state. The only way past that, `--dangerously-bypass-hook-trust`, would run the person's and the
  project's hooks too, and guarded modes start Codex with `--disable hooks`. The app-server reports hooks
  (`hook/started`, `hook/completed`) but gives the client none of its own. Codex keeps today's output.
- Antigravity keeps today's output: its hooks page does not say a hook may replace a tool's output.
