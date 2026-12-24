# Search

How the sidebar search, command box (Ctrl+K), find in a conversation (Ctrl+F) and the list of shortcuts (?) look and move. The rest of the shell is in
[layout.md](layout.md).

## Sidebar search

The sidebar’s search button opens the command palette. The small button beside it, always on screen, opens the title and message filter below it, with focus in the filter. Escape clears and closes the filter and returns focus to that button. The command box's last row opens the same filter with the typed words in it, showing the sidebar first when it is put away.

The existing search field filters titles and project names immediately, including archived conversations. After a
180 ms pause it also searches the messages of the open area only, up to 30 hits below the title matches. Each row
shows the conversation title and about 80 characters around the first match; matching words are bold and underlined,
so colour is never the only cue. Text wraps inside the sidebar, including at 720 px and in the longest language.
The group says "In messages", "Searching messages…" while the index or query is pending, "Nothing matches" when no
message matches (title matches stay above), and "Messages could not be searched. Try again." after a failed query; every word is localized.
Clearing the field removes the result rows, and a stale reply or one from the other area cannot replace newer results.
Opening a conversation in the same area keeps the current results without restarting the search.
Refreshing the conversation list keeps matching message rows mounted by conversation and message, preserving focus.
Archived message hits carry the same archived label as title hits.
There is no polling after the index is ready, or while the window is hidden.

A click opens the conversation at that message and loads a bounded page around it. It unfolds the run once per search
navigation, consumed by the app once the message is revealed, so later manual folding survives the next automatic
turn recreating the run. It focuses the message with a static outline for 1.8 seconds. Scrolling centres the message smoothly only with full motion;
reduced and no motion scroll instantly. No text animates. Continuing to scroll loads the next page, and sending a
message returns to the newest page. These are the same controls and behaviour in Chat and Projects.

The engine's volatile index covers every user message and completed final answer, never tools, thinking, attachments
or Faber's own prompts. Per conversation it keeps only distinct words, lowercased and folded for common Latin accents,
split on non-letters/digits, 2 to 32 characters each: one sorted newline-delimited string, with no message text or
positions. A safety net keeps at most 20,000 distinct words in lexical order, independent of message age.
All word payloads together stay within 16 MiB; oldest conversations lose their word set first. Incomplete word sets
(including the per-conversation safety net and pending updates) fall back to reading the file, preserving coverage. Query words
are folded and split the same way; binary prefix searches select conversations containing every query word.
Candidates are read newest first from the store on a blocking worker, outside the engine lock. The first user message
or final answer containing all query prefixes supplies the original snippet and message index, one hit per conversation,
up to 30 hits; stale candidates that no longer match are skipped. Title matching is unchanged.
The index builds on one engine-lifetime background-priority worker. Saves queue only metadata, at most one pending
update per conversation; the worker reads and folds the file, then swaps the entry only if no newer save or removal
superseded it. It sleeps without polling and stops with the engine. One search runs and only the latest waits; a newer
query replaces the waiter and cancels the running scan between files. No index file, process or idle timer is added.

## Search and commands, and find

- **Ctrl+K** opens one box over everything, centred sideways and set 90 px under the title bar (135 px from the top of the
  window) so it does not jump as the results change. It is a 640 px sheet, at most 567 px high, on `--s1` with the lift
  shadow and 8 px of padding. It fades in with `--dur-ui` without
  changing size and leaves faster with `--dur-exit`; behind it the screen dims with a veil of its own colour, never a
  blur (only the sidebar scrim blurs). It is a modal dialog: focus goes to its box, Tab stays inside (`ui/focus.ts`), Esc
  or a click outside closes it and gives focus back, and the shortcuts of the screen underneath wait. The box is the
  shared search field (`.field.search`), taller (`--h-xl`, 44 px), with a 15 px icon, no ring or fill of its own and the
  words "Search everything" in the second ink; a hairline separates it from the list.
- Rows are 34 px (2 px apart) with a 15 px icon and the name in the first ink; the chosen one sits on `--s3` with an 8 px
  radius, its name a little heavier, and changes at once, no travel. At the right an action prints its key from `ui/keys.ts` (the search does not read keys); a
  conversation names its project or area, and one that waits for the person adds "Needs you", in amber with the speech
  bubble; a row without a key or a place shows nothing. Rows of one kind sit under one quiet heading (26 px, or 34 px with
  8 px of air above when it follows rows): "Actions", "Conversations", "Settings", "Projects". Empty, it lists what the
  board lists: the actions that work from anywhere, the three conversations that wait for the person first, then the newest,
  and the two pages of Settings people look for (the theme and the AI and models page). Typing ranks every action,
  conversation, page of Settings (all of them, from the one table in `ui/settings-sections.ts`) and project together, eight
  rows at most, the kind of the best match first. Under them one last row, headed "In messages", says Search “…” in
  messages with the area it searches (Chat or Projects) at the right, so a word found in no name never ends at "Nothing
  found". The box itself still reads no messages. Running that row brings the sidebar back at once if it was hidden, inert
  under a column over the stage, or folded by a wide view (that column closes), and puts the typing in its search field.
- The actions are the ones the shell already has: new conversation, Faber's browser, the changes and the model menu of
  the open conversation (each only while its own key would act), hide or show the sidebar, go to Chat, Projects or
  Catalog, Settings, the running column, add a project and the list of shortcuts. "View the project's changes…" and "Open
  the project's terminal…" work from anywhere: with a project conversation on screen they act on it, elsewhere they ask
  which project and open its latest task on the changes or on a terminal (a project with no task opens its home). The box has no prefix modes: the
  board's "> commands" and "@ files" hints are left out because nothing answers them.
- A foot row repeats the keys: the arrows navigate, Enter runs the chosen row, whose name follows. With nothing found the
  foot leaves. It stays for its own exit, then leaves the page without a second list-exit copy over the conversation.
- **Ctrl+F** in an open conversation slides a bar down from the top right of the thread (12 px and a fade, `--dur-ui`; it
  leaves with `--dur-exit`) with the shared search field, "3 of 12", previous, next and close. Matches are painted with the
  CSS Custom Highlight API: all in the accent at 42 %, the current one in the full accent, so no message is rewritten and
  nothing is wrapped. Enter and Shift+Enter move with a smooth scroll that centres the match unless it is already in plain
  view (instant in reduced and no motion); Esc closes the bar before the sidebar or the running column. When the running
  column covers the thread, the bar slides left of it. While present, including its exit, the bar reserves one
  large-control height of extra thread padding so the first match cannot remain behind it at scroll top zero.
  Closing keeps its displayed count until removal but releases highlight ranges immediately, so the bar never
  widens to show a false no-results state during its exit. Both are instant in reduced and no motion.
- **?** outside a text box opens the list of shortcuts in the Ctrl+K box's own surface, scrim and motion: a heading row
  (`--h-lg`, a hairline under it) with a close button that takes focus, then "Anywhere" and "In the message box" with the
  box's quiet headings and a row per key (`--h-md`): what it does at the left, its caps as `kbd` at the right in the data
  face. Rows never highlight, since nothing in the list is picked. It is a modal dialog like the box, and it exists in the
  page only while open.
