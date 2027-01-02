# How Faber is built

How a change is proved, lands and becomes a version. The rules every session follows are in [AGENTS.md](../../AGENTS.md); this note leads to the page behind each of them.

## Code

- `scripts/proof.mjs`, `scripts/test-changed.mjs`, `scripts/docs.mjs`: everything a change must pass, the tests it needs, and the check of these notes and pages.
- `scripts/ship.mjs`, `scripts/landing/`: how a change reaches the shared base.
- `scripts/dev-edition.mjs`: the owner's everyday copy.
- `scripts/bugs.mjs`, `scripts/tasks.mjs`, `scripts/numbers.mjs`: found bugs, the queue of tasks and decision numbers.
- `scripts/release/`, `.github/workflows/`: versions, and what runs on GitHub.
- `scripts/screens/`, `tests/screen/run.ts`, `scripts/ui-suite.mjs`, `src/engine/testing.ts`: the app opened hidden, and the screen checks.
- `scripts/evals/`, `scripts/bench/`, `bench/`: what the AIs do with Faber's words, measured with the real programs by hand.
- `tests/coherence/weekly.md`: the weekly look for pages the code left behind.

## Depends on

- [engine](engine.md): its guide says how each kind of test is written.
- desktop: what an installer must prove.
- [product](product.md): what may enter at all.

## Pages

| Page | Read it when |
| :-- | :-- |
| [AGENTS](../../AGENTS.md) | Always: rules for every agent, the order of work, proof commands, commits |
| [testing](../../docs/dev/testing.md) | How a change is proven: the test commands, what each kind of test covers and CI |
| [workflow](../../docs/dev/workflow.md) | The lanes (how many, how big, how reviewed), lane claims, the task queue, a red base and the numbers given at landing |
| [landing](../../docs/dev/landing.md) | Merge on green: the queue, batches and local checks before landing |
| [found-bugs](../../docs/dev/found-bugs.md) | A bug found along the way: where it is saved and how it holds the next release |
| [dev-edition](../../docs/dev/dev-edition.md) | Faber Dev: the owner's separate copy that follows the green base and opens as a new person every time, or live on the real data with the finished pieces that have not landed yet |
| [mirror](../../docs/dev/mirror.md) | The real app in a browser: seeds, the loopback API and board comparison |
| [sentinel](../../docs/dev/sentinel.md) | The UX sentinel, the visual critique and the first-user review |
| [evals](../../docs/dev/evals.md) | Opt-in evaluations of what the AI writes with the real CLIs: the router, the persona, and whether each guide still helps |
| [benchmark](../../docs/dev/benchmark.md) | Running the light benchmark: the one command, what a run measures, what it leaves out |
| [bench-messages](../../docs/dev/bench-messages.md) | Benchmark requests with a second message, runs that go on without a side call's price, and the tables per message |
| [done-gate-eval](../../docs/dev/done-gate-eval.md) | The 20-task real-session false-"done" suite, the 10-case contract suite, offline proof validation and live runner |
| [week-test](../../docs/dev/week-test.md) | The 12-request multi-day week test across layperson-direct, expert-direct and layperson-faber arms |
| [whats-new](../../docs/dev/whats-new.md) | Writing a what's-new entry: the words, the kinds, numbers for speed and memory |
| [self-development](../../docs/dev/self-development.md) | Faber building Faber from its own project conversation: how to start it and which part does what |
| [tasks/README.md](../../docs/tasks/README.md) | What a session does next, in order, one file per task (`node scripts/tasks.mjs next`) |
| [2026-11-05-lean-faber](../../docs/superpowers/plans/2026-11-05-lean-faber.md) | The lean plan, in progress: what of it landed and what is only proposed |

## Decisions in force

Search [the decisions](../../docs/decisions.md) for the number before you go against one.

- R1: record every decision with its author.
- R72: ask the owner only what truly needs him.
- R119: big chunks, fix defects, don't stop early.
- R146: Faber's missions follow coherence rules and risk review.
- R154: lanes claim files before writing.
- R172: visible changes get a scored visual critique.
- R181: main session never waits on a helper.
- R202: self-development runs through the project conversation.
- R489: process freeze on landing machinery and tasks.
- R556: land straight on dev with ship.mjs.
- R557: weekly what's-new; decision rows only for direction.
- R566: build folder budget is 24 GB.
- R621: releases no longer wait for Mac builds.
- R624: finished work lands without asking the owner.
- R631: land small pieces as soon as proven.
- R633: open found bugs block every release.
- R636: every landing previews itself; stable by owner.
- R639: owner's daily Faber includes unlanded finished work.
- R650: repository holds only Faber, no app copies.
