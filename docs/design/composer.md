# Composer

The same message box serves Chat and Projects, at home and below a conversation. Its controls and model picker are
listed in the Composer row of [product-map.md](../product-map.md); placement follows [layout.md](layout.md).

The box uses the 16 px message radius and one action row when space allows. A plus opens the file picker, the model and
access chips sit beside it, and a round arrow sends. Send and Stop keep their accessible names; while a reply streams,
a draft can still be queued beside Stop. An open conversation aligns the composer with the reading column and uses a
reply placeholder. In a new Chat, the prompt is both the placeholder and the first idle hint. Quick suggestions sit
immediately below the box.
File attachments use pills; images retain their preview and removal controls.
A microphone before Send dictates into the draft ([voice.md](voice.md)).
Esc in the box stops the reply like the Stop button, once no list or panel is open to close.

From 660 px wide through heights of 540 px, the conversation box uses a 26 px minimum field and replaces the attachment
strip with a localized count beside Send or Stop. Opening the count reserves a row for the attachment panel above the
draft and below the transcript. The first removal target takes focus. Escape or clicking the count closes the panel and
returns focus to the count. Removing the last attachment returns it to the draft. The panel and the draft can scroll
internally when long. The home composition, file picker, paste and drop, and draft recovery use the existing behavior.
When a resize hides a focused attachment in the strip, focus moves to the compact count.

After the first answer, an ordinary new conversation may receive a title of at most six words in the first message's
language. A link-only or code-only message uses the Settings language. A bare web link immediately shows a localized
host-only fallback, with no URL credentials, path or query. The existing sidebar row receives the title through the
ordinary list update; the draft, model choice and composer controls do not change. Manual names always win, including
a rename back to the initial name. Branched, picked-up and agent-started conversations retain their existing names.
One bounded request uses the cheapest available model at low effort, a connected subscription and the existing quota
gate. Completed titles with reported usage add known spend to the subscription ledger and conversation total; denial, failure or a
30-second timeout keeps the fallback, without retries or an extra control. Checks: `engine/tests/title.rs` and
`tests/ui/composer.check.ts` (`composer: a localized first-exchange title updates the existing sidebar row without changing the draft`).

The conversation model and effort share one pill. Auto shows its own name before a turn and, once the latest reply
records an Auto decision, adds the provider mark, model and effort from Faber's routing action when available. A quota
handoff names the destination. The model that ran stays on the answer. A Claude row and chip name the
version that runs (`router::pinned`). Menus stay in the stage; a titled one starts at its chip's left edge. Draft warming does not expose
a model decision to the screen. There is no Auto priority setting or quota forecast.

The native top-layer menu matches the composer width. It opens below when there is room and above near the bottom.
Providers sit at the left, including accounts that need installation or sign-in, which open the account cards on that AI.
The right side shows Auto's explanation or the chosen provider's models. Search spans available providers and older
models, folded otherwise. A measured row says what the model is for, from its scores beside the same AI's others, with
bars for intelligence, speed and savings at Medium or, once chosen, its effort; the smartest first. The current
model's efforts use the shared segmented control, with Ctrl+M and arrow, Enter and Escape navigation. Settings keeps the model-only one.

