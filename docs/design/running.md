# The running column

Available views share a tab row. Arrow keys move focus and Enter or Space opens a view.
A file or other view opened from a reply has a tab while active. Only one view is mounted.
See the [product map](../product-map.md) and [layout](layout.md) for data and widths.

- "Nothing running" shows once, no footer. Activity and its tab word what waits.
- Visual answers use this same resizable pane, version arrows and one isolated frame. Reply pages, saved file pages
  and Mermaid share its dismissal, focus, 720 px and reduced-motion rules ([visual-answers.md](visual-answers.md)).
- "Commands" in the list's head replaces the list with the agent's commands, like an opened helper, with the same back
  arrow, title, close button, modal focus rules and Curioso empty state. Its count appears only while commands run.
  The other side views, the topbar's included, close when it opens. Each row uses the running list's head and quiet conversation name, the
  literal command in the data face, its state in words and a quiet Stop where the AI supports stopping it. The last
  20 output lines (at most 8 KiB) are plain wrapped text, never HTML; at most 32 rows per conversation stay in memory.
  A stop failure says so on its row and leaves retry available; an acknowledgement waits for the AI's end event.
  Finished rows leave when the conversation's turn ends, or immediately when they finish after it. The list updates
  by events, with no polling, new motion, console or terminal; closing the view releases its output elements.
- The Terminal tab sits between Changes and Activity ([terminal](terminal.md)).
- The Changes tab and stage button appear when a project has changes. The pane is a split view: the changed files
  on the left under a filter box (name, known counts, "new" on added files), those the next commit takes first
  and those already saved in a commit under their own words; the selected file's line-numbered patch on the right. The first file is selected when the pane opens; a click or
  Up, Down, Home and End select (the selected row is pressed at once), and only the selected file's patch is in the
  DOM, so choosing another releases the last. A patch over 400 lines keeps only the lines in or near the view mounted between
  two spacer paddings. When the pane is narrower than 560 px the list sits above the patch.
  Loading, empty, binary and oversized files have distinct messages. Failed reads offer retry. Incomplete results
  offer more files. Changes opened over the stage is modal and traps focus. Ending a turn refreshes the list.
  Technical details keeps its own accordion of the same files.
- Local commit, the two comparisons, block comments: [commit](commit.md).
- With changed files, the Changes head offers "Review" as its main action and a quieter "Review with security" beside it
  (R279). The actions wrap in a narrow column; they use the existing button states and reduced-motion rules. Each sends
  its localized request to the conversation's own agent through the message box's send path, so it queues while busy and
  appears as the person's message. It asks for a read-only review against the copy base (or HEAD), through Faber's helper
  with the other connected AI, or a fresh subagent of its own otherwise (R146, R161). The security action asks for bugs and
  security issues; findings come back in the conversation, worst first in a short list, or a clear no-findings answer.
  Sending closes the column the person opened, so the findings stream in the conversation (a column that shows by itself goes back to its running list). No review controls appear with no changed
  files or in Chat; there is no new setting, screen, timer or stored state.
- A file a reply names (a code span such as `src/app.ts:42`, or a file link) is drawn as a link and opens in place of
  the list with the same head: its name as the title, its path and "Line 42" in quiet text, "Show", the lines in the
  data font, each number in a muted gutter that copying skips. The named line (or range) has the accent's
  soft background, the only mark, and is scrolled to the middle without motion. Refused,
  missing, empty, binary and too-large files have plain words, and a failed read offers "Try again".
  [Documents differ](reading.md#files-as-documents).
- A run that ended while nobody looked keeps a calm card in its block (R242): no fill, a thin line around it, a check
  and "done" (amber when it needs the person), the time it worked and its last line. A click opens it, its × clears it;
  nothing else moves. The sidebar row shows a 6 px accent dot until the conversation is seen.
- A project done card also offers ready follow-ups saved as individual task files: at most five titles, each with
  "Do this next" and a quiet "Dismiss", then a count of the rest. A dependency still present as a task file holds its
  offer back. Opening the conversation clears its dot but keeps ready offers available. Sending hides the offer and
  sends its title and absolute task-file path to the existing conversation; its file stays until the closing box says
  done. Dismiss removes the unchanged file; the card's × dismisses its ready offers together. Failed actions keep the
  offer and show a calm retryable line. Adopted task folders remain read-only and receive no new offers.
- One block per project, plus one "Chat" block. Each row shows the vendor's shape (a neutral dot while Auto is still
  choosing the model), the conversation title, the state in words ("Working", "Needs you" or "Choosing the model") and
  the time since the turn started.
