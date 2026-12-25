# Testing

How a change to the app is proven (R629). Nothing is compiled: Node 24 runs the TypeScript as it is. The Rust crates kept
as the reference have [their own runner](testing-rust.md).

## The commands

```bash
npm test            # only what changed since origin/dev, uncommitted files included
npm run test:all    # every Node test, every script test, the screen checks
npm run proof       # lint, types, docs, build, native binary, lane claim, unshown texts, then npm test
```

`npm test` (`scripts/test-changed.mjs`) picks the tests that import a changed file, directly or through other files.
`-- --base <ref>` compares with another point and `-- --list` only says what would run. A changed file that tests may read
by path (data beside the code, fixtures) picks every Node test, since no import says who reads it. A change in `ui/` or
`tests/ui/` adds the screen checks. It does not run the screen scenarios or the comparison below.

It runs as many test files at once as the free memory holds and ends naming the five slowest. Unlike `test:node` and CI,
it skips the flush to disk (`scripts/test-no-fsync.mjs`), except in the tests about what survives a cut.

A file at the center of the code picks more than half of the suite. Then the Node tests nearest to the change run first,
for about 50 s, and the run names the files it left out and says `NOT ALL TESTS RAN`, in `npm run proof` and `ship` too.
The hosted suite runs them all; `npm test -- --no-budget` runs them here.

## The four kinds

- **Node tests** (`tests/node/**/*.test.ts`, `node:test`; `npm run test:node`). One file alone is `node --test <file>`.
  They open no process, no real git and no CLI: fakes stand in ([how](../../src/README.md#to-test)). Probes that need a
  real window or git are the `*.proof.mjs` files beside them, run by hand.
- **Script tests** (`scripts/**/*.test.mjs`; `npm run test:scripts`): the release, landing and documentation scripts.
- **Screen checks** (`tests/ui/*.check.ts`; `npm run test:ui`): the screen's own logic, in hidden Electron windows over a
  test build (`dist-test/`). `scripts/ui-suite.mjs` describes its options; `--app src/desktop/main.ts` runs them on the
  real shell in place of the stand-in.
- **Screen scenarios** (`tests/screen/`; `npm run test:screen`): the whole app driven like a person over the DevTools
  port, one at a time, each in a sandbox with its own home, data folder and fake CLIs that replay the recordings in
  `tests/fixtures/`. `tests/screen/scenarios/memory.ts` holds the memory limit (R125).

Every Electron a test opens has `FABER_HIDDEN=1` and its own data folder, so it never takes the person's screen or
touches their data. The test switches are ignored by an installed Faber (`src/desktop/testmode.ts`).

## Against the Rust engine

`scripts/compare/` plays one conversation against both engines and shows each difference
([how](../../tests/compare/README.md)). It needs the Rust reference program.

## In CI

`.github/workflows/ts.yml` runs lint, types, Node tests, docs, the screen build and the screen checks on Windows, on
`check/ts-*` branches and by hand.
