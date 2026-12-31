# Work log

The steps and thinking inside an answer, part of the open conversation ([conversation.md](conversation.md)).

Project conversations have one plain line under the thread opening Technical details in the Running column. Full check
results and followed-request records live there; failures, fixing, needed decisions and unfinished work stay in
the plain thread line from the latest reply’s engine state; a personal Stop is neutral. The reply's steps retain their trace. Replies and closing recaps use
everyday words without dropping a problem; technical words are allowed when asked for or used first by the person,
and a useful file location is allowed when the person needs to find or open an artifact. Replies name the screens, features and parts that changed and what was checked, in the person's words, and on long work say in one sentence at each real milestone what is done, doing and next.

- The steps' line counts extend into the project's "Changes" view in the running column: git supplies the conversation's
  whole change, including files changed by commands, so its totals can differ from the tool-input counts below.
  The answer's Changed files disclosure instead compares that turn's saved versions from the existing restore history,
  including command edits. It survives a restart and never substitutes the project's current files for those versions.

- Words, thinking and steps appear in the order they happened (`ui/timeline.ts`): the engine records where each top-level
  tool call started in the reply's text (`ToolUse.at`) and where each piece of thinking fell (`Message.thinkingMarks`). The
  agent's words never fold. Old replies saved before `at` keep `activityEnd`, so their steps sit above the words.
- Each step is a thin row (`div.step` > `button.step-line`): the shared family icon (`toolKind` and `ToolGlyph`), or the shared state mark while running, failed, refused or stopped, a verb in bold (present tense while running like
  "Reading", "Running"; past tense once ended like "Read", "Ran"), what it acted on in the mono face cut in the middle
  to one line (`middle`), `+N −N` line counts on file changes, "failed" in the error ink when it failed, and elapsed time
  (`· 2 min`) past half a minute while running. Unknown tools keep their name; an MCP tool reads "Using a tool" (or
  "Used a tool"), its server, except a web search, which reads and counts as the CLI's own. A successful step that reads or changes one local picture shows a 28 × 20 px thumbnail
  beside its icon once the picture loads. Its source is requested only while the row is on screen and released when
  the row leaves view.
