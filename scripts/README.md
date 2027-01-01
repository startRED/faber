# Scripts

The tools Faber is developed with. Nothing here ships inside the app. Each file says at its top what it does and how to
call it, and its test sits beside it (`name.test.mjs`).

## What you run

| Command | What it does |
| :-- | :-- |
| `npm run proof` | Everything a change must pass before it goes in (`proof.mjs`) |
| `npm test` | The tests of what you changed (`test-changed.mjs`); `npm run test:all` runs every one |
| `npm run test:scripts` | The tests of this folder |
| `npm run docs` | Size, index and links of the documents (`docs.mjs`) |
| `npm run dist` | The Windows installer (`dist.mjs`) |
| `node scripts/native-build.mjs` | Rebuilds the native addon; only a change to its Rust needs it |

For the maintainer: `ship.mjs` lands a change, `bugs.mjs` and `tasks.mjs` keep the found bugs and the task queue,
`numbers.mjs` numbers decisions, `dev-edition.mjs` builds the everyday copy. `app.mjs` opens the app hidden; a copy of
`dev-edition.mjs` outside the repository calls it by this path, so it stays here. `ui-suite.mjs`, `second-try.mjs` and
`shown-texts.mjs` are called by the commands above.

## Folders

| Folder | Holds | Guide |
| :-- | :-- | :-- |
| `checks/` | Checks of the source and of pinned tools, and what the test runs load | [testing](../docs/dev/testing.md) |
| `screens/` | The app opened hidden: mirror, screenshots, crawler, critique, first-user review, product demo | [mirror](../docs/dev/mirror.md), [sentinel](../docs/dev/sentinel.md) |
| `landing/` | How a change reaches `dev`: queue, lanes, red base, what CI runs, cleaning of worktrees | [landing](../docs/dev/landing.md), [workflow](../docs/dev/workflow.md) |
| `release/` | Versions, release notes, packing, and the proofs of the installer | [installer](../docs/dev/windows-installer.md) |
| `compare/` | The whole engine run with stand-in CLIs | [engine](../src/README.md#to-test) |
| `measure/` | Speed and memory | [testing](../docs/dev/testing.md) |
| `evals/` | What the AIs write with Faber's words, on the real CLIs; run by hand | [evals](../docs/dev/evals.md) |
| `bench/` | The benchmarks; their requests and answers live in [`bench/`](../bench) | [benchmark](../docs/dev/benchmark.md) |

A new script goes into the folder of its subject; this level keeps only what is typed or called by name from everywhere.
