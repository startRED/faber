# Faber: guide for agents

Faber is an open-source desktop app (MIT) with a Chat area and a Projects area that run the official AI CLIs
with the user's own subscriptions. [docs/README.md](docs/README.md) lists the living pages: read what your task needs, never
a folder; `docs/history/` and dated specs are never a source. Before changing scope read [docs/product/](docs/product/README.md);
before changing what a person sees, sets or calls follow [docs/product-rules.md](docs/product-rules.md) and search
[docs/product-map.md](docs/product-map.md) and [docs/decisions.md](docs/decisions.md) for its words, never reading them whole.
Chosen next-step ideas and the meta-harness plan live in [docs/ideas/README.md](docs/ideas/README.md).

## Rules

- Code, comments, docs and commit messages in English. Original code only: never copy TL-ADE, TL-Control or TL-Orchestrator.
- Never read, copy, store or forward CLI credentials or session tokens (`~/.claude`, `~/.codex`, Antigravity's sign-in). Users sign
  in through each CLI's own flow, and the CLI binaries run unmodified.
- Never bundle third-party tools, skills, models or MCP servers: the curated catalog downloads them from their source.
- No vendor names (Claude, Anthropic, Codex, OpenAI, ChatGPT, Gemini, Google) in product, feature or package names.
- Child processes never go through a shell (`engine-store/src/cli.rs` resolves npm's real executable); code that builds a shell
  line (`host/src/terminal.rs`) checks every piece first. Unit tests never spawn processes, touch real git or call a real CLI.
- Every text on screen lives in `ui/locales/`, each language written by hand, never machine-translated; English (`en.ts`)
  is the source and a native speaker reviews each new language. The engine returns keys (`error.*`, `reason.*`).
- What's-new entries are written once a week by one session, never per change ([how](docs/dev/whats-new.md), R557). A decision
  row is only for a direction the owner chose or a rule that changes what a person gets; one that goes against a row goes to him.
- Memory is a feature: with no CLI running Faber stays under 500 MB and the end-to-end test fails above 400 MB (R125). Aim
  for the lightest result; a change to processes, long-lived state or how much the screen keeps drawn states its memory and
  processor cost in the commit body; a process or big DOM kept alive needs a reason and a measurement. Telemetry is off by default.
- At most three lanes at once, one per area ([lanes](docs/dev/workflow.md#lanes)); no manager of leads, no conversations
  sending each other work. Only the owner, or the session he names, adds tasks (at most 15); ask him only what is his
  (direction, taste, money) and go on meanwhile.
- A lane takes the biggest coherent slice (one feature or fix with its tests, often 300 to 1,000 lines), ships it, checks it
  in the app built from the base, then takes the next task (`node scripts/tasks.mjs next`). Never wait idle on a helper,
  another session or a run: hand out only pieces your next step does not need and read each result when its notice comes (R181).
- Review by risk: engine state, stored data, permissions, processes and security changes get a fresh session that did not
  write them, from the other vendor when available (else a new read-only session; two for security, R146); the rest ships on proofs.
- Done means a check fails without the change, and the product map and the design page of what changed follow in the same commit.
- Finished work lands without asking (R624): once its proofs pass, and its review when the risk asks for one, ship it to
  `dev` in the same turn and report what landed; never end a turn on "may I publish?". Unproven work is not finished: say what
  is missing and go on. A hold the owner sets stands until he lifts it; money, posts in his name and releases made by hand stay his.
- One commit per coherent change, landed with `node scripts/ship.mjs` (R556): it squashes onto the newest `dev`,
  runs the quick proofs and pushes. CI checks after; `main` moves only to a green commit; a red one is reverted for its
  author to ship again ([landing](docs/dev/landing.md#fast-lane)). Never push to `dev` by hand or force; a red
  base comes first ([red base](docs/dev/workflow.md#red-base)). Green `feat`, `fix` and `perf` commits that touch what ships
  enter the daily preview and weekly stable (R591); `docs`, `test`, `ci`, `refactor` and `chore` do not trigger a release.

Stack (R629): TypeScript on Electron. `src/` is the engine and desktop app, run by Node 24 as it is ([map, rules and how
to add things](src/README.md) come first); `ui/` the screen (SolidJS); `tests/` Node tests, screen checks and scenarios;
`assets/` what app and screen both read. `native/` is the one compiled piece: a prebuilt addon over `winproc/` (process
calls), so nobody else compiles. The Rust crates (`engine*/`, `host/`, `channel/`, `cli/`, `src-tauri/`, `testkit/`,
`builds/`) are the reference of the move: change them only for security or data loss. Windows is the primary platform.
[Memory and processes](docs/product/architecture.md#architecture).

## Proof commands

All exit 0 before shipping; inside Faber use its `verify` tool.

```bash
npm run proof
```

It runs lint, types, docs, the screen build, the check of the committed native binary, the lane claim, the unshown-text
check and the tests of what changed (`npm test`; `npm run test:all` runs them all). `npm run dev` builds the screen and opens the app; `npm run dist` builds
the Windows installer. Screen scenarios and the comparison with the Rust engine are not part of it
([testing](docs/dev/testing.md)). A command over two minutes runs in the background: wait for its notice, never a `sleep`
or `until` loop, never poll CI. Only a change to `native/`, `winproc/` or the Rust crates needs Rust: compile through
`node scripts/cargo.mjs <cargo arguments>`, and on the maintainer's PC, where Rust lives outside the default folders,
export this first:

```bash
export RUSTUP_HOME='E:\Apps\rust\rustup' CARGO_HOME='E:\Apps\rust\cargo' PATH="/e/Apps/zig:/e/Apps/rust/cargo/bin:$PATH"
```
