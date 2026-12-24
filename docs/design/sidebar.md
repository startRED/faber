# Sidebar

New conversation sits above the Chat and Projects switch. Search or command opens the existing Ctrl+K palette, and its adjacent control reveals the existing message search. Chat history starts with the group controls and the Pinned, Today, Yesterday, This week and Earlier sections as data allows. Projects show folder names and conversation counts. The current conversation uses the third surface and medium weight; a row under the pointer uses the second. Running rows have a dot, and rows needing attention have a speech icon and amber text.

The area’s conversation lists keep pinning, export and archive. Window widths and the sidebar overlay stay in
[layout.md](layout.md). Search details are in [search.md](search.md).

While a conversation, project or Chat group row has focus, Up and Down move to the previous or next visible row;
Home and End move to the first or last. They stop at the list edges and never activate a row or its delete action.
Right expands a project or group, then enters its first conversation; Left returns to its parent or collapses that
parent. Collapsed rows, including their departing animation, are skipped. Enter and Space keep their native button
activation, Tab still reaches row actions, and modified arrows and text-field editing keep their existing behavior.
`tests/ui/sidebar-navigation.check.ts` covers focus, filtering, empty lists and project expansion without activation.

Pinned and date groups share one labelled section with a semantic heading, styled like the existing quiet labels.
Chat group rows are reconciled synchronously by id during a state refresh, including after a rename changes the group.
The row keeps its rename draft and focus; Enter keeps focus on its button after the save refresh completes
(`tests/ui/chat-groups.check.ts`, `chat groups: renaming keeps its draft and focus through enter`).
Its Pinned and date sections are keyed by their names, so a chat's rename draft, selection and focus also survive a list
refresh or the minute clock tick (`tests/ui/chat-groups.check.ts`, `chat groups: chat rename`).
Escape and Enter in the group's rename box return focus to its row, as they do for a conversation.
When the conversation itself changes while its box is open (a reply ends, so the list draws a new row), the box opens
again on the new row with what was typed and focus, the caret at its end. The browser's blur as the old box leaves the
page saves nothing; only a box still on the page finishes on blur (`tests/ui/contextmenu.check.ts`, `a Rename box stays
open`).
When a refreshed group list no longer contains the open group, its selection is cleared in the screen and browser
storage, so New conversation and Ctrl+N start an outside chat. Moving a chat with the keyboard restores focus to its
row once the destination group has it; focusing another control meanwhile cancels that restoration, even after blur
(`tests/ui/chat-groups.check.ts`, `chat groups: deleting` and `chat groups: keyboard Move to group`).
When a refresh replaces a focused conversation row, focus follows its replacement after regrouping, unless the person
has already moved to another control, even if they then leave that control. Moving an open Chat row by keyboard waits
for the destination row in the later project snapshot; its area can change before that snapshot arrives. Pin and Unpin
remain usable from the keyboard in both areas.

- At the top: "New conversation" (Ctrl N), Chat and Projects, the search, then the Catalog as a named row ("Catalog", "extras for the AI"). With the Catalog open the row is marked and the conversations stay listed, so any of them is one click away; no conversation reads as open meanwhile. New conversation returns to the last work area. Switching back opens the chosen work area. In a narrow window, switching Chat/Projects keeps the already-open sidebar overlay visible; choosing a project or conversation closes it, as do Escape, the scrim and Catalog. A visible close icon beside New conversation also closes the narrow overlay and returns keyboard focus to its menu button; it uses the existing sidebar-close label and is absent from docked navigation.
- The sidebar lists only the open area's items (R168): Chat lists the chats and no Projects block, not even an empty
  one; Projects lists the projects with their conversations and the add-folder control, and no chats. Rows keep their DOM
  when the list refreshes, so a refresh moves nothing the person is pointing at.
- Both lists open with the same heading: what it lists ("Project folders", "Chat history", never the word of the area switch
  above it again) and a + that always shows ("Add project folder" in Projects, "New group" in
  Chat), however many items there are; the palette is a second way, never the only one (R627).
