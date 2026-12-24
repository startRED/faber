# Project controls

How a person pauses a project and sets its rules. The engine's side is in
[meta-harness.md](meta-harness.md#engine-enforced-limits-durable-pause-and-1-to-1-approvals-r619).

## Pause

A paused project refuses every message, so it says so and resumes where the person notices:

- The sidebar row says "Paused" after the project's name, open or folded, and its menu has Pause project or Resume
  project. Pausing stops what is at work, a reply that waits for the person's answer, a helper or a command included, so
  while the project has any of them the item asks once more before it does.
- A calm line right above the message box, in an open conversation and on the project's home, says that messages are not
  sent until the project is resumed and holds a Resume button (`pausedLine` in `ui/App.tsx`). It leaves in the frame of
  the click and comes back with the reason if the engine refuses. The words typed meanwhile stay in the box.
- Settings > Projects and Git says "Paused" on the project's closed row, and the switch is the first thing inside.

## Settings > Projects and Git

"Your projects" has one line that says what opening a project gives. A closed row shows the folder, "Paused" when it is,
the first check and Open (Close while open). Inside, in this order: the pause, the rules, the project's own model and
access, automatic goal fixing and the checks. Settings search finds the list by "pause", "rules" or "checks" and focuses
the first project's row.

"Fix a broken goal by itself" is off by default; its short line always shows the daily limit and today's spending (US$2 a
day per project), and its "?" says what runs and when. The goals themselves are on the project's page
([projects](projects.md#standing-goals)).

Each rule is a row, never text to type:

- "Ask before the AI starts another conversation" and "Ask before publishing" are switches. The line of the second says
  that turning it on stops the work under way; its "?" holds the rest.
- "Helpers and conversations started by the AI at a time" (up to 16) and "Finished work waiting for you" (up to 20) are
  lists that start at "No limit" and scroll in themselves. The conversations the person opens do not count.

The engine replaces the whole record, so each save sends every rule, built from the answer of the save before it
(`RuleRows` in `ui/ProjectSettings.tsx`). A refused save puts the control back and says why.
Checks: `tests/ui/project-rules.check.ts`, `tests/ui/projects.check.ts` (`projects paused:`, `settings projects:`).
