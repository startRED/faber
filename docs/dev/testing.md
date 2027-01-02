# Testing

How a change to the app is proven (R629). Nothing is compiled: Node 24 runs the TypeScript as it is.

## The commands

```bash
npm test            # only what changed since origin/dev, uncommitted files included
npm run test:all    # every Node test, every script test, the screen checks
npm run proof       # lint, types, docs, build, native binary, lane claim, unshown texts, then npm test
```

`npm test` (`scripts/test-changed.mjs`) picks the tests that import a changed file, directly or through other files.
`-- --base <ref>` compares with another point and `-- --list` only says what would run. A changed file that tests may read
by path (data beside the code, fixtures) picks every Node test, since no import says who reads it. A change in `ui/` or
`tests/ui/` adds the screen checks near it. It does not run the screen scenarios or the comparison below.

It answers in about a minute, whatever changed: the screen checks run beside the Node tests, which run as many at once as
the free memory holds, up to half the processors, and it ends naming the five slowest. Unlike `test:node` and CI,
it skips the flush to disk (`scripts/checks/test-no-fsync.mjs`), except in the tests about what survives a cut
(`scripts/checks/durability.mjs`). So do the Node tests of a landing in CI; the nightly run flushes in all of them.

- Node and script tests: the ones that hold the names and quoted words of the changed lines run first, then the nearest to the
  change in imports, the slowest of those first, for about 40 s.
  The durability tests and the tests that read sources by path are never left out.
- Screen checks: the `tests/ui/*.check.ts` files that import or draw what changed, the nearest first, for about 30 s. A
  change of words asks for the checks that name the changed keys and the rules of the languages. A file nothing reaches by
  imports, and a file at the center of the screen, take a sample by distance.

What did not fit is named, and the run says it is partial (`NOT ALL TESTS RAN`), in `npm run proof` and `ship` too. CI
runs everything on every landed commit, so those tests run later, not never. `npm run test:all` runs everything here, and
`npm test -- --no-budget` everything this change asks for.

Where the time agents wait on their own commands goes, by kind, read from the conversations a Faber saved (counts and
times, no words): `node scripts/measure/waits.mjs --since 2026-12-27`. Run it before and after a change meant to make work
faster. Keep the checkout on a disk the antivirus does not hold: the first open of each new file took 4 ms on one disk
and 0.08 ms on another of the same PC, and the same test file 23 to 41 s against 9 to 11 s (2027-01-02).

## The four kinds

- **Node tests** (`tests/node/**/*.test.ts`, `node:test`; `npm run test:node`). One file alone is `node --test <file>`.
  They open no process, no real git and no CLI: fakes stand in ([how](../../src/README.md#to-test)). Probes that need a
  real window or git are the `*.proof.mjs` files beside them; CI's `proofs` job runs them with the screen scenarios.
- **Script tests** (`scripts/**/*.test.mjs`; `npm run test:scripts`): the release, landing and documentation scripts.
- **Screen checks** (`tests/ui/*.check.ts`; `npm run test:ui`): the screen's own logic, in hidden Electron windows over a
  test build (`dist-test/`). `scripts/ui-suite.mjs` describes its options. It builds again only when a file the test screen came
  from changed, and takes one window for a few checks and up to four for all of them, as the free memory allows: some 8 checks
  take 3.5 s instead of 11.5 (2027-01-02). Every build keeps what the Solid compiler made of each file in
  `node_modules/.cache/solid` (`scripts/checks/kept-transform.mjs`): 1.5 s instead of 6.3 when little changed.
- **Screen scenarios** (`tests/screen/`; `npm run test:screen`): the whole app driven like a person over the DevTools
  port, one at a time, each in a sandbox with its own home, data folder and fake CLIs that replay the recordings in
  `tests/fixtures/`. `tests/screen/scenarios/memory.ts` holds the memory limit (R125).

Every Electron a test opens has `FABER_HIDDEN=1` and its own data folder, so it never takes the person's screen or
touches their data. The test switches are ignored by an installed Faber (`src/desktop/testmode.ts`).

For [moving Faber](place.md), `FABER_PLACE_DIR` stands for both of Windows' application folders (`Roaming` and `Local` in it) and
`FABER_PICK_FOLDER` answers the folder picker of a hidden run. `FABER_UI_DISK=<folder on another disk>` makes the `place:` scenario
move between two real disks.

## Second try

A test that measures memory or motion, or that races the machine, sometimes fails on a change that never reaches it: on
2026-12-27 one fix was reverted twice that way. So a failure in CI runs once more, from its start, before it counts:

- a screen scenario alone, a `*.proof.mjs` whole, a Node test with its whole file (`scripts/second-try.mjs`);
- at most two per job: more than that is no chance, and stays red at once;
- with the same limits. One that fails again is red, and one that passes leaves a warning with its name on the run's page.

`npm test`, and with it the local proof and `ship.mjs`, runs up to two failed test files again too, each alone after everything
else ended, and says so: three landings in a row were lost to a timing test on a busy PC (2026-12-27).

The screen checks get no second try: theirs were real faults of the change. Nor does the nightly run, which takes the first
answer and keeps an issue open while something fails, so an unsteady test is still found. A test in
`tests/quarantine.txt` never fails a run but the nightly one; only that one runs a scenario listed there.

## In CI

`.github/workflows/ci.yml` runs lint, types, docs, the build, the script tests, the Node tests, the screen checks and the
screen scenarios on Windows, for what each change touches.
