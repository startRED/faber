# The Terminal tab

A tab of a project conversation's work panel, between Changes and Activity (and after the [PR tab](pr-tab.md) when the
conversation follows a pull request). It is the person's own place to see what ran and, in the second half, to type.
See [running](running.md) for the tab row and [layout](layout.md) for widths. Boards: `5-16-terminal-no-painel`.

## Read-only half: "What ran here"

- Left, the label "What ran here" and one row per run the conversation has, each with its state in words and a mark (a dot,
  a check, a cross, or the terminal drawing for the AI's commands): the dev server (named by its confirmed command,
  for example `npm run dev`), "Checks" (Faber's newest run of the project's fast checks on a reply that checked something, with how long ago it
  ended) and "AI commands" (the commands the conversation's agent runs, with their count and how the last ended). A run
  that never happened has no row; with none, the list says so and the right side is an empty state: the terminal drawing, one
  line on what shows up there and the button that opens the person's shell, which is then only there and not in the list.
- A shell that cannot start says why beside that button, in the empty state or in the list, and the button tries again.
- Right, the chosen run: its name, "Running since 14:02" for the server, a lock and "Only shows what it printed", and its output
  as plain text (at most the last 20 lines and 8 KB, as the engine keeps them; never HTML). The server has "Stop server"
  and, once it printed a local address, "Open preview", which opens that address in the Browser tab. Checks show the
  count that passed and the first lines of each failure; the AI's commands show their command, state, Stop where the
  AI supports it, and their lines. The top says the state now, the older failure stays in the history of the replies.
- Everything is composed from what Faber already keeps: `run_app_status` and `run_app_output` (the person's dev
  server), the `checks` of the replies, and the conversation's background commands. It adds one read command,
  `run_app_output` (person reach), which returns the server's last lines while it runs and after it ended, its start
  time and its command; the engine keeps the same bounded tail it already kept for its notice.
- "Open terminal" in a project's menu and the palette's "Open the project's terminal…" start the person's terminal, or bring back the one still open. The palette offers it while a project conversation is on screen; it opens the column on this tab.
- Cost: nothing resident while the tab is closed. Open, one read of the server every 2 seconds while the window is shown
  (the same `everyWhileShown` timer the other panes use), a few dozen DOM nodes; closing the tab releases them.
- Keyboard and screen reader: the tab is part of the dock's tab row (arrows, Home, End). Each run is a button whose
  name is "name, state" and whose `aria-current` marks the chosen one. The output is a focusable log with no live
  region, so a server that prints all the time does not talk over the person.

## Interactive half: "Your terminal"

Command contract. Every command below is `Screen` reach (R499): only the window's own screen sends them. They are
not in the command line's help or in the AI's `faber` tool, so the AI cannot start a terminal, type into one, read one
or find them; terminal output never enters a model's context by itself. The AI's own commands stay what they are
today, shown read-only in the list.

| Command | Arguments | Answer |
| --- | --- | --- |
| `terminal_open` | `conversation_id`, `cols`, `rows` | the terminal of that conversation (one per conversation): its shell, its folder, and the replay of what it printed so far. Opens it if there is none. |
| `terminal_write` | `conversation_id`, `data` (text typed or pasted, at most 64 KiB) | nothing |
| `terminal_resize` | `conversation_id`, `cols`, `rows` (clamped to 2..500 by 1..200) | nothing |
| `terminal_detach` | `conversation_id` | nothing; the screen stopped showing the terminal, the shell goes on and what it prints only fills the replay |
| `terminal_close` | `conversation_id` | nothing; the whole process tree has ended when it returns |
| `terminal_status` | `conversation_id` | whether that conversation has an open terminal, for the tab's mark |

Events, to the screen only: `terminal` (`conversationId`, `data`: what the shell printed since the last one,
coalesced to at most one event per frame) and `terminalExit` (`conversationId`, `code`). They go to the window's own
channel and skip the broadcast the command line and the tray rules listen to.

Rules:

- The engine side owns a pseudo-terminal (ConPTY on Windows, a Unix pty elsewhere) behind a small seam the tests
  replace with a fake. The shell executable is started directly, never through a command line built from input:
  PowerShell 7 when installed, else Windows PowerShell; on macOS and Linux the person's `$SHELL`. The setting
  "Shell" in Settings > Terminal picks one of a fixed list, never a free path.
- The folder is the conversation's own copy or the project folder. A conversation without a project has no terminal.
- It dies with its conversation (deleted, project removed), with Faber (Quit, and the job object that holds every
  process Faber starts on Windows), and "Close terminal" ends the whole tree and waits for it.
- Leaving the tab only drops the screen's emulator; the shell goes on, so a command the person started is not lost, and
  coming back replays what it printed (at most 256 KiB, query sequences removed). The tab shows a mark while one is open.
- Output is untrusted: the emulator ignores title queries and clipboard-write sequences, and the engine strips the
  sequences that make an emulator answer into the shell from the replay.
- The emulator (`@xterm/xterm` and its fit addon, no WebGL) is a lazy chunk loaded when the person opens the
  interactive terminal and fully disposed on close or failed startup. The desktop check opens and
  closes it ten times with 400 printed lines and, after each close, asks that no shell is left and that the page's nodes,
  listeners and live memory are back where they were. It reads the memory of the app's whole tree once, 70 seconds after the start:
  Chromium first gives freed pages back to Windows after a minute, and later readings still swing by up to 17 MB. Scrollback is capped (setting, default 5,000 lines), output is
  written once per frame, resize is debounced, the terminal redraws when the window gets focus. Colours and font come
  from Faber's tokens in every look.
- Keyboard: a terminal swallows Tab. Ctrl+Tab leaves it forward and Ctrl+Shift+Tab backward, announced in the
  terminal's description. The first draft said Escape then Tab, but Escape clears the line PowerShell's PSReadLine is
  editing, so it could not be the exit. Ctrl+Shift+C and Ctrl+Shift+V copy and paste, and Ctrl+C copies when text is
  selected (otherwise it interrupts, as in Windows Terminal; also in a Faber an update opened again, which Windows starts with Ctrl+C off). A paste is plain text with every escape character removed.
- The shell inherits Faber's environment minus `FABER_*` and a Claude Code session's marks. Colours come from the look's
  tokens, a different set of sixteen ANSI colours for light and dark.
- Settings > Terminal: Shell (a fixed list), Text size (10 to 24) and Scrollback (1,000, 5,000, 10,000, 20,000).
- A write never holds the registry: each terminal has its own input handle, so a shell that is not reading (a paste into
  `sleep 100`) blocks only more writes, never close, open, a deleted conversation or Quit. Output waits in a bounded queue
  (about 64 reads), so a shell that floods makes the shell wait, as on any terminal; the screen keeps at most about 1 MiB
  of output it has not drawn (a hidden window draws nothing) and drops the oldest, which the replay still holds.
- The replay also drops the one-character forms of the controls (U+0080 to U+009F) that the emulator reads like ESC [, ESC ]
  and ESC P. A link in the output opens only if it is http or https, through Faber's own link command; the main window
  denies any window a page asks for.
- The conversation's copy is never swept while its terminal is open. A terminal that was being opened while its conversation
  was deleted ends at once, and a project's terminals end only after its removal is saved. Text size and scrollback are
  the person's alone, like the shell.
- The process tree is held in a job object on Windows (a process group elsewhere), so it ends with Faber. On Windows the
  waiter drops the pseudo-console only after the shell exited while the reader keeps draining, which avoids the
  ClosePseudoConsole hang.
- What holds today, read in `portable-pty` 0.9.0. Windows: the shell starts with no inherited handles (`bInheritHandles`
  is false) and is put into the job right after it starts; a program the shell started in that first instant, before the
  job holds it, is not in the job (the crate offers no suspended start). Unix: the shell is a session leader started with
  every descriptor of Faber closed on exec; there is no job object, so if Faber is killed the pty closes and the shell
  gets SIGHUP, but a program that ignores it or left the session (`nohup`, `setsid`) keeps running. No new mechanism is
  added for either.
