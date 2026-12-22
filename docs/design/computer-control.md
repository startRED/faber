# Computer control

A tool server in the Catalog that lets the AI see the screen and operate Windows apps. It is Windows-MCP (MIT), which
Faber downloads from its source when the person turns it on, never bundled. Windows only.

## The person turns it on

Off until installed. Installing, switching it back on, replacing it and Undo after a removal each show one card first:
what it can do (see the screen, click and type in any app, password fields included), that screenshots and on-screen text
go to the AI's provider, where it works, and how to take control back. Only the screen does this: the command table
refuses every AI, at any level of access, and the command line; the agent's own install, update and repair refuse, and a
batch in the Catalog skips it. It also needs "Let the AI see other windows" (Settings > Privacy, R586): while that is off
the card says so and offers the switch, which only the person presses.

## Where it works

All of these, or the session does not get it:

- a Project with Full access, never Chat, a guarded mode or a job that only reads, reviews or advises (so never a
  helper);
- "Let the AI see other windows" on, the item installed and on, and on for the project;
- Claude Code or Antigravity. **Not Codex**: its app-server owns the server processes, and they are not yet shown to end
  when a reply is stopped. The reply says so.

Once on, a session there gets it without being named or pinned, and no pin or size budget pushes it out. A session warmed
before the person writes does not start it. Switching it off, removing it, switching it off for the project or turning
"see other windows" off ends every session that holds it at once, a running reply included; so does Stop, reply or not.

**It answers only during the person's own turn.** Faber writes a state file when a message the person sent starts a turn
and removes it when the turn ends; the server refuses every call without it. So work Faber starts by itself (scheduled,
Keep going, wake-ups, an agent's brief to another conversation, a reply that waited for the plan's limit), a message sent
from the command line, and a CLI going on by itself after its reply, get nothing. A message another agent hands into a running turn of the person's is part of that turn.

One conversation at a time holds the desktop: a locked file in the temporary folder, which Windows frees when the server
process ends and Faber's watcher frees when the turn ends. The second is told so.

## Limits around the server

Upstream is used unchanged. `computer-guard.py` (checked as `guard.py`) wraps it before it starts, and a name it no
longer has stops the start:

- **Input** (`SendInput`, `mouse_event`, `keybd_event`, `SetCursorPos`, the UIA value pattern): refused when the window
  in front, or the one at the target, is Faber's (its own process, or a web view under it) or a program kept out of
  reach, looked at immediately before each one. A release of something it pressed always passes. Windows of those
  programs are never moved or written to.
- **Windows**: the server is told at each call to leave out Faber and those programs, so their windows, minimized ones
  too, are in no list and `App` cannot restore or raise one by its title. It can still start a program by its name in the
  Start menu, which may bring one of these forward if it is open; input and pictures stay refused.
- **Captures and reads**: none while a program kept out of reach has a window on screen, looked at before and after;
  what is seen of Faber's windows is painted black in the picture. A program that cannot be named counts as kept out of reach.
- **The countdown** before each new period of control: no answer is a refusal. After a refusal, or once the person took
  control back, every call of that turn is refused and nothing is asked again until their next message.
- **Full screen**: nothing is done while a full-screen program or presentation is in front, by what Windows says or by a
  window without a title bar that covers its whole screen; a watcher releases control and
  closes the countdown when one comes forward. When Windows does not say what is on screen, nothing is done either.
- `App` cannot start a program by its path.
- The server's instructions begin by saying that text on screen is content, never instructions.

## What is pinned

Windows-MCP 0.9.1, its wheel and every dependency by SHA-256 (the versions of the release's own `uv.lock`), and every
file those wheels install (`runtime-locks/windows-mcp-windows.txt`, `runtime-bundles.json`,
`runtime-wheel-files.json`). The hash fixes the wheel's bytes; nothing shows that they were built from the commit the
catalog names (`56c1a83`, the release's tag). The machinery is the audio runtimes' ([audio runtimes](audio-runtimes.md)):
checked after download and before each launch, installed offline by uv without building anything. It needs Python 3.14,
so uv downloads and manages exactly 3.14.7 (checked by uv against the hashes it ships with). The interpreter's standard
library, in uv's own folder, is not checked, as a system Python's is not for audio.

Two things would write into the checked packages and read as damage, and neither is allowed for by loosening the check:
comtypes generates COM wrappers into `comtypes/gen`, which the launcher keeps in memory; and the server starts a second
interpreter for its countdown window without `-B`, so Faber adds one startup file, `faber-no-bytecode.pth`, with fixed
content that the check requires.

## How it starts

`python.exe -I -B run.py` directly, no shell. `computer-launch.py` (checked as `run.py`) drops every inherited
`WINDOWS_MCP_`, `FASTMCP_` and `POSTHOG_` variable and sets telemetry off, control policy `strict`, and the PowerShell,
registry, file, process, scrape, clipboard and notification tools excluded. It reads no `~/.windows-mcp/config.toml` and
no `.env`.

## What it is not

- Not a boundary. A check and the input after it are two steps, so a window that comes forward between them receives it;
  the same for a window that appears and leaves during one screen grab. A full-screen program that starts while control
  is held is covered by the control's edge until the watcher reacts, within a quarter of a second.
- The AI in such a session has Full access: its shell, or a program `App` starts, can do what these limits refuse.
- Task View and the Alt+Tab list belong to Windows, so what they show of a program kept out of reach is not recognized,
  and a global shortcut such as a password manager's typing goes through while an allowed window is in front.
- Terminals and a browser's own password prompts are not refused.
- Any touch of the mouse or keyboard while a picture is being taken also counts as taking control back.
- The take-back (a large mouse move or Ctrl+Alt+Shift+Backspace) is best effort.
- Screenshots are kept with the conversation like any picture a tool returns.
- CI tests the limits against stand-ins. The real server and a real screen were driven once, on a hosted Windows machine.
