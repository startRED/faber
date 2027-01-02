# Evaluations

What the AI writes, measured with the real CLIs.


Tests replay recorded CLIs, so they prove what Faber sends and draws, never what a model writes back. Three opt-in
evaluations ask the real CLIs instead, with the person's own sign-in, and never run in tests or CI: which catalog skill the
AI opens (`scripts/bench/skill-eval.mjs`, [measured](../design/catalog-kits.md#how-the-ai-chooses)), Auto's router
(`node scripts/bench/route-eval.mjs [--runs 1] [--effort low|medium] [--vendor claude|codex]`, over the labelled requests
of `src/core/route/labelled.ts`) and the words Faber gives both CLIs (`node scripts/evals/persona-eval.mjs`, task 130, an idea
from T3 Code's `evals/`). The last runs synthetic cases the way the owner writes: one per weak spot the
2026-10-29 diagnosis found (English helper titles on a Portuguese screen, technical words let in by a pasted log) or
the owner's language rule (a Portuguese screen and a message of only a pasted
English log gets Portuguese), one for the answer's shape and normal-use controls that both versions must pass (among
them an English screen with a person writing Portuguese, and the reverse: the person's words win). A case with a
screen language gets the words Faber builds for that screen. Silence about what still runs has no case: `claude -p` waits for a
background command before it answers, and one `codex exec` turn cannot start one, so no single headless turn shows it. Each
case runs `--samples` times per CLI with the old words (`scripts/evals/persona-eval/persona-v30.json`, frozen before R643 with
the drawing tools; `persona-v8.json` is the side task 130 compared) and the new ones (`scripts/evals/persona-eval/words.mjs`, which the script reads
by itself), on the same model,
each in a fresh folder; Codex runs the cases one `codex exec` turn can hold. A project lead's cases
(`scripts/evals/persona-eval/lead-cases.mjs`, task 454) run one per rule that left the lead's always-loaded words for a guide
(a lasting choice recorded and an ordinary task left out, a bug reproduced with the caller's input and the same kind of
mistake named, a plan whose steps name files, a table as a piece, a page looked at after its last edit), one for a
sentence cut as a repeat, and five for what went wrong in real use (R642): a question answered with no change, work told as
delivered while the copy people use is still old, a count where the names were wanted, a night alone, and a request that
cannot be had as stated. Six `view-*` cases (R643) offer Faber's own drawing tools through a small server
(`scripts/evals/persona-eval/view-server.mjs`): four requests easier seen than read must be drawn, two must not; `step-words`
checks that each command is described in the person's language, since those words are the step they see. A small model tells the words apart best there: a strong one passes most of them with either side. They run in Claude Code (the guide folder as a plugin), Codex (the line that points to it) and
Antigravity (`agy -p` in an empty profile), with a folder seeded per case, and pass on what the agent left and ran; the
new side also prints whether it opened the guide. The grader is plain functions with unit tests (`scripts/evals/persona-eval.test.mjs`, in
`npm run test:scripts`); the run prints passes per case and side and the cost (Claude Code's figure, both CLIs' tokens),
and keeps every answer in `target/persona-eval/`. Claude Code adds the signed-in account's email to every run, and a name in it can pull an answer
toward another language with either version, so compare the two sides, never one side's count alone. A change to the persona runs it before landing and names the result. The largest prompt Faber appends (a project lead's)
has a byte budget in `tests/node/drivers/claude_flags.test.ts` (E2 of the 2026-11-13 harness study): raising it is a change
with this evaluation's number, never a silent growth. A change to when a lead starts a team also runs
`node scripts/bench/selfdev.mjs split` ([self-development](self-development.md)).

## Guides carry their tests

Each first-party guide (`frontend-craft`, `frontend-proof`, `media-craft`, `media-proof`, `workflow-proof`,
`roblox-game-dev`, `project-notes`) keeps three to five cases in `tests/evals/guides/<name>/` (task 451), outside the app. A
guide written for an older model turns into dead weight or a wrong instruction, and nobody re-reads guides; running the
same case with and without the guide notices. Each case is a request written the way a person who does not program
writes it, chosen where the plain tool is likely to fall short without the guide.

The layout is Claude Code's `claude plugin eval` layout, followed exactly: `<case>/prompt.md` (front matter:
`max_turns`, `timeout_seconds`, `allowed_tools`, `tags`; body: the request), `<case>/graders/<name>.md` (one
grader each, its options in the front matter) and, for a case that starts from files, `case.yaml` naming `scaffold.sh`,
which copies `workspace/`. Claude Code has no graders written as code, so the cases use only its `regex`, `file_exists`
and `tool_used` types, and `scripts/evals/guide-eval.mjs` computes those same three with plain functions. Our own addition is
`samples.json`: the grader tests, made-up results that each name the graders they must fail; one passes them all, and
every grader is shown failing. A tag says what a run costs: `light` (an answer), `build` (writes files), `tools` (runs a
browser, ffmpeg or speech). A grader on the whole session (`target: trace`) may not match the guide's own words, since a
session that read the guide holds them.