- Every conversation that "Needs you" counts has a card here, and the count opens on the first question. One whose reply
  ended on a question keeps its card, with no ×, seen or on screen, until it is answered. One whose project left Faber
  does not count.
- An agent asking to retry an action counts too, and a notice here opens the newest such conversation, which shows a held-back style card with one safe group description and Allow once or Not now. Errors can be retried.
- An item that needs the user shows the permission card, and the user can answer in place with Allow, Always or Deny.
  A question the agent asks (`AskUserQuestion`) shows instead as a question card, in the thread and in the column alike.
  A row amber only because a helper seems stuck has no card to answer: it shows "A helper seems stuck", one line on
  where to look and act, and "Open conversation". The stuck line of the helper itself, in the thread and in its view, adds
  that it is still working and that the person can tell the agent to try another way or press Stop.
  The same card handles turning an installed catalog tool on or off: its title names that explicit action, and its separate Always choice applies only to catalog switches in this conversation. Its own paragraph says the change reaches new conversations; a running conversation keeps its existing tools. Consent buttons wrap their full labels within a 360 px column. Removal uses the same card with its own Always choice, tells the person Undo stays in Catalog until restart, and keeps current conversation tools.
  When the agent asks to install a tool from the catalog, the permission card is Faber’s own: a title ("Install <name> into Faber?"), the tool’s one-line purpose and one line with its kind, version, source repository and licence, always above the buttons (a tool server, or a plugin that brings one, adds a second calm line that it runs code on this PC), then "Allow once", "Always allow installs in this conversation" and Deny. Every word is the screen’s (the Catalog’s names and purposes); the agent writes none of them. It has the permission card’s look and motion, nothing new.
  Several questions are steps: a strip of their header words (a number, a tick once answered), one question open at a
  time in the same cell, so the card keeps one height; the others wait beside it and glide in from the side. Each answer
  is a tile (a number badge that fills amber when chosen, or a tick for several answers, title, muted description of at most two lines, a small
  "Recommended" badge), two columns when the card is 640 px wide or more and one below; the chosen tile gets the amber
  ring. A preview the agent drew sits beside the tiles (below in a narrow card) in a quiet monospace box that fades when
  the tile in focus changes. A lone single-choice question with no drawing is answered by the click itself (a quiet hint says so and Send is left out until another answer is being written); the title is ink, amber stays on the card edge and icon. Another answer is one quiet button that opens its field. The footer holds "n of m answered",
  Skip and Send answers (amber, enabled once every question has an answer; the card of the offer of a bigger version opens with its first tile, the request as asked, already chosen, so it is enabled at once). Once answered the card, in the thread and in the column alike, folds away over the
  exit time while the thread closes up under it. Opacity reverses from its current value if answered during arrival; no entrance animation masks the exit, and the layout fold keeps the full exit time. Tiles and steps change colour over the fast time and the mark scales in
  from half size; under reduced motion everything is instant and the state is still carried by the filled mark, the ring
  and the tick.
