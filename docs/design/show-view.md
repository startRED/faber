# Views the AI draws (`show_view`)

The AI decides when something is worth seeing, draws it, updates it and takes it away. Faber places no card of its own
under a reply for the plan, the team or the before and after pictures.

## The two tools

- The person's own agent in Chat and Projects holds `show_view` and `view_guide` on all three AIs. Helpers, reviewers,
  quick questions and Faber's own requests do not. Claude Code keeps both loaded (`anthropic/alwaysLoad`).
- `show_view` takes a short `id`, a `title` and exactly one of `html` (an HTML or SVG fragment, at most 64 KiB),
  `source` (`plan`, `team`, `changes`, `checks`, `before_after`) or `remove: true`. The same id updates the view. It
  answers one line, or what to fix: a bad id, nothing or too much to draw, an unknown source or id, a source that does
  not exist here (no plan yet, or a Project fact asked in Chat). An `html` view draws while its call waits, up to 0.7 s to
  start and 4 s to finish, and the answer says how it came out on the person's screen: seen, what went wrong so it is fixed
  at once, or not on screen yet (`view_drawn`, only the screen can say it).
- `view_guide` returns the drawing guide (`src/drivers/view_guide.md`, about 7 KiB): theme variables, width,
  diagrams, charts, comparisons, explainers, accessibility and what not to do. It enters the context only when read.
- The persona adds one sentence on when to draw (`VIEWS`, `src/drivers/persona.ts`) and one on when not: numbers to compare or before and
  after, parts that connect, looks to choose from, a screen restyled; never a quick answer or a small fix. The tool's own
  description carries the five theme colors a plain bar chart needs, so that one needs no guide first. Both name the
  moments because "when seeing beats reading" with "if unsure, write" gave one view in 191 real replies (R643); the cases
  `view-*` of `scripts/evals/persona-eval.mjs` measure it. A restyled page is photographed before the first edit
  (`frontend-craft`, `frontend-proof`), into `.faber/verify/look`, which a view may show.
- A model on this PC has no `show_view`: its words point it to a small table or a ```mermaid block, which draw themselves.

## In the reply

- A view draws where the agent called the tool, with its name above and no card around it. No click is needed. A button
  beside the name (shown on hover or focus) opens the same drawing in the side pane ([visual answers](visual-answers.md)).
- Within one reply a later call with the same id changes it in place. A later reply that draws it again shows it there,
  and the older place becomes one quiet line. `remove: true` leaves one quiet line where it was.
- What shows is folded from the stored calls (`ui/view-places.ts`), so it is the same after reopening. A large fragment
  is kept apart from the reply like any large tool input and read when its view draws (`tool_detail`).
- `source` views read Faber's own records as they stand now: the request map and steps, the latest helper run and the
  conversations started here, the latest changes with Undo, the latest checks, the latest page pictures. The AI types
  none of these. With nothing to show the place says so.

## The frame

- The same isolated page as a visual answer: a single-use address on the visual origin, `sandbox="allow-scripts"`, the
  response and document policies, offline whatever the Web search setting says. It reaches no file, command or network.
- The theme's colors, type, sizes and corners are written into it and sent again when the theme changes. The text face is
  carried as data (Latin only); without it the system's face shows.
- A page opens only once its frame is on the screen with its size (`openFrame`), so a chart that measures itself never starts at zero.
- The frame takes the height its page reports, from 40 px. Up to 900 px it shows whole; a taller one is folded at 640 px with
  a faded edge and a "Show all of it" button that opens the rest in place (up to 6,000 px), and "Show less" folds it again.
- A view wider than the reply scrolls sideways inside its own frame: nothing is cut off without a sign.
- A page says what went wrong in it (`faber-view-trouble`: a script error, a picture that did not load, nothing visible
  drawn; at most five). One quiet line under the view says so, with a button that puts a request to fix it in the message box.
- What a script adds later works as what was there from the start: shapes written with `innerHTML` into an SVG are read as
  SVG, never as HTML (which put each one inside the last and showed an empty chart), and `onclick` written that way runs.
- A page may post two things: its height, and words it offers for the message box (`sendPrompt`). Faber shows offered
  words under the view as its own "Use this" button; only the person's click there adds them to what is typed, and
  nothing is sent. A frame cannot fill, focus or send anything by itself.
- The keyboard stays the person's (`ui/frame-focus.ts`, every drawn page): a frame keeps the focus only after their press
  on it or their Tab into it (not a Tab the screen used itself, nor a chord), else it goes back at once,
  and a page that keeps taking it is shut out until it is drawn again. Inside the frame `focus()` works only while they act on it.
- Height changes apply once per screen frame, and not at all while that reply waits for a permission or an answer, so
  the Allow and Deny buttons stay where they are. A frame that posts more than 60 messages in a second is let go: its
  place says the view failed, with a Draw button.
- While it loads, its place keeps the last known height. A page that fails twice shows one line with the view's name.
- A page keeps no `meta http-equiv` but the content type and no link but a live stylesheet, and every response turns DNS
  prefetch off: a looked-up name would carry words out past the content policy.
- The side pane follows the view's latest call, keeps its page while the conversation moves on, offers words the same way
  and closes when the view is removed.

## Cost

- At most six frames are alive (about 10 MB each, no process of their own): the visible ones, and the ones near the viewport while there are fewer than three; the others keep their
  height, show a Draw button that gives that one a frame, and draw again when scrolled near, which resets what was
  adjusted in them. A view's input is read only when it gets a frame. Every frame holds one page lease in
  the shell (at most eight). No process, timer or polling is added beyond the webview's own frame process.