- `node scripts/evals/guide-eval.mjs --validate` runs offline: every case parses, lets the guide load (`Skill` in its tools)
  and passes its grader tests. `scripts/evals/guide-eval.test.mjs` (in `npm run test:scripts`) runs the same and fails when any
  grader is removed or loosened.
- `--preview [--only <guide,...>] [--tools claude,codex] [--samples 3]` prints, per guide and tool, how it would run,
  how many runs and what they would cost, and starts nothing but `claude plugin eval --help`. The cost per run comes
  from Claude Code's own figures in the first measurement (an answer about US$ 0.10, files written 0.15, a browser at
  work 0.45); Codex on a subscription has no price and counts at the same rate. On 2026-12-03 the whole set at three
  samples was 432 runs, about US$ 112.
- `--run --budget <usd>` runs every case `--samples` times per tool in three arms: `guide`, `empty` (the same
  `SKILL.md` with its body removed, the control) and `none`, each in a fresh folder under `--work` (default: the
  system's temporary folder, outside any repository whose instructions would leak in). It stops before a run would pass
  the budget. Never start it without a budget the owner gave for that run.

Claude Code gets the guide as a plugin, as Faber's Projects deliver it. It runs through `claude plugin eval` when the
installed tool offers it (the script asks the tool) and can run every case of that guide: on native Windows its eval
refuses any case that grants a shell, so those guides run as the script's own pair of `claude -p` runs with
`--plugin-dir`. Codex gets the line Faber's index gives, pointing to the guide's file, through `codex exec`. Antigravity
is left for later: it has no headless way to run a case with and without a guide yet.

A run's score is the share of its graders that passed, a case's the mean of its samples, an arm's the mean of its cases;
a run that failed (an error, a time-out, a guide that did not load) is left out and the verdict waits. One line per guide
and tool goes to `bench/guide-eval/measurements/<date>.jsonl`, with the three scores, the lift (`guide` minus the better
of `empty` and `none`) and a verdict. A lift of 0.15 or more keeps the guide; less watches it, and a second run in a row
of the same guide text without lift proposes removing it to the owner, who decides. No verdict when the emptied guide
scores more than 0.15 above none (the control failed: noise, or the description alone helps), when none already scores
0.85 or more and the real guide cannot be told from the emptied one (the cases are too easy), or when the budget or a
failed run stopped it early. A run of the script's own pair never gets more than what is left of the budget after the
runs in flight, and one that never reports its cost counts at that whole cap; Claude Code's own eval checks its ceiling
before each run, so it may pass it by the run in flight.

The first measurement (2026-12-03, Claude Code only, one sample, US$ 6.09 of a US$ 8 cap) was for calibrating cost.
`frontend-proof`: guide 1.00, emptied 0.42, none 0.42, keep. `project-notes`: guide 1.00, none 0.00, but the emptied
guide 0.78, so no verdict: its description alone (`.faber/notes/`) carries most of the lift. `roblox-game-dev`: guide
0.79, none 0.46, no verdict, since the cap stopped the emptied arm after three of four cases. Run it when a guide changes and when a new model or tool version arrives. `src/projects/guide.ts` reads only each
`SKILL.md`; the cases never reach the app.

The guides a project session's own words name (`src/projects/guide/skills/`: `team-work`, `record-decision`,
`fix-a-bug`, task 454, and `workflow-proof`, R642) hold rules that used to be always loaded, so their cases are the lead cases of
`scripts/evals/persona-eval.mjs` above, old words against new, rather than folders under `tests/evals/guides/`.
