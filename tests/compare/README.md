# Cases played on both engines

The same work is given to the Rust engine and to the TypeScript one, and everything a person or an AI could notice is
compared: answers, events, what the AI CLIs were started with and sent, the files left on disk and the git repositories.

```bash
node scripts/compare/run.mjs                          # Rust and TypeScript, every case
node scripts/compare/run.mjs --cases 'turns/*' --all  # some cases, every difference
node scripts/compare/run.mjs --engine golden          # TypeScript against the stored Rust answers, on the PC that recorded them: they hold its language and line ends
node scripts/compare/run.mjs --engine rust            # Rust against itself: what is not steady
node scripts/compare/run.mjs record                   # store the Rust answers in golden/
node scripts/compare/run.mjs coverage                 # commands no case gets a good answer from
node scripts/compare/run.mjs --engine golden --table commands.md  # every command: equal, different and why, not written yet, no case yet
```

The Rust program is `../ts-refbin/reference.exe`, or the path in `FABER_REFERENCE`; it is built from
`channel/examples/reference.rs`. `FABER_TS_HOST` names another `src/host/main.ts`, and `FABER_TS_COMMIT` what the page calls it. Each run has a data folder, a home and a temporary folder of its own.

## A case

`<name>.case.mjs` exports a list of `{ name, clis, seed, steps }`. `clis` are the AIs that exist (`claude`, `codex`,
`gemini`), played by `scripts/compare/fake-cli.mjs` from `tests/fixtures`. `seed` is `{ files, copy, repos }`: files by path
(text, JSON or `{ $base64 }`),
folders copied from the checkout, and folders that become git repositories with one commit. `site(origin)` answers pages by
path, on a loopback address given to both engines as `FABER_SETUP_SOURCE`: every download of theirs has to come from there.

`seed.programs` puts a program of the case's own where an engine only starts a real `.exe`: `{ 'fake/bin/gh.exe': script }` runs
that script with Node, and `fake/bin` comes first on the engines' `PATH`. The scripts are in `programs/`; what they note down goes
outside `fake/`, so it is compared. `env` adds names to the engines' environment.

| Step | What it does |
| --- | --- |
| `{ cmd, args }` | Calls a command; it has to answer. `bad: true`: it has to refuse. `either: true`: only the comparison judges |
| `by: id` | Calls it as the AI of that conversation |
| `save: { name: 'path.in.answer' }` | Keeps a value; `$name` in later steps is that value. A function may pick it |
| `until: (answer) => ...` | Asks again until it holds |
| `skip: 'reason'` | The answer is not compared |
| `{ idle: true }` | No turn at work, no CLI at work, nothing said for a moment |
| `{ titled: id }` | The same, once the conversation has the title its first answer gives it. A title job still starting looks like rest: every case that gets one has this before it reads the conversation |
| `{ wait: { event: {...} } }` | An event with these fields; `fromStart` looks at the whole run |
| `{ asked: id }` | The conversation asks the person; its ids are kept as `$turn` and `$request` |
| `{ use: { claude: 'claude/chat.jsonl' } }` | The recording of the CLI's next process; `{ file, any: true }` answers any words |
| `{ held: true }`, `{ release: true }` | A recording stopped at its `faber_hold`; let it go on |
| `{ kill: 'claude' }` | The CLI dies |
| `{ write }`, `{ append }`, `{ remove }`, `{ gone }`, `{ read }`, `{ git, in }` | Files and git, as the person would |
| `{ restart: true, engine: 'other' }` | Closes the engine and opens the data with the other one |

`$world`, `$data`, `$home`, `$site` and `$missing` (an id nothing has) are always there.

## When it fails

A difference is a defect of the new engine until shown otherwise. What must differ between any two runs is in
`scripts/compare/normal.mjs`, each rule with its reason. A difference that is accepted goes to
`scripts/compare/explained.json` as `{ "case", "where", "reason" }`. Nothing else is let through.

One is accepted everywhere: two numbers equal to 14 digits (`near` in `differ.mjs`). Rust reads a long cost from JSON with
its last digit off, and the new engine keeps the number the CLI wrote.

`commands.json` lists every command the app ships with, and why some are not covered.