- Whatever the right-click offers on a project, group or conversation, the ⋯ of its row offers too, from the same list (R627).
  ⋯ sits left of the row's last button and shows on hover or focus; the project or group the person is in keeps ⋯ and + out,
  in place of its count. A project's menu has New conversation, Open folder, Open terminal (its latest conversation's; absent
  before the first one), Pause project or Resume project, and Remove. Pausing stops what is at work, so while something
  runs or waits for an answer there the item asks once more before it does. The row's × asks "Delete?" and a second click deletes; the two
  clicks of a double click, however slow the system lets it be, and a held Enter only ask (`tests/ui/contextmenu.check.ts`). ⋯ leaves while the row asks or is being renamed
  (`tests/ui/shell.check.ts`, `shell: with projects in the list` and `shell: a conversation row has a button`).
- In Projects the earlier parts of the titlebar's breadcrumb are buttons: "Projects" goes to all projects, the project's name to
  its home (R627). The first one's accessible name is "All projects", so it never shares a name with the area switch.
- An empty Projects list keeps its quiet status and the existing add-folder control visible without hover. The
  duplicate folder-purpose sentence and illustration are hidden from layout and accessibility; Projects home owns
  that explanation (`tests/ui/shell.check.ts`, `shell: empty Projects keeps one explanation`).
- In Chat with no groups, the Groups label is visually hidden but still names the section for assistive technology; the existing New group button stays visible and keyboard reachable (`shell: empty Chat hides its Groups label`).
- Chat groups extend the same project row, expand/collapse and menu parts: a folder name opens its [short page](chat-groups.md), and its + starts a chat there. New group is the quiet + beside Chat history; naming happens in the same inline rename box as chats. Groups precede the existing outside-chat lists. A group keeps its own Pinned and date sections; search lists matching chats once in the usual flat list, with matching group names above. The chat menu adds Move to group after Export, and Remove from group when assigned; moving uses an inline labelled group picker, with Escape to cancel. The group menu offers Rename and Delete; Delete asks once and keeps its chats outside the group.
- Each project expands to show its conversations, and has a "+". When items in a project need the user, its tail shows
  the amber speech bubble and "{m} needs you". Amber always comes with these words, never with a number alone. When
  something only runs, the tail shows a pulsing dot. A paused project says "Paused" after its name, open or folded. A project whose folder is missing, moved or on a disconnected drive (checked with one metadata read per project and refreshed on window focus) dims its row and shows a quiet note under it and on its home with "Find the folder" (repoints the project without losing its id or conversations) and "Remove from Faber" (asks for confirmation before forgetting the project without deleting files; both actions also replace "Open folder" in the right-click menu), and sending to it is refused before any CLI starts. When the last run did not finish closing (`running.marker` left behind), the Chat or Projects home shows one calm dismissible note once with "Report a problem", "Open the log folder" and "Dismiss", without panic text and never after a clean close or update restart. A recorded panic leaves the same note once at the next start even when the run closed cleanly (`panic.notice`), in one line with no time.
- Under Settings the foot says where an update is (`ui/UpdateStage.tsx`). After an install that did not happen it names the
  version, the reason (no disk space, blocked, Faber too slow to close, or something else) and the version still in use, in
  plain ink with no alarm. The one control under it is "Restart and try again" when the update is downloaded, or "Try again",
  which only looks for it and downloads it. The line leaves while an install starts and once that version or a later one runs
  (`tests/ui/update.check.ts`).
