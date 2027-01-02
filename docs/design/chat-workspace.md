# Private Chat work

On Windows, default Chat work lives outside Faber's data folder. Startup recovers existing work by its recorded
directory identity before loading conversations; an ambiguous destination refuses startup without replacing either
folder. Reopening keeps the same files, and removing a chat removes its private work. A folder the person picked
remains theirs and is never removed with the conversation, also when it is a private one: a private folder that a
project or another chat works in, or in a folder inside it, stays, and so does one while Faber cannot tell. Before a deletion is
answered, the chat's folder and what was attached are renamed to `.faber-gone-<id>-<random>`; from there they go in the
background, and the next start finishes what was left. While something in a folder is in use the rename is refused: what can go
is deleted at its place before the answer, and the rest stays for good. Nothing at the old place is touched after the answer.
On macOS and Linux, startup also moves private Chat
work to a sibling named by appending `-chat-work` to the resolved data-folder name. A separate
`chat-workspace-unix.json` record binds the work root by device and inode before
an atomic move that never replaces a destination. Reopening or recovering an interrupted move preserves the
same files, including after restoring the data directory; a missing or replaced recorded root, link,
damaged record or collision refuses startup.

Both data and work paths resolve system aliases such as `/var` before the sibling is chosen. The data folder
stays protected in every sandboxed mode; private Chat work needs no exception. Migration runs once per
startup, holds only a few directory handles temporarily, and starts no background process or timer.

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
| `running` | Another Faber, such as an older one, has the data open ([why](../dev/windows-installer.md#20-and-this-faber-at-once)) | Close it completely, from its icon next to the clock when its window is not seen, or restart the computer when there is none; there is no folder to open |
| `closing` | An older Faber gave its place back and is still saving | Nothing: this one opens by itself. The message comes after a second and a half |

Any other failure of the start, and every refusal on macOS and Linux, shows the data folder and the system's own words
(`other`). Faber moves, renames and adopts nothing by itself: the record names the folder the AI may write to, so choosing
another one is the person's step. `startup.log` in the data folder keeps one line with the reason and the name of the folder,
never its path, and nothing is written through a link. A hidden run opens no window: it says the same on its error stream.
Both end with exit code 1 and leave no crash record. While the message is open Faber holds neither the data folder nor its
place as the only open Faber, so the folder can be moved and opening Faber again is a new try.

## The window itself

A window opens at 1280x800 logical px, centred on the main screen. Where the work area (the screen less the taskbar) is
smaller, it opens that much smaller, 8 px a side left free, so nothing starts under the taskbar (`openingSize`,
`src/desktop/rules.ts`; the minimum of 720x480 shrinks with it on a screen that cannot hold it). This is worked out for
common laptop sizes and scales and was not measured on a real laptop. Size and place are not remembered. Hidden test runs
stay 1280x800 offscreen.

If a running Faber cannot build its window again (a click on the tray icon, **Open Faber**, a second start), it tries once
more after a second. If that fails too, it writes one `window` line to `startup.log` and shows one system message, in the
language of Settings or else the system's: running work goes on; try again, or quit and reopen (`src/desktop/window.ts`). Clicks
made while that message is up add no second one.

This extends the existing Chat flow without a picker, setting or first-run step. The conversation
keeps its existing screen; see [conversation.md](conversation.md).
