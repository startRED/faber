# Queued messages

- The row's badge is the only notice that a message waits, and it is the status a screen reader hears; no second line sits
  above the queue.
- While a reply runs, a waiting row's badge says when it goes: "as soon as the AI can take it" (the default, or "when
  its current step ends" while a tool runs) or "after this reply", with one button to switch. A message told to wait
  never enters the running reply; a later one not told to wait may. While Auto's light model answers a small request, a
  message that may need more starts as "after this reply" by itself, with every one behind it (`set_apart`); the same button
  switches it, and once the conversation moved up those marks go.
  With more than one of the person's messages waiting, Move up and Move down, drawn as arrows, reorder them (each names its message, keeps the keyboard's focus and announces the new place); Faber's own lines and messages already handed over keep their places. A held row
  offers no timing. In a narrow row a whole button moves to the next line; its words never split.
- While a reply runs, a queued row offers Interrupt and send: the reply stops where it is and this message is the next turn.
  The other waiting messages stay as they were. When helpers would end with the reply it asks first, with Stop's own words.
  Send now stays beside it while a reply can still take the message in.
  With nothing running only Send now is there.
- Messages sent by another conversation's agent, including a finished helper's report, show their existing localized
  origin as one quiet line, without the internal prompt or the person's editing controls. During normal work they
  need no manual send. If work stopped or delivery was refused, the line keeps Remove and Send now so the person can
  discard or explicitly resume it. They join
  the running turn automatically when none of its tools is open, or at its next step boundary; Stop, queue order,
  subscription and quota limits still apply. A message received after Stop stays here even when the conversation
  is idle and its queue was empty; only an explicit resume can start it. A completion report refused before its turn can start stays in this
  same queue with its origin and words intact. Refused questions still fail without leaving a duplicate retry.
  A full inbox keeps a pending notice on the child instead of discarding its completion. When a slot opens,
  the latest answer enters behind the messages already waiting; reopening Faber also retries notices with room.
  A stable child/reply id prevents duplicate notices after an interrupted save. The inbox keeps its ten-message
  limit, and a child has at most one pending notice while its full answers stay in its conversation.
  Other automatic continuations keep waiting for their own turn.
- Turn completion drains this queue and reports to the parent through the same idempotent path, including after
  compaction and interrupted-turn recovery, carrying the existing conclusion state once per reply. Reply endings
  start no automatic checks or fix wakes. Plan approval, Stop and Keep going keep their holds. No new control.
- An already saved wait return at the front of the runnable queue takes the place of the automatic restart turn after
  a close or an update. It keeps its message id and prompt and leaves the queue in the same save that admits it
  as a turn. A second cut during that recovery needs the person's Continue. A return held by Stop or an
  unanswered permission from a process that ended remains available to Send now, even across another restart.
  That return does not block unrelated work once the person takes up the conversation again.
- Reports that wait one behind the other go out as one turn: the lead reads them all together, under one quiet line in
  the plural ("3 conversations this agent started finished…", `wake.childrenDone`); the merged message keeps each
  report's id (`Wake.ids`) so a restart never sends one twice. A person's message between two reports keeps them apart.
  A routine report (the conversation concluded) to an idle lead whose other conversations still work waits 5 seconds,
  pushed back by each report that joins it and never past 30 seconds after the first (`report_hold.ts`); a failed,
  stopped, cut-off, unconcluded or needs-the-person report goes out at once and takes the held ones along, as does the
  last report of a team. Each report starts with Faber's own record of the conversation: files changed, checks run, and
  whether a check ran after the last edit (`results::record_line`); a check whose clean exit does not cover it (piped
  into `tail`) counts as no result, and a conclusion Faber let through unconfirmed says so. Successes can reach the lead up to 30 seconds later
  (R573).
- A child report still in the queue shows its current delivery state. With no connected subscription, Connect opens the
  account cards from that row. Closing the cards returns focus to the row's action, and the report stays in the queue.
- A queued chip keeps its badge, words and attachments. Edit uses the same quiet text button as Remove and Send now;
  while editing, a small text box replaces only the words and Save and Cancel replace the actions. Enter saves,
  Shift+Enter adds a line and Escape cancels from any control in the editor form; composition input never saves or
  cancels early. Nothing animates, including under
  reduced or no motion. The box and its actions wrap within the conversation column at 720 px.
- A message waits as a queued chip (reading "Queued: the AI reads it when its current step ends" while one of the agent's own tools runs) until the agent's step ends, then is handed to the running turn; Send now hands it
  over at once. A handed message swaps the badge for "Sent: the AI reads it at its next step" and drops the actions
  row: the CLI holds it, so Edit, Remove and Send now would do nothing.
- Accepting a queued message keeps its already-finished Auto verdict for its own next turn, even when later drafts replace
  the shared classifier result. Only the verdict is retained; model and effort are chosen when that turn starts. A pending
  or missing verdict keeps the previous effort, and a queue edit discards the old verdict. Steering never changes the
  running answer. Pending draft work for that conversation is discarded on send or steering, so already-sent words cannot
  start a later quota-spending request. Another conversation's draft stays. Verdicts are memory-only and leave with their
  queued messages; reopening uses the previous effort.
- Save changes the text in place, keeping the message's id, position, images and files. A message handed to the CLI
  cannot be edited. A save refused because the message left the queue closes the editor and returns its words to the
  conversation's message box, after a blank line if it already holds a draft, with focus there and one calm status
  line explaining what happened. A queue event removing the row does the same. Cancel returns focus to Edit, or to
  the message box if Edit no longer exists. No detached queue editor is kept alive.
- Drafts use the existing unsent store. Opening a conversation recovers saved queue edits whose messages have left,
  even after Settings or a restart, into that conversation's message box. A recovered edit is consumed once. While
  its message still waits, an edit returns to its own row instead. The editor counts as unsent work so an unattended
  update cannot close it. Chat and Projects use the same chip; the composer itself is unchanged.
- Compact and clear continuations wait behind existing messages. After an error, Faber's own queued messages can
  continue oldest first while the person's queued messages remain held; Stop holds both. Keep going keeps its failure
  waits and limit. Clearing starts the fresh session with any waiting messages before the handoff note.
- Checks: `tests/node/engine/compact.test.ts` and `tests/node/engine/keep_going.test.ts` cover continuation order and failed-turn wakes.
- Checks: `tests/ui/edit-queued.check.ts` covers keys, focus and draft recovery, including a recreated app;
  `tests/screen/scenarios/chat.ts` sends the edited words through the real command to the fake CLI.

## Child reports

What a helper writes to a lead that works on something else (a question, or a note with `tell`; `wake.helperNote`) waits in the queue and joins the running reply at its next
step. If that reply ends or is stopped first, the note is kept like any other queued message.

A conversation another agent started tells that agent once per reply (`quiet_child.ts`, `wake.childQuiet`): when a step of its
own has said nothing for 30 minutes, when it repeats the same step or fails it three times, or when it has worked for an hour
without changing a file or passing a check. The line gives the conversation ID, message number and tool offset for its
latest recorded step. The lead can open that step through the scoped `steps` action. The notice keeps command
inputs out of the automatic wake and says Faber stopped nothing; held reports go out first. A piece that ends twice in
a row with no file changed and no conclusion gets, in its
lead's report, the same AI's stronger model and how much more a turn costs there; with "Stronger AI if stuck"
on, Faber moves it there once with one checkable step (`stronger.ts`, `wake.stronger`).
