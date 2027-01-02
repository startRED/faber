# Local models

A model file on the person's PC as one more AI in the list. One engine runs at a time; it starts when a conversation on it sends and lets go of the memory afterwards.

## Code

- `src/engine/local.ts`: the models, the running one and its commands. Its parts are in `src/engine/local/`.
- `src/engine/local/server.ts`, `src/store/local_models.ts`: how `llama-server` is started and with which settings.
- `src/engine/local/fetch.ts`, `ui/LocalDownloads.tsx`: search and download of a model and its program.
- `src/engine/local/saved.ts`: conversations already read, kept so that one that comes back is not read again.
- `src/engine/local/trial.ts`: the test the person runs on a model.
- `ui/LocalModels.tsx`, `ui/LocalUse.tsx`: its page in Settings, and what it uses of the PC now.

## Depends on

- [drivers](drivers.md): it is driven through Claude Code's own program, pointed at this PC.
- [catalog](catalog.md): the model is offered fewer tools, because each one is text it must read.
- auto: work it may hand to another AI follows the same quota.

## Pages

| Page | Read it when |
| :-- | :-- |
| [local-models](../../docs/design/local-models.md) | A model file on the person's PC: what runs, its settings, what it may hand to another AI, its costs and limits |
| [local-speed](../../docs/design/local-speed.md) | What a local model is spared: tools nobody named, a place in line lost, a conversation read twice |

## Checks

`tests/node/engine/local.test.ts`, `tests/node/engine/local_session.test.ts`, `tests/ui/local-models.check.ts`

## Decisions in force

Search [the decisions](../../docs/decisions.md) for the number before you go against one.

- R622: local model leads only when picked by hand.
- R625: Faber downloads models and engine on click.
- R641: .basalt files run in user-installed Basalt.
