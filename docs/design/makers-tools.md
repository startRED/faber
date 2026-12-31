# The makers' own tools

Claude Code and Codex bring tools of their own that a program driving them does not get by default. Faber turns on the
ones a person gains from (R638). Checked on 2026-12-28 with Claude Code 2.1.357 and Codex 0.180.0.

## Private pages (Claude Code's Artifact)

- [Off under `-p`](https://code.claude.com/docs/en/artifacts) unless `CLAUDE_CODE_ARTIFACT=1` is in the environment.
  Faber sets it for the person's own conversations, never for a helper, a reviewer, a local model or Isolated.
- `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` removes the tool, and in a settings file only an empty value lifts it (`0` does
  not). Faber lifts it in `--settings` and turns off telemetry and error reports by name, and the updater when the variable
  was in the environment. `CLAUDE_CODE_DISABLE_ARTIFACT=1` or `"enableArtifact": false` still turns the pages off.
- Full access shows no card. In the modes that ask, the CLI asks before a new page and before it changes one that is shared.
  Faber answers yes by itself only to a new plain page whose files are in the working folder or in the session's own scratch
  folder, held to the rule of a read. An update of a shared page, capabilities, a database, an overwrite,
  Plan and a project that wants a yes before publishing keep the card.
- A page is private until the person shares it on its own page; Faber opens no window and the reply gives the link.

## Pictures

- Codex uses its own image tool. Claude Code gets `make_picture`: a closed Codex question whose only kept result is the
  picture, saved as a new PNG. It never replaces a file, leaves the folder, follows a link out or writes in `.git`. Ask shows
  a card first; Plan and Isolated do not have it. It needs Codex connected with quota left, and says so when it is not.

## Connected apps and Sites (Codex)

- In Full access they are among Codex's deferred tools. Asked cold, Codex says it has none, so the persona tells it to search.
- Guarded Chat and Isolated start Codex without them.

## What was used, and why

The topbar panel ([layout](layout.md)) reads `tools_used`. Each tool the AI itself used, the
last one first, says how often it ran, how many calls failed and why. The reason is what the AI wrote just before the call
(for the first call after those words and the ones started with it) or the words it gave with the call, never a guess:
without either it says the AI did not say why. Six rows show; the rest and older reasons fold. One line names
the makers' own tools that are on. A subagent's calls stay on its own page.

A skill is named however the AI opened it. Claude Code has a tool for it; every other AI reads the skill's file, often several in
one command. `src/shared/skill_use.ts` tells such a reading from writing the file, searching in it or a project's own source, and
says whose the skill is by its folder: the Catalog's, Faber's own, or the person's. The panel, the step's row, the line under an
answer and the skill evaluation all count by it. On 2026-12-31, over six days of real conversations, it named 368 openings where
the `Skill` tool alone shows 53.

Under a finished answer one quiet line names the skills and outside tools it used (web, browser, tool servers, pictures, private
pages): three names, then how many more, then how many of Faber's own skills. It opens to each one with how often and why, and a
Catalog skill opens its page. Reading and changing files and running commands are the work itself, which the steps show; an answer
that used nothing else has no line. It is made once, when the answer ends, with no timer and nothing stored.
