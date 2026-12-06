# Living views

A living view is a small picture of the work that the AI keeps current by name, such as a map of the parts, a before and
after, or the team (engine part: `engine-core/src/views.rs`, R494 derivation, R614). The AI writes and patches a view with
a closed `faber-view <name>` block in a reply or with Faber's `view` tool (stored as `FaberView`, a name no CLI gives its
own tools). A declined or failed call patches nothing. Faber keeps up to eight views per conversation; a new name takes
one only when its patch changed something. Each statement is charged its whole subtree, so a view of views of views
stops at the size limit instead of growing without end.

## Where it shows

Each view is one card under the newest reply, after the request map and the step list. The card always shows the view as
it is now, and a change redraws the same card instead of adding a new one. A reply that changed a view shows one quiet
line where its block stood ("Updated the map view"), never a copy, and only where the engine says that reply's patch
changed the view: a refused or unfinished block shows nothing, and a block inside another fenced block is that block's
text, as the engine reads it. Copy takes the reply's words without its blocks, the step list leaves view calls out, and a
conversation's running line skips fenced blocks.

## The card

A fixed header comes first: the view's name, "Written by the AI", and how long ago it last changed, updated each minute.
The AI cannot style the header. No colour, link or button comes from the AI, and a view has no action control.

- Map: parts grouped by area in the order they were written. Each row shows the part's name and its state in Faber's
  words (the request map's), with any reason or example below. A part the AI calls done that has a check Faber did not
  see pass, or files that changed after it passed, reads "Said it is done · not confirmed" instead. One with no check
  named reads "Said it is done · no check named": done is never drawn as confirmed on the AI's word alone.
- Compare: the title, two dashed picture slots (before, after) and the note.
- Team: one grid, so names, tasks and helpers line up in columns.
- Stack: its children in order.
- The ten pieces: today's drawings from `ui/VisualPiece.tsx`, with their controls turned off and nothing saved.

A known view name reads in the person's language (map, team, compare); any other shows as written. Ages past a day read
in days.

## What Faber saw

A fact the AI points at is resolved by the engine from the stored steps (`views::see`), never from the AI's words, and
drawn with a "Faber saw" mark and an accent edge, apart from the AI's text. No raw id is shown.

- A check (`@check("unit")`, whole words of the check's command, so not `unit_tests`): "Check passed" only when the newest
  finished run of every command it names passed, else "Check failed" or "Check not run yet", with its age and "files
  changed since" when an edit, finished or still running, followed the oldest of those runs.
- Files (`@files("src/login/**")`): how many distinct matching files a step of this conversation changed.
- A helper (`@helper("Ada")`, its member name or call id): its title and whether it is working, finished or stopped.
- A picture (`@picture("latest")` or a capture's id): the capture Faber kept, small, opening like every other picture.

Anything Faber does not hold reads "not found". A file pattern is matched in time proportional to its length times the
path's, however many stars it has.

The facts stay current: the views are sent again after each step that can change one (a check, an edit, Verify, a
helper), when a helper's state moves, and at each turn end. A conversation with no views costs one scan of its stored
text and sends nothing.

While Faber is quiet during a game, only the newest views of each conversation wait.