- A click on a step row (`aria-expanded`) opens `div.step-detail` below it: for a file change, the changed lines
  (`ChangedLines`, up to 40 lines, then "N more lines"); otherwise the full command or path (`code.step-what`) and what
  it returned (`pre.step-out`, up to 30 lines, then "N more lines"). Long input text may show a short preview; commands and file paths stay whole.
  For Codex, a failed MCP call keeps the provider's error or text result. A failed command with no output keeps its exit
  code when reported. A project agent's step list includes reported command exit codes in its metadata. Faber's isolated
  command tool sends a confirmed process exit code to the agent separately from command output and saves it as step metadata.
  Long connector errors can supply the masked end for an authorized project-agent read, while the display and helper
  journal keep their existing previews. A native web action keeps the reported query terms,
  page address or find terms. The start and completion record those request fields without page contents. The native web
  completion carries no success field or page-level error classification in the [published protocol](https://github.com/openai/codex/blob/rust-v0.162.1/codex-rs/app-server-protocol/schema/json/v2/ItemCompletedNotification.json).
- Thinking (`Thought`, `div.step.thought`) is a quiet row in its place among the steps: the shared thought icon (or the working ring
  while thinking), "Thought" (or "Thinking" while live) in the regular weight and the muted ink, so the answer's words lead the column, and its first line (or latest line while live) in one
  middle-cut line. A click opens `div.step-detail.thought-text` with all of its paragraphs (`thinkingParts`).
- A command reads as what it did, not as its text: the AI's own few words about it when they are in the screen's language,
  else what `ui/commands.ts` reads in the line ("Ran the tests", "Looked at what changed in the project", "Read a.ts"),
  with the other changes the same line made after it ("also deleted files") and, in its own text, any other command it holds
  ("also ran npm publish"), so nothing hides behind the tests. A command it does not know stays "Ran a command" with its
  text, and a click always opens the whole line. While a reply works, the steps since its latest words and any still running
  stay open; the ones before fold into their count. A step the person opened keeps its run open.
- One step or thought between two stretches of words stands directly as its own row (`div.steps.one`). Two or more steps
  or thoughts between two stretches of words fold into one counted line (`div.steps` > `button.steps-head`): a right
  chevron (or the working ring while working), a summary by kind in the order they first came (`stepsSummary`:
  "Read 3 files · Ran the tests once", "Thought", a file counted once however many steps touch it), the step or thinking it
  is on now while working, how many failed (`1 failed` in the error ink), and elapsed time past half a minute. A click
  opens `div.steps-list` with every row in order. The 28 px disclosure aligns with the prose edge. Expanded rows are at
  least 32 px tall on a 12 px inset beside a quiet rule. Verbs use the main ink and details use secondary ink.
  Nothing animates beyond the chevron's turn (none in reduced motion).
- At a catalog kit's session boundary, the reply shows one quiet `.kit.disclosure` fold above the reply ("Tools ready when
  the AI started"): the catalog localized names of task-picked items and selection reason. Names share Catalog's
  `catalog.name.*` entries in all five locales. Claude's available descriptions are not this selection.
  A reused prepared session records the sent task's choice, even when preparation started before the first message.
  It appears only when the session starts with different ids from the last recorded kit in that conversation; an idle
  close and resume with the same kit does not repeat it. The kit a conversation has now is always one click away in the
  topbar's context panel ("Catalog tools in this conversation", [layout](layout.md)), in Chat and Projects alike.
  Claude also omits the resource prefix from an unchanged native resume, including a warmed one; changed ids or snapshot identity send the
  current resources while keeping native history. Projects names native plugin skills without outside Read paths when
  the installed CLI supports the plugin flag; older CLIs and helpers receive the checked Read index instead.
  An empty kit shows nothing unless preparation failed, when the same quiet fold explains that catalog tools could not be
  prepared in the screen's language. A clearly missing item may be suggested there once across the app, using its
  localized display name and pointing to Catalog for the person's installation decision. No setting, automatic install,
  timer or motion comes with it. Chat and Projects use the same fold, including at 720 px and with reduced motion.
- A conversation the agent starts by itself (R198) is one step row, "Working in parallel" (or "Started conversation" once
  done) with its title (or the id when the agent reads it back); the conversation is a normal sidebar row. A successful start, including one through a Faber shell command, links only the child it returned and this conversation started. A shell result can have other output before or after its last exact marker line, within the first 4,000 characters kept. Its button shows its title, AI and model, the conversation's own state, waiting note and latest short line; opening it goes to the conversation. A finished message alone does not mean the conversation is done. An archived child stays visible as archived. Existing conversation events update it, with no row timers.
- The agent running Faber's checks (the `verify` tool) is one step row with no detail: "Running the quick checks" /
  "Ran the quick checks", or "Running every check" / "Ran every check" for the full level. What failed is the agent's to
  read.
- Subagent and helper rows stand as their own rows in place in the reply and have their own page, [subagents.md](subagents.md).
- While a reply runs and has ended at least one check, a polite line under the reply counts them (plain words in Projects)
  (R161 step 9): "Ran 3 checks · none failed" after a check mark in the accent's text ink, or "· 1 failed" with the error
  note's 2 px edge and no mark. The words are the subagent facts' own. It goes when the reply ends; nothing moves.
- A file change's row ends with its line count in the data face, `+N` in the accent's text ink and `−N` in the error
  ink (R161 step 9). While the newest step of a reply is a file change, the lines it changed sit under its own row (or
  under the folded line it sits in), lined up with its label, until the next step or words: at most four, one line each in the data face and the third ink, the sign in
  the count's ink, then "N more lines". Nothing moves, and the step row already names the change, so the lines are hidden
  from a screen reader.
- While a reply runs and has read a web page, a quiet line under the reply names the sites it opened (R161 step 9):
  "Opened 5 sites", then "+N" for any past four, then the four last opened, joined by middle dots in the third ink, the
  one it reads now last and in the first ink. A site opened again moves to the end. It goes when the reply ends; nothing
  moves, and the step row already names the page, so the list is hidden from a screen reader.
- A step that has run for half a minute says for how long at the end of its row or folded summary (R161 step 9): " · 2 min"
  in the same ink, in tabular figures, from when the engine saw it start. A long command cuts its own words, never its time.
  The clock ticks every 15 s only while such a step runs and the window shows; the time is hidden from a screen reader,
  since a live region that changed that often would keep talking.

Catalog resources are refreshed only at a session boundary, including a native resume. Both providers compare a saved
digest of the exact catalog prefix, covering instructions, the discovery index and resource paths. Unchanged saved kits
omit the repeated prefix; changed or unknown resources travel in the first user input even if a loaded thread ignores
resume overrides. An empty replacement explicitly supersedes earlier skill instructions once; fresh empty sessions add
no prefix. Older native history stays intact. Chat
never needs to read catalog files outside its working folder; its supporting files remain unavailable. A preparation
error uses the existing quiet kit fold, and a later retry does not insert resources mid-turn.

Agent catalog changes share the existing self-change permission card; [Catalog](catalog.md#agent-requests) describes
their separate grants, version disclosure, backups and preservation of current conversation tools.

Helper rows with a known AI show its actor mark beside its name and state.

Review rounds reuse the subagent row, under "Review of the work" and one line on why they exist: other AIs read the changes
for mistakes and score them. A round reads "Review 1 · Score 15 of 25 · 2 confirmed problems to fix"; its reviewers sit
under it as "Reviewer 1", "Reviewer 2", with what each looks for and what it found. Opening a round shows the five questions
as words with a bar each ("Does it work without mistakes?"), the approval mark (21 of 25), the confirmed problems with
where, how it should be and the evidence, and the folded doubts of a single reviewer. The agent reads those doubts too and judges them (R626). A reviewer's machine answer (JSON) is
drawn the same way, never as code. The reply keeps a quiet final score and stop reason. The
round details exist in the page only while their view is open. No timer or new process is added by the screen.

A Codex item that completes with no status of its own, such as `imageView` when the agent looks at a picture, is a
finished step (`src/drivers/codex.ts`): until 2026-11-12 every picture an agent looked at showed as a failed step.

## A quiet trail

A long working reply reads as the AI's words with the work between them as quiet one-line rows (the owner, 2026-11-14:
"mais clean pro usuário não ficar confuso com muita informação"). A team folds to one receipt line as soon as all its
members end, even while the lead's reply goes on: a single piece is named by its title ("Review the change · 1 min"), a
team of several is counted, a count of zero messages is left out, and a failed piece replaces the check with the failed
drawing. Helpers handed out together show as one Faber line ("Faber gave 9 jobs to helpers"), from the first helper on so the
line keeps its place and open state as more join, that opens to each helper and what Faber told it; what Faber said to an AI opens from a quiet word under its line, not from a
full-width box. Messages between AIs in a working team are one muted line each, opened by a click. A review round that
ended without a score says so, never "reviewing" beside its failed state. A helper's machine report (JSON) is no
outcome sentence. Only CSS, the existing details element and the already-held messages: no process, timer or state
(`tests/ui/team.check.ts`, "folds once its members end").