- Plan approval uses the same card in the thread and column: "Ready to run this plan?", the composer's native permission
  picker labelled "Run in" (its four modes except Plan), one amber "Approve and run" and a quiet "Keep planning". One short
  line says the choice sets the permission mode for all conversations. The plan appears once: in the reply, or as sanitized
  Markdown in the card when the tool input alone carried it. The thread announces politely and focuses its main action only
  when no editable field has focus; the column never takes focus or repeats the announcement.
  Its default never loosens the mode before Plan, including the first conversation: the saved prior choice, the session's
  current mode for agent-entered Plan, or Ask for unknown history. That saved choice is consumed once and cleared by later picks.
  A later permission pick invalidates approval of an older card, even after a restart or a change back. The card explains
  the refusal, disables approval and leaves Keep planning available.
  Approval removes the card, ends planning as Done with its cost, saves the one shared Settings mode and queues a normal work
  turn for both CLIs. The approved work goes ahead of waiting messages, which follow it. Its visible line is Faber's own "Faber started the approved plan", in the person's language. Stop cancels
  that queued turn, or stops it normally once running. Older queued messages then wait for Send now, even when the late
  planning result arrives; list and done-card updates cannot clear Stop. A new message, Send now or Approve and run chosen during that
  closing interval starts once it ends, through normal Send now; untouched messages remain queued. A new actual turn clears Stop.
  The running count and Stop stay available while planning closes;
  a Stop before Codex supplies its thread or turn id still cancels the opening work, as for any message. Keep planning keeps the mode and releases the queue;
  Claude's card stays retryable until its denial is delivered. Approval's settings event uses the same filled defaults and
  shell adjustments as ordinary Settings responses. A Codex project approved into Full access keeps its checks, map and
  browser on the same thread; their definitions persist across modes, but calls in other modes return a plain refusal.
  New messages remove
  older Codex cards. No automatic answer approves a plan. The controls disable while submitting; a failed Settings save shows
  the reason on the ended reply and starts no work. It shares the card's tokens, wraps at 720 px and adds no motion or idle process.
- Clicking a row opens that conversation, setting the area, the project and the conversation together.
- The column is closed when the window opens. It opens by itself once for each question it has not yet shown, 1.5 s
  after the last keystroke in any text field, including questions already waiting at launch. A real held pointer also
  postpones automatic opening: release, cancellation or window blur starts that same quiet period, so a permission
  button cannot move between pressing and releasing it. Returning with no button held recovers a release outside the
  window. Pointer movement alone does not postpone it, and the run button and shortcut still open it immediately.
  When there is no room to dock (including 720 px), the automatically opened list uses a full-width strip below the page
  and composer, capped at 30% of the work area's height and 220 px, with its own scrolling. It leaves the page's width,
  focus and controls available and hides the horizontal resize grip. A manually opened view still uses the modal column;
  docked and full-stage views keep their layouts (`tests/ui/changes.check.ts`).
  If the user closes it
  while questions are waiting, those questions never reopen it. The sidebar's tray stays amber.
- Waits wrap in the sidebar, column, thread and child rows. Missing, overdue or blocked waits are amber.
  Blockers replace child counts. Account and quota blockers open accounts. Delivery opens accounts or the draft.
  Stop and archive stay calm. No spinner.
- Items are grouped by project. Projects that have something needing the user come first, and inside a project the
  amber item comes first. The order is stable, so rows do not jump.
- A reply whose agent has finished, with only the CLI's turn still closing, is not a row: it is done for the person. Keep going,
  explicitly requested checks, a compaction and approved work waiting to advance keep the row. Messages held after a failed or stopped
  turn, or unable to start, do not count as working and keep Send now available. The topbar's count follows the column.
