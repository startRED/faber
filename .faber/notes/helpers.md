# Helpers and teams

An agent hands work on in two ways: a helper, a short session inside the same reply, or another conversation of the project that works on its own and reports back. Both show as a team.

## Code

- `src/engine/helpers.ts`: a helper from its brief to its report. Its parts are in `src/engine/helpers/`.
- `src/engine/siblings.ts`, `src/engine/siblings/rules.ts`: conversations an agent starts, asks, stops and reads.
- `src/engine/report_hold.ts`, `src/engine/stage.ts`, `src/engine/quiet_child.ts`: when the lead hears of them, and one notice for the person when the job ends.
- `src/engine/stuck_watch.ts`, `src/core/stuck.ts`, `src/engine/stronger.ts`: work that seems stuck, or keeps ending with nothing changed.
- `src/engine/worker_memory.ts`: new work nobody waits for starts only when the PC has memory.
- `src/engine/creative_judges.ts`: two blind comparisons of two texts.
- `src/drivers/helper.ts`, `src/drivers/sibling.ts`: the words of both tools, as the AI reads them.
- `ui/Team.tsx`, `ui/AgentChat.tsx`, `ui/StallNote.tsx`: the team in a reply, the conversation with a helper and the stuck sign.

## Depends on

- [auto](auto.md): picks the AI and model of each piece.
- [drivers](drivers.md): a helper is a session like any other, held to less.
- changes: work that writes at the same time needs its own copy.
- [keep-going](keep-going.md): the lead waits without spending a turn.

## Pages

| Page | Read it when |
| :-- | :-- |
| [orchestration](../../docs/product/orchestration.md) | Delegation, schedules, workflows and usage: design, reach, recovery and implementation order |
| [lead-agent](../../docs/product/lead-agent.md) | The lead agent, universal by design: aiming higher, normal and autonomous modes |
| [helper-team](../../docs/design/helper-team.md) | Helpers asking the lead, teammate notes, limits, saved records and the quiet message lines |
| [subagents](../../docs/design/subagents.md) | A reply's subagent and helper rows, their running-column view, the stuck signs and the pages opened in Faber's browser |
| [team-screen](../../docs/design/team-screen.md) | Helper cards, live states, team wire and the ended fold |

## Checks

`tests/node/engine/helpers.test.ts`, `tests/node/engine/siblings.test.ts`, `tests/node/engine/stuck_watch.test.ts`, `tests/ui/team.check.ts`, `tests/ui/agents.check.ts`

## Decisions in force

Search [the decisions](../../docs/decisions.md) for the number before you go against one.

- R161: agent splits work and calls cross-vendor helper.
- R484: Method 2 runs work as graph waves.
- R521: split big work into conversations, two levels.
- R563: teams use both makers when connected.
- R573: finished children's reports are batched 30 seconds.
- R590: own delegation, schedules, workflows and usage view.
- R619: coordination is on demand with enforced limits.
