# Offer a taste line when the person corrects the same thing

Area: Agent's plan and closing box
Files: src/engine/lessons.ts, src/engine/lessons/question.ts, src/store/lessons.ts, ui/Lesson.tsx, ui/locales/, docs/design/lessons.md
Depends: none
Size: about 200 changed lines

Why: slice 3 of `docs/history/superpowers/specs/2026-10-22-own-work-method.md`. Faber proposes a lesson from finished work
and shows a taste one on a card before keeping it (R607, `src/engine/lessons.ts`). It learns nothing from a correction: the
question to the model says to answer none when the person rejected or corrected the work
(`src/engine/lessons/question.ts`).

Build: when the person corrects the same kind of thing a second time, or once with "always" or "never", Faber proposes one
taste line on the existing card, kept only on the person's yes.

Leave out: a new surface, anything kept without a yes.

Done: tests that fail today: a second correction or an "always" shows the card, a first plain correction does not, and
"No thanks" keeps nothing. What's-new entry in every language. One review by the other vendor (R146), plus the coherence
review of a change a person sees.