- With no items it shows an empty state with Curioso.
- "Quick question" (R250), the first topbar pane button, and Ctrl+; open the quick
  question in place of the list, titled, with close; `/btw` in the conversation's box does too, at any width (over the
  stage under about 1,030 px). Without Claude or Codex, or in an Antigravity or local-model conversation, a line says why
  instead of suggestions and box; `/btw` words stay there, Ask off. It
  reads as a chat (R430): each question on the right in the thread's own bubble (`.you`, smaller type, no lift), each answer on the left
  as thread markdown under the model's mark (`.model .vm`), and a quiet "Send to the agent"
  with an arrow under a finished one; while it runs, "Looking…". The composer is pinned under the thread in the main
  composer's look (the card surface, `--lift-shadow`, the accent line on focus) at the column's width: one box that grows
  with its text, "Ask about this conversation" then "Follow up", Enter asks, Shift+Enter breaks the line, Esc stops; its bar
  holds the model chip (`.chip.choose`, the conversation's own AI, only with more than one model) and the accent Ask, which
  becomes the quiet Stop while an answer runs. An empty side chat sits low, near its box: one line on
  what it is for and three chips that ask at once (Recap, "What is left to do?", "Explain the last step"), disabled while
  another side question runs. The thread stays with the conversation (its newest 50 turns, across closing and restart);
  Clear, a quiet text button in the head beside close, empties it. The newest turn stays in view while it streams unless
  the person scrolled up. It is offered in any open conversation, working or idle (R267); before the first answer the panel
  says to ask then and has no box. Recap asks in the person's language for a few short lines on what was requested,
  decided and done, and what remains open. Faber's `/recap` next to `/btw` in the composer's list opens this same panel
  and asks without inserting anything; sending `/recap` alone does the same (R266). The recap is an ordinary read-only side
  question with the same model and quota rules; the conversation and its session stay untouched (R265). Nothing in it moves but the list's own entrance (`animateList`).

## Known limits

Visual answers in Off/Cached block external scripts; Live allows public HTTPS scripts. Eval and event attributes
generated later by scripts stay blocked; generated controls use `addEventListener`. A fixed visual loader authorized
by its own response-header hash runs the initial page's scripts and converted event
listeners. Non-script resource load/error handlers capture on Document (element load does not reach Window), while page
lifecycle handlers stay on Window. They capture before the parser can finish resources, and deliver
them after preceding classic scripts have supplied their functions, preserving target and currentTarget;
other converted listeners install before the first authored script. A malformed resource handler cannot abort
unrelated page startup. External classic and module load/error callbacks
attach to the executed script before loading starts,
with that script as their `this`. Authored `crossorigin` is preserved: ordinary classics work without CORS headers,
explicit CORS remains enforced, and modules still require CORS. Integrity hashes and safe authored script metadata
(including id and data attributes) survive replacement before fetching starts; nonces and internal markers do not.
Resource completion order still belongs to the browser: event timestamps describe creation, not capture. An image may finish after a later script, but captured events
are delivered as soon as their preceding classic definitions exist. No host nonce enters the page. The loader waits for the browser's own page load (inline modules
do not emit script load events), then delivers one bubbling `DOMContentLoaded` followed by one window `load`,
so their own startup handlers initialize normally.
Native document accessors keep named forms from replacing the serialized root; authored markup cannot replace the
native response-header policy. Static and dynamic connection-hint links, speculation rules and nested browsing contexts
are removed or made inert before connection; stylesheet-only links remain usable. Noscript is dropped, including
templates, so enabling scripting cannot expose a different second parse. Every template loses shadowrootmode and the
legacy shadowroot attribute recursively, keeping declarative open and closed trees from hiding parser-created realms.
A document-start native observer also removes
parser-created nested contexts, watches each discovered open root and roots returned by the locked attachShadow
(including closed ones), drains pending records and disconnects at DOMContentLoaded; it does no idle work.
Parser-created closed roots cannot be inspected by a Document observer; native document denial, response CSP and
the all-frame startup guard remain independent of the cleaner's first parse. The native guard disables WebRTC peer and data-channel globals (including webkit aliases) in every web mode,
WebSocket, WebSocketStream and WebTransport, with non-configurable globals and prototype constructors,
and child navigation stays within single-use visual URLs or about:blank. The opaque frame can send only validated Escape and
context-menu dismissal messages; their origin, exact shape and currently mounted source frame must match.
Sandbox HTML insertion omits custom sanitizers and declarative shadow-root options; `execCommand('insertHTML')` does
not retain the browser's undo history. Explicit `attachShadow` still works, with the same offline guard.

Changes uses git's path-based reads for tracked-file counts, like git status; the list shows only names and counts locally, and must use pinned reads if it ever shows content.
