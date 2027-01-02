# Faber: guide for agents

Faber is an open-source desktop app (MIT) with a Chat area and a Projects area that run the official AI CLIs
with the user's own subscriptions. Start at [the map](.faber/notes/index.md): one note for each part, with its files, pages,
checks and decisions and the parts it depends on. Read the note of your task and what it names, never a folder; `docs/history/` and dated specs are never a source. Before changing scope read [docs/product/](docs/product/README.md);
before changing what a person sees, sets or calls follow [docs/product-rules.md](docs/product-rules.md) and search
[docs/product-map.md](docs/product-map.md) and [docs/decisions.md](docs/decisions.md) for its words, never reading them whole.
Chosen next-step ideas and the meta-harness plan live in [docs/ideas/README.md](docs/ideas/README.md).

## Rules

- Code, comments, docs and commit messages in English. Original code only: never copy TL-ADE, TL-Control or TL-Orchestrator.
- This repository holds only Faber (R650): a copy, mirror or decompiled build of another app never enters it, not even for study.
- Never read, copy, store or forward CLI credentials or session tokens (`~/.claude`, `~/.codex`, Antigravity's sign-in). Users sign
  in through each CLI's own flow, and the CLI binaries run unmodified.
- Never bundle third-party tools, skills, models or MCP servers: the curated catalog downloads them from their source.
- No vendor names (Claude, Anthropic, Codex, OpenAI, ChatGPT, Gemini, Google) in product, feature or package names.
- Child processes never go through a shell (`src/store/cli.ts` resolves npm's real executable); code that builds a shell
  line (`src/host/terminal.ts`) checks every piece first. Unit tests never spawn processes, touch real git or call a real CLI.
- Every text on screen lives in `ui/locales/`, each language written by hand, never machine-translated; English (`en.ts`)
  is the source and a native speaker reviews each new language. The engine returns keys (`error.*`, `reason.*`).
- What's-new entries are written once a week by one session, never per change ([how](docs/dev/whats-new.md), R557). A decision
  row is only for a direction the owner chose or a rule that changes what a person gets; one that goes against a row goes to him.
- Memory is a feature: with no CLI running Faber stays under 625 MB and the end-to-end test fails above 500 MB (R630). Aim
  for the lightest result; a change to processes, long-lived state or how much the screen keeps drawn states its memory and
  processor cost in the commit body; a process or big DOM kept alive needs a reason and a measurement. Telemetry is off by default.
- At most three lanes at once, one per area ([lanes](docs/dev/workflow.md#lanes)); no manager of leads, no conversations
  sending each other work. Only the owner, or the session he names, adds tasks (at most 15); ask him only what is his
  (direction, taste, money) and go on meanwhile.
- Land early (R631): the smallest piece that works on its own, with its tests, ships the moment its proofs pass, several times a
  day; a big change lands as a row of such pieces. Work that is ready never waits for a slow hosted proof or for the pieces after
  it ([how](docs/dev/workflow.md#land-early)). Then check it in the app built from the base and go on. Never wait idle on a helper,
  another session or a run: hand out only pieces your next step does not need and read each result when its notice comes (R181).
- On the owner's PC (`F:\Apps\FaberDev` is there) each finished piece goes into his everyday Faber before the long proofs: commit, run
  `node scripts/dev-edition.mjs merge`, tell him what to look at, then prove and ship as always (R639, [how](docs/dev/dev-edition.md#live-on-the-real-data)).
- Review by risk: engine state, stored data, permissions, processes and security changes get a fresh session that did not
  write them, from the other vendor when available (else a new read-only session; two for security, R146); the rest ships on proofs.
- Done means a check fails without the change, and the product map, the design page and the [note](.faber/notes/index.md) of what
  changed follow in the same commit ([where a fact lives](docs/README.md#where-a-fact-lives)).
- Finished work lands without asking (R624): once its proofs pass, and its review when the risk asks for one, ship it to
  `dev` in the same turn and report what landed; never end a turn on "may I publish?". Unproven work is not finished: say what
  is missing and go on. A hold the owner sets stands until he lifts it; money, posts in his name and releases made by hand stay his.
- A bug you find and do not fix in the same turn is saved at once with `node scripts/bugs.mjs add` (R633): every preview and
  stable waits until it is fixed. Never leave one only in your answer, a memory or a code comment ([how](docs/dev/found-bugs.md)).
- One commit per coherent change, landed with `node scripts/ship.mjs` (R556): it squashes onto the newest `dev`,
  runs the quick proofs and pushes. CI checks after; `main` moves only to a green commit; a red one is reverted for its
  author to ship again ([landing](docs/dev/landing.md#fast-lane)). Never push to `dev` by hand or force; a red
  base comes first ([red base](docs/dev/workflow.md#red-base)). Green `feat`, `fix` and `perf` commits that touch what ships
  are each a preview minutes later; a stable goes out only when the owner says (R636); `docs`, `test`, `ci`, `refactor` and `chore` do not trigger a release.

Stack (R629): TypeScript on Electron. `src/` is the engine and desktop app, run by Node 24 as it is ([map, rules and how
to add things](src/README.md) come first); `ui/` the screen (SolidJS); `tests/` Node tests, screen checks and scenarios;
`assets/` what app and screen both read; `scripts/` the development tools, one folder per subject
([map](scripts/README.md)). `native/` is the one compiled piece: a prebuilt addon over `winproc/` (process calls), so
nobody else compiles. Windows is the primary platform.
[Memory and processes](docs/product/architecture.md#architecture).

## Proof commands

All exit 0 before shipping; inside Faber use its `verify` tool.

```bash
npm run proof
```

It runs lint, types, docs, the screen build, the check of the committed native binary, the lane claim, the unshown-text
check and the tests of what changed (`npm test`; `npm run test:all` runs them all). `npm run dev` builds the screen and
opens the app; `npm run dist` builds the Windows installer ([testing](docs/dev/testing.md)). A command over two minutes
runs in the background: wait for its notice, never a `sleep` or `until` loop, never poll CI. Only a change to `native/`
or `winproc/` needs Rust (`node scripts/native-build.mjs`); on the maintainer's PC, where Rust lives outside the default
folders, export this first:

```bash
export RUSTUP_HOME='E:\Apps\rust\rustup' CARGO_HOME='E:\Apps\rust\cargo' PATH="/e/Apps/zig:/e/Apps/rust/cargo/bin:$PATH"
```