- In both areas, a conversation’s right-click menu offers Rename, Pin (or Unpin), Export, Archive (or Unarchive), then Delete. Export
  opens the native save picker, parented to the window, with the title as a plain `.md` filename. Cancelling is silent.
  The Markdown holds messages with names and local times, filenames for attachments and changed files, and Faber’s own
  messages marked as Faber. Replies replace only the known working-folder prefix with its folder name and the home prefix with `~`,
  including links and literal picture targets. Both slash styles match, with case ignored on Windows; unrelated text,
  division operators, comments and web URLs stay unchanged. Embedded image bytes become generated filenames. Generated labels stay literal;
  unfinished Markdown cannot consume the next turn. Only http, https, mailto and schemeless message links stay clickable;
  other destinations and raw HTML are literal text. It leaves out tools, the work log and
  internal metadata; a failed save uses the usual error line.
- An unarchived Chat row also offers Move to project between Export and Archive, only when projects exist. It opens a
  short picker of project names using the same menu surface, keyboard navigation, focus return and reduced-motion
  behaviour. Long names wrap and a long list scrolls inside the window, without dismissing the picker. A busy
  conversation, quota recovery (even an errored reply), queued message or pending question uses the usual calm line: Stop it first.
  Background commands and unconfirmed writers keep the conversation busy after its reply ends; a Stop request waits for confirmed completion.
  A restore in progress instead asks the person to try again when it ends. A successful
  move puts the row under its project, keeping its title and pin; if open, it stays open in Projects with that project
  expanded, and focus waits for its row there instead of going to another chat (`tests/ui/pace.check.ts`, `move chat to project`). It leaves its Chat group, whose instructions and files stay with the group. Earlier file cards keep
  their source folder for Save, Show and image previews. The next turn uses the
  project's folder, checks and tools, applying the separate-copy setting as it is at that first project turn, whether
  sent by the person, Keep going or another conversation. Warm-up waits for the sent message's file baseline. Archived
  rows and project conversations have no move action. No new screen or animation.
- Pin and Unpin extend the conversation row's right-click menu in both areas. A short Pinned group uses the existing
  group heading and rows: above Today, Yesterday, This week and Earlier in Chat, and first inside each project's expanded list.
  Pinned rows are flat, newest pin first, and appear only once. Unpin returns the row to its normal order and nesting;
  the empty heading disappears. Search uses the usual list, without pin grouping or a new filter. Deleting still asks
  for confirmation. The existing list motion handles regrouping, instant under reduced or no motion; no timer is added.
- An unpinned conversation an agent started sits folded inside the row of the one that started it, as one quiet line under
  it ("4 helpers · 2 working": a button with `aria-expanded`, a small chevron, the fourth ink size). Opening it shows the
  helpers indented 14 px with a hairline guide; the choice is kept per parent in `faber.layout` (`open`, as `helpers:<id>`).
  A helper stays out on its own only when it waits for the person or stopped with an error (its row says so), or is the open
  conversation. One whose starter is not listed stays in its own place. No timer.
- Archiving removes the pin; Unarchive does not restore it. Faber's own archiving spares pinned conversations.
  An archived conversation leaves the list. A search still shows it, its title followed by a quiet "archived" in the
  smallest size and the third ink. Opened, once its reply ends, the composer's place holds one card of the composer's
  width: the line "This conversation is archived…" in the second ink and a small Unarchive button at its right.
