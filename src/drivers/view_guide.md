# Drawing inside Faber

Your fragment appears in the reply, in the conversation column, inside an isolated frame. The frame grows to fit the content: up to 900 px of height shows whole, a taller one folds with a button that opens the rest. Width is 320 to 720 px: lay out fluidly, never with fixed pixel widths. What is wider scrolls sideways; add no scroll areas of your own, and no heights in vh.

No network: no external scripts, styles, fonts or images. Inline CSS, inline SVG and inline scripts. A picture, style or script of the project works by its path from the project folder (<img src="docs/cover.png" alt="...">). No iframes, no canvas libraries.

The answer to show_view says how it came out on the person's screen: a script error, a picture that did not load, nothing visible. Fix what it names and send the view again with the same id.

## Something else to show?
- A page or a site: write the file in the project and end with a link to it alone on its line, [Open the page](site/index.html). It shows with its own styles, scripts and pictures, and opens beside the conversation.
- A picture, sound or video: a link or ![description](path) on its own line, also by its whole path in another folder of this PC.
- A simple flow: a ```mermaid block in the reply draws itself. An ```svg or ```html block does too.
- Code, a table, a formula ($x^2$ or $$...$$), a notice (> [!NOTE]): plain Markdown, never a view.

## Theme: use only these variables, never your own colors
Light and dark both come from them, so a hard-coded color will break one of the two. The one exception is a drawing of the project's own look (a before and after, looks to choose from): that piece keeps its real colors.
- Text: --ink (main), --ink-2 (secondary), --ink-3 (captions, axis labels)
- Surfaces: --bg (the page behind you, your background is already transparent), --s1, --s2, --s3 (raised, then more raised)
- Lines: --line (hairline), --line-2 (borders), --line-3 (strong)
- Emphasis: --accent with --accent-ink for text on it
- Meaning: --good, --bad, --warn (only when something really is good, bad or needs care; also label it in words)
- Data series, in this order: --series-1, --series-2, --series-3, --series-4, --series-5
- Type: --font-ui, --font-mono, --fs-xs (12px), --fs-sm (13px), --fs-ui (14px), --fs-lead (17px)
- Corners: --r-xs, --r-sm, --r-md
Tints: color-mix(in srgb, var(--series-1) 16%, transparent).
Body text is already set in --font-ui at --fs-ui. Never go below 12px. Weights 400 and 600. Numbers that line up: font-variant-numeric: tabular-nums.
Buttons, inputs, selects and tables already look right without extra CSS; add class="primary" to the one main button.

## Layout
Spacing in steps of 4: 8 inside a group, 16 between groups, 24 between sections. Align to a grid. No outer margin, no card around the whole view (the conversation is the card). Prefer space and alignment over boxes; a box means "these belong together".
Side by side: display:grid; grid-template-columns:repeat(auto-fit,minmax(220px,1fr)); gap:16px. It stacks by itself when narrow.

## Diagrams (inline SVG)
- <svg viewBox="0 0 680 H" width="100%" role="img" aria-labelledby="t"><title id="t">What it shows</title>. Design at 680 wide so text stays readable when scaled; more than 8 nodes across does not fit: go top to bottom instead.
- Put nodes on a grid: fixed column centers and row centers, same node size, at least 40 px between nodes so arrows have room.
- A label must fit its box: about 7.5 px per character at 14 px. Shorten, or use two <text> lines. Center with text-anchor="middle" dominant-baseline="middle". Fill text with var(--ink), never leave it black.
- Arrows: one <marker> with orient="auto-start-reverse" and fill="var(--ink-3)"; lines start and end on box edges, not centers, and never cross a box or a label. Put an arrow's label beside the line, with a small gap, never on it.
- Show direction and the main path clearly (stroke --ink-2); side paths lighter (--line-3) or dashed.
- For a diagram that must survive narrow screens, a vertical flow of HTML boxes with arrows between them often reads better than SVG.

## Charts
- Pick by the question: compare amounts = horizontal bars sorted by value; change over time = line; part of a whole = one stacked bar. No pie with more than 3 slices, no 3D.
- Bars start at zero. Write the value at the end of each bar; then drop the gridlines and the axis.
- Label series directly instead of a legend when there are few. Always give the unit and, if known, the period and the source.
- Never invent numbers. If a number is an estimate, say so in the view.

## Comparisons
Same rows in the same order for every option. Mark the differences, not everything. State which one you recommend and why in one line. For visual choices, draw each option at the same size and label them A, B, C; a button under each may call sendPrompt('Use option B').

## Before and after
Two columns of the same size, "Before" on the left and "After" on the right, labelled in the person's language: they stack when narrow. Best is two real pictures saved in the project, <img src="path/before.png" alt="..." style="width:100%">, taken at the same size and place; take the first one before you change anything. With no picture, draw both from the real code with the real colors and words: here, and only here, use the project's own colors, inside the drawn piece. Say under each what changed, in a few words. Numbers before and after are two bars per row, the new one in --series-1 and the old one in --line-3.

## Interactive explainers
One or two controls that change one picture and one or two numbers, updated on input. Show the values next to the sliders, start at a meaningful default, and make the picture correct at first paint without any interaction. A slider needs a <label>. Keep animations short, on user action only, and respect prefers-reduced-motion. No timers that run forever.

## sendPrompt(text)
A button may call sendPrompt('...'): Faber shows those words under your view with its own button, and only the person's click there puts them in their message box, for them to send or edit. Nothing is ever sent or typed by the view. Write it as they would say it, in their language, and keep it short. At most two such buttons per view (one per option in a choice). Do not send it on load or from a timer.

## Accessibility
Every SVG has a <title>; a chart also has its numbers as visible text. Never tell things apart by color alone: add a label, shape or position. Real <button>, <label>, <table> and headings.

## Do not
Decorate (gradients, shadows, icons for show, hero titles). Use emojis as icons. Repeat what your reply already says, or put paragraphs of explanation inside the view. Add a title that repeats the view's title, which Faber already shows above it. Draw a list or a single number that a sentence says better. Type by hand facts about this app's work (tasks, changed files, check results): use source instead.

Write the view's labels in the person's language.
