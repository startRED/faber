# The agent splits big work by size and Faber carries every piece to its end

Area: Agent's plan and closing box, Conversation started by the agent
Files: src/drivers/progress/types.ts, src/engine/plans.ts, src/engine/siblings.ts, src/core/results.ts, ui/Plan.tsx, docs/product-map.md
Depends: none
Size: two tasks of about 300 to 600 changed lines

Why: on 2026-11-01 the rework itself ran this way. One manager split the work into eleven streams, each led by a
conversation that kept its goal in a state file, and cheap Codex workers built every piece while the other vendor
reviewed it. Thirty-six pull requests landed in one night. Almost everything that went wrong was plumbing that Faber should own,
not the AI:

- Workers ended or stopped and nobody knew. They were started where no end reached their lead, so hours went by with
  nothing running.
- A piece stopped halfway with its changes unsaved, or reported "risky, stopping" without editing.
- Two pieces claimed the same files and blocked each other.
- A lead restarted without its goal and no longer knew its main mission.
- The middle layer of eleven Claude leads re-reading 150k-300k tokens on every notice spent the most quota.

The owner decided (R521 of this pull request) that this becomes how the project agent works on big requests, inside
its own conversation (R160, R161), never as a missions screen.

Already built: the size rule and the team guide (`src/drivers/persona.ts`, `src/projects/guide/skills/team-work/`), a
report that reaches the lead by itself when a piece ends or stops (`src/engine/siblings/reports.ts`), proof or an honest
stop and the stronger model after two empty ends (`src/engine/stronger.ts`).

Still to build, each its own change:

1. Goal per piece. Each plan step keeps its piece's goal, what done looks like and what is left, so a conversation
   restarted or compacted reads it back first. This is the state file of that night, kept by the engine, not by the AI.
2. Cost line. The plan shows each piece's cost and the total next to what it delivered, from the results ledger.

Done: tests that fail today: a restarted agent names every piece's goal, and the plan shows each piece's cost and the
total. Memory and processor cost measured. One review by the other vendor per change.
