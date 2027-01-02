# Engine

The process that does the work. The screen, the command line and an agent send it commands from one table; a module answers each. Read [the engine's guide](../../src/README.md) before the first change here: the map of folders, who owns which state, and how to add things.

## Code

- `src/contract/commands.ts`, `src/contract/ports.ts`, `src/contract/state.ts`: the command table, what modules ask of each other, and who may change what.
- `src/engine/build.ts`: builds each module once. Two modules never import each other.
- `src/host/main.ts`, `src/host/run.ts`, `src/host/dispatch.ts`, `src/host/feed.ts`: the process, one running engine, one command, and what the screen hears.
- `src/engine/faber_tool.ts`, `src/host/agent_commands.ts`: the same table, as an agent reaches it.
- `src/engine/not_ported.ts`: commands that answer for what this version does not do.
- `src/shared/model.ts`, `src/shared/screen.ts`: what is stored and what is sent, with their codecs beside them.
- `src/lib/workers.ts`, `src/worker/jobs.ts`, `src/lib/slow.ts`: heavy reading goes to a thread; a slow step on the loop is noted.
- `src/native/index.ts`, `native/src/`, `winproc/src/`: the one compiled piece, for Windows processes.

## Depends on

- Nothing above it. Every other part stands on this one; [desktop](desktop.md) starts it.

## Careful

- Memory is a feature: state that lives long, a process kept alive or a bigger screen says its cost in the commit.
- Rules in `src/core/` take time and facts as arguments: no disk, no clock, no process.

## Pages

| Page | Read it when |
| :-- | :-- |
| [architecture](../../docs/product/architecture.md) | Processes, memory and CPU budgets, updates, the curated catalog |

## Checks

`npm run typecheck`, `tests/node/host/first_word.test.ts`, `tests/node/engine/slice.test.ts`

## Decisions in force

Search [the decisions](../../docs/decisions.md) for the number before you go against one.

- R116: be as fast and light as possible.
- R125: every change aims lightest, memory limit safety net.
- R629: engine moves to TypeScript on Node.
- R630: memory ceilings rise for Electron.
