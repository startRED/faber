# Drawings of a process go step by step

Area: Visual answers
Files: src/drivers/view_guide.md, ui/VisualAnswer.tsx, tests/ui/, docs/design/visual-answers.md
Depends: none
Size: about 100 changed lines

Why: the owner asked on 2026-11-05 for visuals like the ones the best chat apps draw inline. Already built: the drawing
guide the AI reads only when it draws (`src/drivers/view_guide.md`), the theme variables in the frame, and `sendPrompt`,
which puts a drawing's question in the composer on the person's click.

Missing: step-by-step drawings for processes, one panel per step with Next and Back, inside the existing visual frame.

Leave out: new piece kinds, a gallery, anything that keeps a process alive after the drawing closes.

Done: a screen check shows a step drawing moving forward and back; memory measured before, while rendered and after close,
beside the figures in `docs/design/visual-answers.md`. Extends: the product-map row "Visual answers". What's-new entry in
every language.
