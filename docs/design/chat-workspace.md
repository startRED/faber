# Private Chat work

On Windows, default Chat work lives outside Faber's data folder. Startup recovers existing work by its recorded
directory identity before loading conversations; an ambiguous destination refuses startup without replacing either
folder. Reopening keeps the same files, and removing a chat removes its private work, after
[asking about it](#deleting-the-files-of-a-chat). A folder the person picked
remains theirs and is never removed with the conversation. On macOS and Linux, startup also moves private Chat
work to a sibling named by appending `-chat-work` to the resolved data-folder name. A separate
`chat-workspace-unix.json` record binds the work root by device and inode before
an atomic move that never replaces a destination. Reopening or recovering an interrupted move preserves the
same files, including after restoring the data directory; a missing or replaced recorded root, link,
damaged record or collision refuses startup.

Both data and work paths resolve system aliases such as `/var` before the sibling is chosen. The data folder
stays protected in every sandboxed mode; private Chat work needs no exception. Migration runs once per
startup, holds only a few directory handles temporarily, and starts no background process or timer.

## Deleting the files of a chat

The spreadsheet or site the AI made in a chat with no chosen folder exists only in that private folder, and nothing goes to the
Recycle Bin. So `remove` without `discard` answers `error.chat.hasFiles`, and deletes nothing, when the folder holds any
file but Faber's own (`.faber`) and the ones in `attachments` still as they were attached. The AI is told an attached file is at
`attachments/<name>`, so it fixes it in place or saves the new one beside it: the conversation keeps the size and time of what
Faber wrote there (`attached`: the person's files and [their group's](chat-groups.md)), and anything else asks. A new version
inherits them, and what was changed before it stays changed. In a record from before these marks only
a group's file equal to the group's original counts as untouched, and any other attachment asks: a version attached again, with
its own message, what the AI had changed.

A chat moved to a project keeps that folder and asks the same; a new version of it can have a project copy too, and
`error.copy.unsaved` then names these files as well (`Loss::made`), since one answer deletes both. The answer counts for what the
question said: it goes back as `shown`, and a place it did not speak of, or changes where it only spoke of ignored files, asks
again. A temporary chat never asks. The row asks in [its line](sidebar.md#a-delete-that-would-lose-files), with up to three names
and **Show files**: first what the answers showed as cards, then the rest, and last what tools install or cache (`.venv`,
`node_modules`). A folder that cannot be read asks too, without a name.

The folder is renamed to `<id>.removing` with the conversation and emptied on a thread of its own, because thousands of files
take seconds and the engine's lock would freeze every screen. While a program holds the folder it cannot be renamed: it is emptied
where it is, and an empty file of that name beside it says it is to go. A start finishes both kinds that a closed Faber left, but a
note never takes more than the person said yes to. It counts only while the conversation's record is gone from the disk: one that
is there again, even locked or damaged, keeps its folder and drops the note. And when a file in the folder was saved or put there
after the note, or its time cannot be read, the folder stays where it is and only the note goes.
Checks: `engine/tests/conversation_copy.rs`, `engine/tests/groups.rs`, `engine/tests/engine.rs` (`r107_private_chat_files`).

## When Faber refuses to start

A refused start never ends in silence. A system message box, in the language of Settings or else the system's, says that
Faber could not open and deleted nothing, names the folder, and says what to do. **Open the folder** shows it in the file
manager and brings the message back, because it holds the steps; **Close** ends Faber. The reasons on Windows:

| Reason | What happened | What the person is told to do |
| :--- | :--- | :--- |
| `leftover` | A work folder nothing recorded is in the place, as after deleting only the data folder | Move that folder away, or put the old data folder back |
| `missing` | The recorded work folder is gone | Put it back, or move `chat-workspace.json` away and start with an empty one |
| `copied` | The folders are not the recorded ones, as after restoring a backup | Move the work folder and the record away, then copy the files back |
| `damaged` | `chat-workspace.json` cannot be read | Put a backup of it back, or the same steps as `copied` |
| `link` | A link stands where Faber needs a real folder | Rename the link and put the real folder there |

Any other failure of the start, and every refusal on macOS and Linux, shows the data folder and the system's own words
(`other`). Faber moves, renames and adopts nothing by itself: the record names the folder the AI may write to, so choosing
another one is the person's step. `startup.log` in the data folder keeps one line with the reason and the name of the folder,
never its path, and nothing is written through a link. A hidden run opens no window: it says the same on its error stream.
Both end with exit code 1 and leave no crash record. While the message is open Faber holds neither the data folder nor its
place as the only open Faber, so the folder can be moved and opening Faber again is a new try.

## The window itself

A window opens at 1280x800 logical px, centred on the main screen. Where the work area (the screen less the taskbar) is
smaller, it opens that much smaller, 8 px a side left free, so nothing starts under the taskbar (`opening_size`,
`src-tauri/src/main.rs`; the minimum of 720x480 shrinks with it on a screen that cannot hold it). This is worked out for
common laptop sizes and scales and was not measured on a real laptop. Size and place are not remembered. Hidden test runs
stay 1280x800 offscreen.

If a running Faber cannot build its window again (a click on the tray icon, **Open Faber**, a second start), it tries once
more after a second. If that fails too, it writes one `window` line to `startup.log` and shows one system message, in the
language of Settings or else the system's: running work goes on; try again, or quit and reopen (`refusal.rs`). Clicks
made while that message is up add no second one.

This extends the existing Chat flow without a picker, setting or first-run step. The conversation
keeps its existing screen; see [conversation.md](conversation.md).
