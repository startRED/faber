# A finished reply folds its work into one line, and failures stay open

Area: Work log
Files: ui/Thread.tsx, ui/timeline.ts, ui/worklog.ts, ui/styles.css, ui/locales/, tests/ui/worklog.check.ts, docs/design/work-log.md, docs/product-map.md
Depends: one-header-and-one-footer-per-reply
Size: about 400 changed lines

Why: the owner's ask of 2026-11-28 (more readable than T3 Code and Claude Projects). T3 Code folds a finished turn to
"Worked for 2m 3s" and shows each tool call over a muted result; it was marked "Take" in the 2026-10-29 study (R482)
and never built. Today a finished reply keeps every step group open between its words ("Read 4 files", "Team
finished …", "Changed 1 file · Ran 2 commands"), so a long reply is mostly work rows.

Build:

- Once a reply ends, its step rows and step groups fold into one quiet line at the top of the answer: "Worked 26 min ·
  read 4 files · changed 1 · ran 2 commands · 3 helpers" (each count only when not zero). Opening it shows the work
  exactly as today, in the order it happened between the words; the words themselves never fold.
- Never folded: a failed, refused or stopped step, a question or approval still open, a team member that needs the
  person, and review rounds. These stay where they are and the fold's line names them ("1 failed").
- A reply that is still running keeps today's live rows. The fold happens once, when the reply ends, without motion
  under reduced motion. Its open state is remembered per reply for the session only.
- An opened step shows its command or input on its row and its result below in the muted ink (at most the existing
  four lines), so a reader sees what ran and what came back without opening a second level.

Leave out: changing the engine's records, the team receipt rules, Chat's thinking rows.

Done: screen checks that fail today: a finished reply with read, change, command and helper steps shows one fold line
with the right counts and no step rows until opened; a reply with a failed command keeps that step visible and the
line says "1 failed"; a running reply shows live rows. Keyboard and screen reader reach the fold and its steps. Every
locale by hand. Visual critique before and after (R172). Measure the finished-reply DOM node count before and after
in the commit body (folded rows are not mounted until opened, R125).
