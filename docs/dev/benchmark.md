# Benchmark

The light benchmark: how to run it, what it measures and what it leaves out. The plan it follows is "Goals" in [product/README.md](../product/README.md#goals).

## Run it

One command, from the repository root. It spends real quota on the person's own subscription, so it is never part of the tests or CI with real CLIs:

```bash
node scripts/bench/light.mjs
```

Start it by hand at below-normal priority so a game in front keeps the processor. `--dry-run` lists the requests and starts nothing. It does not wait for a quiet account: run it when nothing else uses the account. It refuses to start on an AI that would bill per use, or whose plan it cannot read.

| Flag | Default | Meaning |
| :--- | :--- | :--- |
| `--only id,id` | all | The requests to run (the `id` of a file in `bench/requests/`) |
| `--plain claude\|codex` | claude | The plain CLI Faber is measured against; run twice for both |
| `--vendors claude[,codex]` | same as `--plain` | The CLIs Faber may use (Auto picks among them) |
| `--cap-usd`, `--per-run-usd` | 8, 1.5 | The run's cap in API-equivalent dollars, and what one side of one request may spend |
| `--plain-model`, `--plain-effort` | claude-sonnet-5-6 medium (Codex: gpt-6.1-sol medium) | The plain CLI's model |
| `--judge-model`, `--judge-effort` | strongest measured profile of the selected vendor | Optional overrides for the fresh judge |
| `--timeout-secs` | 1200 | The limit for one message |
| `--dir`, `--run-id` | the system temp folder's `faber-bench`, the time | Where the run folder `<dir>/<run-id>/` goes; an existing one is refused |

## What a run does

A real run first copies `bench/requests/`, `bench/fixtures/` and `bench/proofs/` into its `inputs/` folder, so later edits of the checkout change no run under way. `--dry-run` creates no folder.

For each request in `bench/requests/` (a header, the prompt exactly as a person would type it and maybe [later messages](bench-messages.md)):

1. Builds the starting folder (`bench/fixtures/<name>.mjs`, or a README) under the run folder; a project's is a git repository.
2. Runs the plain CLI in its own copy (`claude -p` or `codex exec`, the person's own sign-in, Full access), then Faber in another: the engine of `src/` with a data folder of its own, Auto, in Chat or Projects (with a separate copy), through `scripts/bench/faber-turn.mjs`.
3. Runs the request's proof (`bench/proofs/<name>.mjs`, a Node script that prints one JSON line) on each result. A non-zero or missing exit code fails the proof even if its output claims success.
4. Has a fresh session judge both results blind: the final reply, the files and the proof's result as "A" and "B", the sides alternating from one request to the next and the first chosen by the run id, with the app's name and the folder scrubbed from the text. The judge prefers a vendor that wrote neither side; a named judge model or effort goes to the vendor the plain side is not.
5. Writes `results.json` (everything, raw) and `tables.md` into the run folder after each request, so a run that is cut keeps what it paid for.

The folder-organizing fixture includes a backup with the same content as another file. Its proof keeps the original count of each file's content: losing one fails, and so does adding a copy. Runs from before that backup are not matched baselines.

The invoice proof runs the submitted tests through Node's normal discovery in two temporary copies. In one copy it reintroduces only the zero-quantity charge. Both copies retain input validation and the module's exports. The same tests must pass in the first copy and fail in the second. [Node test runner](https://nodejs.org/api/test.html) · [Mutation testing](https://stryker-mutator.io/docs/)

Measured per request and side: the verdict and its reason, the proof, the reply's own time and reported tokens and API-equivalent cost. Claude supplies `total_cost_usd`. Plain Codex tokens use the existing model pricing when one completed turn has every token counter and its input fits the short-context tier; anything else has unknown cost. Faber's cost is what its own ledger grew by, routing and helpers included. An unknown cost stays unknown in rows and totals, and nothing more is paid for.

Tokens count input, output and cache writes as first-time tokens. Faber's token counts leave out its router and other side calls; its dollars hold them.

The budget is checked before each request, side and judge. Faber's side is interrupted when its allowance is spent or its cost becomes unknown; plain Claude and a Claude judge also receive `--max-budget-usd`. These are admission limits, not absolute ceilings: calls already in flight may pass them.

Claude judges disable tools and settings sources. Codex judges use an ephemeral read-only session in an empty folder and ignore user configuration but keep the sign-in, with shell, web search, hooks and app, browser and plugin integrations off.

## Reading the tables

The verdict line counts Faber, plain and ties, and how many came from a judge of neither side's vendor; only those are independent opinions. "Cost per solved request" counts runs, runs with a proof, solved (proof passed inside the time limit), timeouts, all dollars, dollars per solved request and first-time tokens. A failed run still costs; one unknown cost makes the total unknown. Judge a model or a change by dollars per solved request at an equal or better solved count, never by price per token. A request that was not run is listed with its reason. The goal of 9 in 10 needs more evidence than one run of this sample.

## Request coverage

The sample has Projects requests (organize files, build a to-do app, fix an invoice bug, migrate preferences without data loss, summarize a CSV export, a sign-in screen, a page that explains rainbows, and an expense tracker built from an empty folder and then [changed](bench-messages.md)) and Chat requests. The visual requests have no proof program: the blind judge reads each whole page (a file up to 48 KB is shown uncut). The maintenance and data proofs run local Node programs with no network or AI calls; their own checks are in `scripts/bench/practical.test.mjs`. It is a sample, not the full qualification set.

## First-word engine budget

`tests/node/host/first_word.test.ts` runs with the Node tests, without an account ([the rule](../product/README.md#goals)): one cold send and 20 warm ones per vendor to a stand-in CLI, with only the fastest warm one capped at 400 ms.

## Browser reads

`bench/browse/` holds fixed local pages (shop, long article, sign-up form, secrets); `tests/ui/browse-bench.check.ts` reads them as the host does and counts tokens with `scripts/tool-tokens.mjs` plus 60 for the lines Faber adds. Old = the whole page text on every call.

| Page | Old read | First read now | Repeat read now | Flow (calls) old → now |
|---|---|---|---|---|
| Shop (60+ controls) | 899 | 1788 | 67 | 3617 → 2112 (4) |
| Article | 2254 | 2524 | 67 | 4508 → 2591 (2) |
| Sign-up form | 121 | 277 | 67 | about 850 → 833 (7) |

A repeat read is 92 to 97% smaller on the big pages (target 60 to 85%); the first read is larger than the old one because it also lists every control. The tiny form cannot win: its header and control list outweigh its text. The same checks click every enabled control of the shop by number: zero wrong targets, and a renamed control is refused.

Flows in one call (`steps`): the sign-up form as one flow is two reads (the first and the last) plus a log line per step, under 700 tokens in the check, against seven reads before; a failed step stops the flow and the agent gets the page as it stands. A click now waits for its control to be on view, enabled and still, so a button that animates in is clicked once it rests.

## What it does not do yet

- Codex: the harness runs plain Codex (`--plain codex`) and lets Faber use it (`--vendors claude,codex`), but its event reader was written from the documented format and has not met a live account. A request with later messages needs `--plain claude`.
- Judge availability means an installed CLI on PATH, not a verified sign-in or spare quota. A failed judge is reported without retrying another vendor.
- One judging pass per request, without a swapped second pass; the alternating deal spreads the leaning toward the first answer.
- The plain side is unguarded: it runs with bypassPermissions (or danger-full-access) and loads this PC's hooks, instructions and MCP servers. The prompts are benign.
- The proofs run the agent's code on this PC, as the agent itself already did.
- The research proof checks at most 20 distinct cited links; reachability does not verify the cited facts.
- Creative media, live-model speed to first token, precision and memory are measured elsewhere or not yet.

A dated report of a run lives in [research/](../history/research/) (the first: [2026-10-22/benchmark-light.md](../history/research/2026-10-22/benchmark-light.md)). Its pure parts (request files, the deal, the verdict, what a CLI reported, the tables) are `scripts/bench/light-report.mjs`, checked with the runner by `scripts/bench/light.test.mjs`.

Pictures (`shot`): the check draws the numbers on the bench page, takes one control and refuses a point that has a control; a picture is asked for, so reads stay text and cost no picture tokens.
