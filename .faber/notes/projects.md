# Projects

A project is a folder of the person's with limits of its own: what it allows, how many conversations work in it, its checks, its terminal and its running app.

## Code

- `src/engine/projects.ts`: the list, what each allows and what a session in one starts with. Its parts are in `src/engine/projects/`.
- `src/engine/projects/card.ts`, `src/store/project_rules.ts`: the card a new conversation reads first.
- `src/engine/project_guard.ts`, `src/core/project_guard.ts`: the pause, the limit of conversations at once and proposals first.
- `src/engine/project_summary.ts`: going on in another project with only the summary the person approved.
- `src/engine/run_app.ts`, `src/engine/apps.ts`, `ui/Run.tsx`: the project's own app, started by the person.
- `src/engine/terminals.ts`, `ui/Terminal.tsx`, `ui/TerminalScreen.tsx`: one terminal for each conversation.
- `src/engine/schedules.ts`: work that starts on the clock.
- `src/engine/goals.ts`: standing goals with a script that says whether they hold.
- `src/projects/project.ts`, `src/projects/project/checks.ts`: the folder as it is now, and the checks it declares.
- `ui/Projects.tsx`, `ui/ProjectSettings.tsx`, `ui/ProjectRulesCard.tsx`, `ui/Recents.tsx`: the project's page and its settings.

## Depends on

- [memory](memory.md): what the card says of notes, decisions and earlier conversations.
- [changes](changes.md): Git, separate copies and pull requests.
- [checks](checks.md): runs what the project declares.
- permissions: a project's own settings load only once the person trusts them.

## Pages

| Page | Read it when |
| :-- | :-- |
| [areas](../../docs/product/areas.md) | Chat and Projects, the toolbox, guardrails |
| [building](../../docs/product/building.md) | How Projects builds software: team, workers, self-development, coherence |
| [roblox](../../docs/product/roblox.md) | Roblox concept, playable slices, Studio and Rojo, Blender and Figma, playtests and launch |
| [projects](../../docs/design/projects.md) | The Projects screens, what a project stores, and how its checks run |
| [homes](../../docs/design/homes.md) | Chat and project homes, including recent conversations |
| [project-controls](../../docs/design/project-controls.md) | Pausing and resuming a project, and its rules in Settings |
| [terminal](../../docs/design/terminal.md) | The Terminal tab: the project's runs (server, checks, the AI's commands) read-only, then the person's own interactive shell and its command contract |

## Checks

`tests/node/engine/projects.test.ts`, `tests/node/engine/project_guard.test.ts`, `tests/ui/projects.check.ts`, `tests/ui/terminal.check.ts`

## Decisions in force

Search [the decisions](../../docs/decisions.md) for the number before you go against one.

- R160: work a project by talking to an agent.
- R422: standing goals start a fix when checks break.
