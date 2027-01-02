# The engine in TypeScript

The engine and the desktop app. The one native piece is the small addon in `native/`.
Node 24 runs it as it is (types are erased, nothing is compiled), as `node src/host/main.ts` or inside Electron's
utilityProcess. The screen talks to it over a MessagePort with the types of `src/shared`. An older Faber opens the
same data folder, so files keep their exact shape.

## Map

| Folder | Holds | May import |
| :-- | :-- | :-- |
| `shared/` | The types of everything stored or sent, their codecs, `Fail` | nothing else (the screen uses it) |
| `lib/` | Small tools with no knowledge of Faber: files, queues, mutex, clock, text, ids, workers | `shared` |
| `contract/` | Agreements: the command table, events, ports, state, the store's and the drivers' interfaces | `shared`, `lib`, types of `core`, `native` and `drivers/process.ts` |
| `core/` | Pure rules: routing, budget, proof, plans, results. No disk, no process, time passed in | `shared`, `lib`, `contract` types |
| `native/` | The loader and types of the prebuilt addon | nothing |
| `store/` | Files in the data folder, permissions, the usage ledger | `core`, `native` and above |
| `drivers/` | One reader and session per CLI | `core`, `store` and above |
| `projects/` | Git, tools, checks, rewind, project files | `core`, `store` and above |
| `engine/` | One module per file, each a port plus its commands | everything above |
| `host/` | The process: entry, dispatcher, who may ask what, feed to the screen | everything above |
| `channel/`, `cli/` | The command line's way in, the command line | `contract`, `shared`, `lib`, `native` |
| `desktop/` | The Electron main process | those, `core`, `store`, `projects`, `host` |

An import never points down this table. Two modules of `engine/` never import each other: they meet in `contract/ports.ts`.

## How a call travels

The screen, the command line or an agent sends a command. `host/dispatch.ts` finds its row in `contract/commands.ts`, checks
who may send it (`host/reach.ts`), reads the arguments with their codecs and calls the handler of the row's module. The answer
goes back through the row's `result` codec. A handler refuses by throwing `Fail('error.some.key')`; any other error is a crash
and is reported as one.

`engine/build.ts` builds each module once and hands every one the same `Services` (`contract/ports.ts`). While it builds, a
module may keep `services` but use only what stands above the ports there; from `start` on it may call every port.

A tool the agent calls arrives at `turns` as an event; `services.answer` hands it to the module that named it in `calls`, or in
`tools` for a tool with a name of its own, and refuses one nobody answers.

## Who owns which state

There is no object that holds everything and no lock around the engine. JavaScript runs one callback at a time, so a change is
safe until the first `await`; after one, ask again whether what you knew still stands (`turns.stands(turn)`, the session's
`sid`).

- **A conversation's record** belongs to `conversations`. A module changes it with `conversations.edit(id, owner, change)`, and
  the type lets it touch only the fields listed for that owner in `FieldsOf` (`contract/state.ts`). Everybody reads it with
  `get`; nobody keeps the object across an `await`. Only `waitingOn` has two writers: `waits` sets it and `turns` ends it.
- **A message** is changed with `conversations.message` or `conversations.tool`. `turns` writes the reply while it streams;
  `sessions` the session's own marks; `approvals` cards and parked requests; `waits` halts and automatic answers; `checks` the
  checks; `routing` the pace and recovery notes; `memory` the lesson note; `pulls` the followed pull request; `changes` the
  rewind point. Tell the screen with `turns.show`.
- **What a module knows for a while** (timers, open requests, a process) lives in its own `Map` by conversation, dropped on the
  `gone` news. Nothing engine-only is ever saved: a codec writes only the fields it knows.
- **Files** belong to `store/`, one writer for each. Settings, projects and the ledger are read through it, never cached aside.

One conversation's failure stays in it: an error in a handler, a driver or a timer ends that call or that turn only.

## The end of a turn

The order matters, so `turns` calls each step itself; it is never news. Computer use and the background watch end; helpers
settle or stop; open cards go; `checks.holdsEnd` may hold the end until `turns.checked`. Then `waits.read` decides whether the
work goes on; the wait for a command is armed; the reply is saved, shown and titled. A message sent after Stop goes out, or the
queue drains; else `waits.goOn`, `waits.carryOn` or the request for a conclusion. Only then `turnEnded` is said (pictures,
lessons, reports to a parent, the sweep of copies) and `changes.seal` closes the rewind point.

News (`contract/news.ts`) is for what may be heard in any order.

## Rules that keep it light

- Nothing heavy on the main loop: parsing or writing megabytes, hashing files or walking a tree goes to `lib/workers.ts` or in
  slices. Never `readFileSync` in a path a person waits for.
- A child process is started from its real executable with an argument list, through `Launcher`, `Programs` or `Git`. Never a
  shell, never `child_process` in a module.
- Credentials of the CLIs are never read, copied or logged.
- Only erasable TypeScript: no `enum`, `namespace` or parameter properties. Imports end in `.ts`. No `any`: a value from
  outside is `unknown` until a codec or `lib/json.ts` read it.
- An omitted field is an absent property, never `undefined`.

## Numbers in files

`decode` and `encode` give back the bytes the Rust engine wrote. Whole numbers have the range of their Rust type (`u8` to
`i64`) and refuse what does not fit. Free JSON remembers a number JavaScript would write another way (`5.0`, 19 digits), but a
`{ ...copy }` forgets it: change such objects in place. The head of a very big conversation is written with `encodeSorted`.

## To add

- **A command:** a row in `contract/commands.ts`, a handler in the module it names. The compiler shows what is missing.
- **A rule:** a pure function in `core/`, with its test, called by the module that decides.
- **A field that is saved:** the type in `shared/`, the codec beside it (the order of the codec is the order in the file), and
  its owner in `FieldsOf`. An older Faber must still open the file.
- **An event for the screen:** `shared/screen.ts`; send it with `services.tell`.
- **A module:** its port in `contract/ports.ts` (or none, when it only answers commands), a factory in `engine/`, a line in
  `engine/build.ts`.
- **A CLI:** a `Driver` (`contract/driver.ts`): a pure reader from lines to events, and a thin session over a process it is
  given. Prove it with recordings in `tests/fixtures/`.

## To test

`npm run test:node` runs `tests/node/**/*.test.ts`; one file alone is `node --test <file>`. Unit tests open no process, no real
git and no CLI: pass fakes in `Services`, with `buildModules(world, { waits, turns: standIn })` for a module among stand-ins, and the hand-driven
clock of `lib/clock.ts` instead of waiting. A test must fail without the code it proves. `npm run typecheck` covers both the
screen and this folder. `scripts/compare/engine.mjs` starts the whole engine with stand-in CLIs for the tests that need it.