Another model resets effort to Medium when available; the same one keeps a supported effort.
Auto removes manual effort. Chat, Projects and the default model setting show the connected Antigravity account's
model families using its own labels. The composer offers only the efforts that account lists for the model, including
Extra high where available. A fixed variant needs no effort control. Auto can choose Antigravity on a confirmed
subscription tier with quota available, in Ask or Full access.
The existing answer and helper rows name xhigh in every language; the stronger retry carries it through the choice
contract and saves it like the other efforts. No control or picker layout changes.
Auto's task guide names supplied-text chores, everyday documents/slides/spreadsheets and scoped code, and multi-part
or costly-error work. Fable runs only when named; Luna high is available. A sufficient dominating row can replace the
cheapest within a 15% factored price premium and its time cap. Easy/medium chat favors rows within 450 s;
a premium row may be slower within that pool. At neutral factors, medium Chat uses Sol low, or Sonnet low
with Claude alone. Medium work with an open scope starts on the everyday model (Opus at medium or Sol at xhigh),
not the smaller one; inside a conversation a smaller model does it at high at most and the answer offers the stronger
model once, with the existing row. Only spare quota or learning lifts frontier to summit (61/60,
Opus high); visual work stops at hard (Opus at medium or Sol at xhigh), and an ask for the best raises one effort inside the model
that fits (R568); when quota keeps that model out, the answer says so under its header (`reason.pace.limit`). While Auto
chooses, the answer shows a live Faber row (“choosing the model for this task…”) that the pick's row replaces; the header
names only Auto meanwhile. Below high, a stronger answer raises effort first; from high it compares one more
effort with the cheapest stronger model, cheaper then faster. The [task guide and sources](../product/auto-task-guide.md)
record both makers' recommendations, read 2026-11-11: [Anthropic tasks](https://claude.dev/blog/which-claude-model-should-you-build-with/),
[cost guidance](https://platform.claude.com/docs/en/about-claude/models/optimizing-for-cost-and-intelligence),
[OpenAI models](https://developers.openai.com/codex/models) and [reasoning](https://developers.openai.com/api/docs/guides/reasoning).
The menu uses named groups and pressed buttons, native light dismissal, Escape with focus return, and arrow/Home/End
navigation alongside ordinary Tab and Enter/Space. Folded models stay outside keyboard navigation. Effort stays inside
the menu; the closed chip states both values.
No motion, stored field, AI call or background process is added. The menu DOM exists only while open.
Checks: `tests/ui/models.check.ts` (groups, folds, search, placement, keyboard, selection and locking), and
`tests/ui/composer.check.ts` (the composer's single chip and unchanged warm/reset path).
Screen scenarios choose models through this same chip and its menu buttons, including while account models load.

The access chip sits beside the model chip and is this conversation's own access (board F08, R617); its levels, menu and
confirmations are in [access.md](access.md). A choice appears
immediately and returns to the saved value on refusal; the existing save notice explains the failure. The list leaves the
page after its existing exit; no background process, polling or stored screen key is added.
`tests/ui/composer.check.ts` covers the four levels and their lines in all five languages, the default footer, the Full
access confirmation, a stored Accept edits, Ctrl Shift A, wrapping, unchanged composer position, selection and Escape focus;
`tests/ui/shown-true.check.ts` covers the stop question and that only this conversation's level is saved.

The attachment picker copies its selected files and immediately clears the native input. Removing a file and choosing
the same one again therefore follows the ordinary attachment path in both areas, with no new UI or persistence rule
(`tests/ui/composer.check.ts`: `composer: removing a picked file allows picking the same file again`).

New attachments are limited to 8 MiB total per message, including inline text files and reads already in
flight. The whole incoming selection is rejected before reading when it exceeds the bound. An unreadable file or
an oversized selection reports a localized error naming the refused file and the limit beside the field, associated with the textarea and announced as
an alert. Existing text and attachments remain available; choosing a valid file retries through the ordinary path.
The existing image preview and individual removal controls are unchanged. `tests/ui/composer.check.ts` covers byte
limits, concurrent drops, read failures and retry.
Sending also checks older restored drafts, keeps oversized files visible for explicit removal and preserves the text.
The cap leaves headroom for the base64-encoded payload. `scripts/attachment-limits.test.mjs` checks the shared UI and engine budget.
This is UI admission; the shared file writer is bounded, but the combined image/file guard at engine turn admission
is a follow-up, so programmatic host/CLI requests do not yet have the combined UI guarantee.

Each image/file removal button uses the existing small-control size (`--h-sm`) and small-corner radius (`--r-xs`,
capped at 6 px even with increased corner roundness), without scaling its hit area.
A centered 24 CSS px square remains clickable, including near its rounded corners;
file text reserves room for the control. Hover/focus disclosure and no-hover visibility stay on the existing path.
The four-attachment composer check verifies the bounds and pointer hits with normal and increased corner roundness,
as well as removing only the chosen file.

## Unsent attachments

The same draft key keeps text and attachments. Text retains its synchronous small browser-storage write; image and
file bytes use IndexedDB Blobs, with names and inline-text removal metadata. Typing does not rewrite attachment bytes.
Only a draft with a saved marker or a pending write opens that store. No resident service or polling is added.

Restoring bytes can be slower than restoring text. The person may type while they load; sending waits until the saved
attachments are known, and hydration preserves the newer words. A load failure leaves the record intact and offers
the existing Remove attachments action for explicit discard. A save failure retains the in-memory draft, keeps the
update-restart protection through navigation, and offers Try again beside the field. These warnings use the existing
quiet hint line, are associated with the textarea and announced as status; no modal, setting or motion is added.
When the person edited away an inline file's text, recovery deletes its obsolete removal metadata as well. That
cleanup preserves unrelated file reads still in flight; an explicit send, discard or conversation deletion cancels them.

A successful save means the storage transaction completed; writes request the browser's strict durability hint.
This is not a power-loss guarantee. A pending or failed write is not promised to survive a crash, and this draft store
does not close the later send/engine-acknowledgement gap. The outgoing-intent work remains separate. Component restoration
and storage-failure checks live in `tests/ui/composer.check.ts` and `tests/ui/unsent.check.ts`; the native restart scenario
lives in `testkit/src/screen/draft_attachments.rs`.

Removal has a durable intent too: removing attachments preserves newer typed words, while a confirmed conversation
deletion clears its main and side drafts. An engine refusal leaves both intact. An interrupted removal is retried on
the next opening; a failure uses the existing save-error toast and its Try again action. No retry loop or new screen.

Sending first saves the message or queued intent. If that write fails, the existing save-error notice appears and the
message returns through the same rejected-send draft restoration in Chat and Projects. Newer words stay first,
followed by the refused message and its attachments; repeated refusal events never duplicate it. Retrying adds it once;
no AI turn or steering begins before admission (`engine/src/engine/send_admission.rs`). Queued edits remain in memory when
writing fails; Send now, automatic draining and handover at the end of an agent step must save their current words
before sending them. A failed step handover keeps the edited queue intact and retries storage at the next handover. Files copied before
admission may remain in the attachment folder after a refusal; the guard does not delete files.
Refusal also preserves an archived conversation's date and follow-up choice, and its draft route. Research moves only its own conversation to Plan, in the same write as the message that asks for it (board F08); the
default for new conversations does not move. If a later check fails, such as web search being off when a queued research
request starts, the message stays sent with an ordinary failed reply; Keep going ends with its existing failure reason,
leaving human queued messages untouched and scheduling no continuation. The composer stays empty for this accepted message (`tests/ui/save-error.check.ts`).

The native refused-send scenario in `testkit/src/screen/draft_attachments.rs` blocks only its conversation's atomic
write with a fixture-owned empty temporary directory. It checks saved history, draft PNG/PDF bytes and native retry
once after ordinary warmup, then reports the complete flow's app-tree memory and CPU separately from idle overhead.
It removes only that empty blocker; copied attachments and GPU cache cleanup remain outside this proof.

## Completion list and earlier messages

- `@` in a conversation with a working folder lists matching files and folders over the box, on the context menu's
  surface at composer width, with no motion. The arrows highlight a row and keep it in view with an Enter key hint.
  A long path ends in an ellipsis. `/` at the start opens the same list for the agent's commands and skills (`/btw` and
  `/recap` first in an open conversation); a pick inserts the CLI's spelling without sending. Faber's `/recap` is
  labelled "Recap" and instead opens the quick question and asks at once, inserting nothing (R266).
  Claude Code's list is every skill and built-in it reports, less those that need a terminal, manage the CLI, spend
  money or would change what Faber controls (the model, effort, clearing), so a new one appears by itself.
  Both lists follow the caret and ignore
  older answers and non-main mouse buttons. A pending request or populated list keeps its arrow keys; a completed
  file or command request with no results releases Up to history, even while its unmatched token remains in the box.
- `/research` in that same list starts web research in Chat or Projects, with either AI or Auto. Picking it inserts
  `/research ` without sending or changing Auto; the person adds their question. It is absent when web search is off
  or no AI is connected; account or installed-tool limitations are left to the CLI to explain. Sending switches to
  the shared Plan mode and asks for a short numbered research plan, without searching yet. The existing plan card
  offers Keep planning (then write edits in this composer) or Approve and run with its ordinary permission choice.
  Approval starts one normal turn, paced by Auto, whose report is the reply's usual Markdown with linked claims and
  a Sources list ([conversation.md](conversation.md#answers)). No new surface, motion, timer, setting or research loop
  (`tests/ui/research.check.ts`, `engine/tests/engine.rs`: `research_claude_plan_edit_approve_report`, `research_codex_plan_edit_approve_report`).
- In both areas, Up in an empty box or with the caret on its first visual line recalls earlier messages, unless an `@` or `/`
  list is open. A temporary mirror copies the textarea's typography, wrapping and content width (excluding its scrollbar);
  the browser's text range measures the caret's line. It is removed in the same call, with no cache or idle work.
  The open conversation comes first, then conversations in the same area (and project), most recently active first;
  messages within each are newest first, deduplicated, at most 200. Faber's own messages and side questions stay out.
  Sending waits for recall to finish; Enter while it loads sends nothing. Down past the newest, Escape or leaving the
  box restores the draft and its caret; every content edit makes the current message the draft, including typing,
  pasting, dropping or attaching a file, and removing an attachment. File reads append to the latest draft, so typing
  while a file loads is preserved; Escape cannot undo the addition. Clicking an editing control keeps focus until
  it makes its change. Clicking Send keeps focus until
  the recalled message has been sent, so the click cannot restore and send an unrelated draft.
  Ctrl+R opens the same list, with the
  box as its search field; typing filters, Enter inserts without sending, Escape or leaving the box restores the draft.
  Empty results and a read failure use the list's quiet status line. No extra surface, motion, setting or stored value;
  one blocking engine read, cached only during focus (`tests/ui/prompt-history.check.ts`, `engine/tests/prompt_history.rs`).
- History uses the ready sidebar index's area, project and last-activity metadata to choose files before opening them.
  While that index is still building, one directory listing orders files by modification time, with the open conversation
  first; the bounded reader checks each file's own area and project before reading messages. Recall never waits for
  indexing, and stops at 200 unique prompts. A buffered reader skips attachments and replies, checks cancellation on
  each 8 KiB refill, and limits input to 16 MiB per file and 64 MiB per request, retaining at most 2 MiB of prompt text. Oversized
  files and prompts are skipped intact. A newer request, Escape during a read, editing during recall, blur or unmount
  cancels abandoned work; old cancellations never cancel a newer request. No prompt text lives in the sidebar index.
- The 500-conversation measurements cover both states of that existing sidebar index. The warm check times the command
  after the index is ready; the cold check starts sampling before engine initialization and asserts the index is still
  building immediately before first Up. Both use the same valid saved files, with 10,000 prompts and 10,000 replies;
  cold here describes the index, not an emptied operating-system disk cache.

## Temporary Chat

A temporary Chat adds one quiet, wrapping hint above the field: “Temporary chat: deleted when you leave it.” It is a status line, with no new motion, timer or setting. With no AI connected, the same line stays in the work area. Composer attachments and text, prompt edits, quick questions and queued edits remain in memory only; ordinary chats keep their existing saved drafts. The mark follows the conversation through its first send. `tests/ui/sidebar-exit.check.ts` covers starting, sending, private drafts, failed close and leaving.

## First start after the Windows desktop transition

The main screen imports saved text and attachments from the old desktop profile before mounting the composer.
The reader uses a temporary copy of the draft databases and the old app's exact origin. The new window uses a
separate profile, so drafts from a previous WebView2 installation cannot come back after the person used the old
desktop app. The original profile stays in place. The new profile keeps a completed marker and a receipt per
field. A partial import is hidden and retried, and existing text or attachment edits take precedence.
