# Build on what the makers maintain

Status: chosen, the owner's (2026-12-03): the rule for tasks 450 to 455. The facts below were gathered that day.

## In the owner's words

"Quero que o Faber tenha features long term que se mantenham funcionando e atualizadas, ou pelo menos fáceis de manter,
utilizando estrutura que as empresas dos próprios modelos, tipo Anthropic, Google e OpenAI, disponibilizam, tipo
'skills' e outras coisas do tipo que já são bem consolidadas deles."

## The rule it gives

Faber does not invent a format when the three makers already maintain one. A feature built on a structure all three
read keeps working when they update, works for all three AIs at once, and still works in the plain tool outside Faber.
Faber's own work is what no maker does: choosing between makers, measuring, and keeping the screen simple.

A structure only one maker has is used through a seam: Faber must be able to do the same job another way for the other two.

## What the three share (2026-12-03)

"Read" means the official page was read for this note; "reported" means a research helper read it and it was not
re-read.

| Structure | Claude Code | Codex | Antigravity (`agy`) | Checked |
| :--- | :--- | :--- | :--- | :--- |
| Skills (`SKILL.md`): name and description always loaded, body on match | `.claude/skills`, plugins | `.agents/skills` | `.agents/skills` | Read (Codex, Antigravity); reported (Claude Code) |
| `AGENTS.md` | Only when no `CLAUDE.md` exists, or by import | Native | Native, with `GEMINI.md` and `.agents/rules` | Read (Claude Code, Antigravity); reported (Codex) |
| Tools over MCP | Yes | Yes | Yes | Reported |
| Hooks at start, before a tool, after a tool, at stop | Yes, 34 events | Yes, 14 events | Yes, 6 events | Read, all three |
| A hook may deny a tool or rewrite its input | Yes | Yes | Yes | Read, all three |
| A hook may replace a tool's output | Yes | Yes | Not on the page | Read |
| A hook may call an MCP tool directly | Yes | Yes | Not checked | Read (two) |
| Helper definitions in a file, each with its model | `.claude/agents` | `.codex/agents` | `.agents/agents` | Reported |
| Driven by another program with streamed JSON | Yes | Yes (app-server, `exec`) | Yes (`-p`, ACP) | Reported; Faber already does |

## What they do not share

- **Tests with and without a plugin.** Claude Code only: `claude plugin eval` repeats each case with no plugin loaded and
  reports both scores and their difference; it spends the plan's usage. Read.
- **Memory.** Three systems: Claude Code's auto memory folder (an index of 200 lines or 25 KB, location settable),
  Codex memories (off by default, reported), Antigravity's `/learn` ("turn hard-won fixes from a session into reusable
  skills and rules"). Read, except Codex.
- **Loading by path.** Claude Code (`.claude/rules` with `paths`) and Antigravity (rules by glob); Codex joins
  `AGENTS.md` files from the repository root down to the working folder only. Read, except Codex.
- **Limits differ.** Codex gives the whole skill list at most 2% of the context; Antigravity allows 24 KB per rules
  file and 20,000 tokens of rules in all; Claude Code cuts each skill's listing at 1,536 characters (reported).
- **Plugin packages and marketplaces.** One layout per maker. An open "Agent Plugins 1.0" covers skills and MCP only
  (reported).
- **Question forms and small screens inside a reply** (MCP elicitation, MCP Apps): some of the three. Reported.
- **Usage export** (OpenTelemetry): Claude Code and Codex; not confirmed for Antigravity. Reported.

Pages read: code.claude.com/docs/en/plugin-evals, /memory and /hooks; learn.chatgpt.com/docs/hooks and /build-skills
(where developers.openai.com/codex now leads); antigravity.google/docs/hooks, /skills and /rules.

## What exists today

Checked on `origin/phase-1-base` at `3226530e2`.

- Faber already starts the tools through their official options: `--plugin-dir`, `--mcp-config`, `--settings`,
  `--append-system-prompt`, `--agents` and streamed JSON in `engine-drivers/src/claude.rs`; Codex's app-server in
  `engine-drivers/src/codex.rs`; ACP for Antigravity.
- Faber's first-party guides are already `SKILL.md` folders, handed over as a session plugin: `engine-projects/src/guide.rs`.
- Faber's own formats, the candidates to move: the lead's appended instructions (11,800-byte budget) and the `.faber/`
  notes, rules and decisions. The keyword matching is gone: the AI picks catalog skills from one index (task 450, R601).
- A project's own `SKILL.md` folders in `.agents/skills/` reach the three tools, each through its maker's way, when
  the person has them in use (task 450, R606): [project skills](../design/project-skills.md),
  `engine-projects/src/project_skills.rs`. No real CLI was run to confirm that Codex and Antigravity skip the rest.
- No hook of Faber's own was found in the engine sources by a search for the event names; they appear only in tests.

## Ideas that follow from it

- [learn-by-itself.md](learn-by-itself.md): what Faber learns is written as skills, so three AIs share one memory.
- [recipes.md](recipes.md): the person saves a finished piece of work as a skill.
- [guides-with-tests.md](guides-with-tests.md): a guide stays only while a with-and-without run shows it helps.
- Built: after a tool updates, Faber says what broke ([tool-updates.md](../design/tool-updates.md)).
- [slim-standing-text.md](slim-standing-text.md): each always-loaded rule becomes a guide, code at the moment, or stays.
- [short-test-output.md](short-test-output.md): after a test run the AI gets the failures, through the after-tool hook.

## What could make it wrong

- **A maker renames or drops a structure.** Hence the update sentinels ([tool-updates.md](../design/tool-updates.md)).
- **The shared part is the smallest part.** Building only on what all three share gives up what one maker does best;
  the seam rule above is the answer, and it costs a second implementation each time.
- **The table goes stale within weeks.** Its date is in the heading; whoever uses it re-reads the pages it cites.
