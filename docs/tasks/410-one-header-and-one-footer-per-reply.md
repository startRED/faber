# A finished reply reads as one header line, the answer, and one footer line

Area: Conversation, the line under an answer
Files: ui/Thread.tsx, ui/FaberAct.tsx, ui/Results.tsx, ui/results.ts, ui/Plan.tsx, ui/Details.tsx, ui/foot.ts, ui/styles.css, ui/locales/, tests/ui/, docs/design/conversation.md, docs/design/answer-line.md, docs/product-map.md
Depends: none
Size: about 400 changed lines

Why: the owner asked (2026-11-28) for replies that are easier to read than T3 Code and Claude Projects, and earlier
(2026-11-14) for "mais clean pro usuário não ficar confuso com muita informação". Today a finished project reply
(`docs/media/hero.png`) carries three quiet lines before the words (the model and effort, "Faber · chose Sonnet 5.5,
high effort · because Auto: code, hard", "Faber gave 3 jobs to helpers") and four after them ("Delivered: … · Cost: …",
"Faber confirmed 3 of 3 things asked.", "Done · 26 min of work · updated 8 min ago", "The work so far · details").
Each is right on its own; together they bury the answer between seven grey lines.

Build:

- One header line: the vendor mark, the model, its effort, then Auto's reason and the helper count as quiet parts of
  the same line ("Sonnet 5.5 · high effort · Auto: code, hard · 3 helpers"). Each part keeps its current action: the
  reason still opens its change action, the helper part still opens the helpers it summarises. A part with nothing to
  say is left out. While streaming the line keeps its place; nothing above the words moves when a part arrives.
- One footer line under the newest finished reply: state, time of work, what was delivered, the proof count and the
  cost ("Done · 26 min · 5 files · 4 checks passed · 3 of 3 confirmed · about US$2.37"), then "details". A failed check,
  an unconfirmed item or "needs you" leads the line in its existing ink and is never shortened away. The full
  sentences stay available as the parts' tooltips and accessible names.
- The line under each answer (buttons, time, cost) keeps its rules from `answer-line.md`; the footer replaces the
  separate results, proof and foot lines, not the button row.
- Older replies, Chat replies and replies with no plan, results or helpers show only the parts they have.

Leave out: changing what the engine records, the closing box's content, the request map, Keep going's run header.

Done: a screen check that fails today: a finished project reply with Auto, helpers, results and a proof shows exactly
one header line and one footer line, each part reachable by keyboard with its old action; a failed check leads the
footer. 720 px window and the longest language fit on one line or wrap at a part boundary. Every locale written by
hand. Visual critique before and after on the hero and team scenes (R172). The DOM of a finished reply shrinks:
state the node count before and after in the commit body.

State (2026-12-09): the footer part is built. A finished project reply's foot line says its state, its work time, what it
delivered (files, checks, commits) and its API-price cost, a failed check first, and the separate results line under it is
gone; only the dry-run warning stays there. Open: the header line does not yet name the helper count; the screen check
that fails today, the visual critique before and after, and the DOM node count are not measured yet (they need the app).