- The footer opens the running list from either activity count; Needs you takes focus to the first pending request when present. Under it, one line per account (mark, name, thin meter, "62% free"), or a sentence when there is no reading (no usage reported yet, no AI, connect another), and then Settings as a named row, its version and shortcut in the tooltip. Nothing a person opens is only an icon here. The person's name is editable in Settings > General.
- Each connected account line shows its mark, a thin meter and the share free. A reading with stale uncounted use says “up to” because the free share may be lower (C010, R580). Quota age, reset, other windows, uncounted use and the accrued weekly allowance are still in the tooltip. An unread account keeps its existing explanation instead of a meter. The lines open Accounts and limits.
- Search filters titles and project names, then message text, and opens the message ([search.md](search.md#sidebar-search)). The percentage and "stopped" tails
  come with the progress view in Phase 3.

## Small windows

At window heights of 600 px and below (720x480, or a small screen with text scaled up) the list comes first: the foot
takes at most 40% of the sidebar, its rows are lower, and the quota heading and the sentence of an account with no
reading leave the screen (a screen reader still hears them; the line's tooltip says why). The quota bars stay. At
720x480 at least three conversation rows are in sight (`tests/ui/sidebar-navigation.check.ts`).

The search button says its words whole in every language, at the sidebar's usual width, with room for its key.
Inside Settings the words of the empty search field are short (`set.search.field`; its accessible name stays
`set.search`), whole down to a 720 px window, and would end in an ellipsis rather than mid-letter.

The work panel's tabs beside the stage stay on one row at every width. Where the names do not all fit (a panel under
about 620 px with four or five tabs, under 420 px with three, under 780 px with a helper or a file open beside four or
more), only the open tab says its name and the others are their icons; each keeps its name for a screen reader and in its
tooltip. Only the open tab ever gives way: a helper's long task ends in an ellipsis, a fixed name is never cut.

## A delete that would lose files

When something would go that exists nowhere else, the second click deletes nothing: the row comes back with its × reading "Delete
it all?" and a line under it that names a few files. One line says all that the answer deletes:

- the files in its private folder ([which ones ask](chat-workspace.md#deleting-the-files-of-a-chat)), or that Faber could
  not read it, and that this cannot be undone;
- the changes and ignored files only its project copy has ([which](../product/git-workflow.md#copies-and-storage));
- both, for a new version of a chat that was moved to a project: it has a private folder and a copy.

That click answers for what the line said. Work that appeared meanwhile brings the row back once more with a line that says all
of it, and a click right after the first never answers the new question.

Files in a private folder add a Show files button under the line (the file manager, on the first of them); its words wrap in the
narrowest sidebar. When the keyboard's place went with the row it comes back on that button. The menu's Delete ends in the same
question. Escape, or the pointer leaving the list, keeps the conversation. Checks: `tests/ui/sidebar-exit.check.ts` (`made files`),
`tests/ui/contextmenu.check.ts` (`copy holds unsaved work`).

## Damaged conversations

An unreadable conversation stays in the sidebar as one quiet line, “This conversation could not be read.” Show the file reveals its preserved copy. Remove changes to “Remove the damaged copy?” and needs a separate activation; Escape or leaving the row cancels. A failed removal keeps the row. Both buttons remain visible and wrap within the sidebar, including its narrow-window overlay, without new motion. The original record stays untouched; dismissal lasts for the app run or until that record changes. Its unknown area falls back to Chat. It is absent from the homes’ pick-up lists and command search.

## Temporary Chat

In Chat, the quiet arrow beside New conversation is named Conversation options for accessibility and opens the existing Faber menu with New conversation and Temporary chat. Its localized name never contains the primary button’s full name, so name-based navigation finds only one New conversation button. The main button and Ctrl+N still start an ordinary chat. Projects and Catalog have no temporary entry. The menu uses the existing keyboard, Escape, focus return and reduced-motion behavior. Temporary chats have no sidebar row or search hit. Leaving for a new conversation, group or Projects calls the engine close command; opening another conversation uses the engine’s existing cleanup. A refused close leaves the conversation and draft visible with the usual error line.

## Row actions answer at once

Pin, archive, rename, delete, move to a project or a group, and create, rename or delete a group change the sidebar in the same frame as the click (`ui/optimistic.ts`). The change stays laid over every state read while the call is in flight, so a refresh cannot bring a deleted row back or flash the old title; if the engine refuses, the lists go back as they were and the usual error shows. Delete keeps its inline confirm, and a delete that would lose files puts the row back for [the third ask](#a-delete-that-would-lose-files). Stop reads "Stopping…" until the engine answers (`ui/stopping.ts`); Segmented and PickMenu show the pick first and revert on a failed save; the project Goals and Memory folds patch their lists locally and never blank them. Screen proof: `tests/ui/optimistic.check.ts`.
