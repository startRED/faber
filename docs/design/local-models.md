# Local models

A model file on the person's own PC can lead a conversation in Chat and in Projects (R622). It shows in the composer's
model list under "This PC", next to the subscriptions, and its settings are the page **Local models** in Settings.

## What runs

- **The model** runs in `llama-server`, from llama.cpp. Faber never downloads or bundles it: it takes the newest one LM
  Studio installed (`~/.lmstudio/extensions/backends`, the NVIDIA build first) or the file the person chooses. One server
  at a time, on `127.0.0.1`, at a free port, with a new random key per start. The key travels in the environment, so a list of
  processes does not show it (`engine-store/src/local_models.rs`).
- **The agent** is Claude Code's own program, unmodified, with the server's address and key in the environment of that
  one process. The token and the key are always set: with the address alone the CLI would send the person's sign-in there. The
  address skips the person's proxy, which would otherwise read the conversation, and every other provider their environment
  names is switched off for that process. It needs the program, not a Claude plan; without it the page says so and the model
  leaves the list.
- **When.** The server starts when a conversation on the model sends, and Faber hands the message over once the model is
  loaded: the program would ask again only every 36 seconds and give up after six minutes. The log says what it is doing: the line under the
  reply reads "Loading the model into memory…", then "Reading the conversation: 40%". After the idle minutes of its settings
  the process ends (asleep it would still hold almost 1 GB), as it does with Faber. Another model takes its place, never under a
  reply still being written. If it dies, the replies that waited fail at once and the page shows its last words.
- **When the choice is gone.** A conversation whose model was removed keeps it, and sending says so. It never becomes Auto,
  which would hand the message to a subscription.

## What the agent gets

A home PC reads slowly (about 50 tokens a second on an 8 GB card with a 34 GB mixture-of-experts model), so every
word before the person's own is time they wait. The agent starts with its own short instructions, seven tools (read,
write, edit, two searches, commands, web page), no personal plugins, hooks or connected servers, no effort and no
subagents. In Projects it also has Faber's checks and the helper tool. Permission cards, saved points, changes and the
undo work as with any other AI. `Tuning.local` (`engine-drivers/src/claude.rs`) is the one switch.

Faber asks it for no plan and no closing block, because it has no tool for the first and nothing teaches it the second: the
project's start card leaves that line out, *Keep going* tells it to end with one plain line instead, and a broken block it writes
anyway only leaves its answer. What
would wait for a plan goes to the person's card with the command in view, and runs in Full access; its last words are how its
work ends, unless Faber refused what it called done or the last checks failed. With no plan before it, an "Always allow" covers its
everyday work alone: a command that deletes, rewrites history, publishes or goes online, a file outside the folder, `.git`,
sign-ins and Faber's own data show their card each time, in Chat too (`risky_on_this_pc`, `engine/src/engine/plan.rs`). The command's
words decide; what a script it runs does is not looked into, and installing packages follows the "Always allow". With no block there is no "done" to hold against the project's checks, so
Faber's own run of them does not start when *Keep going* ends.

## Handing work to another AI

Only when a subscription is connected, and one piece at a time. Faber adds the person's own messages, word for word, to every
piece a local lead hands over, and tells the other AI to judge the piece by them (`with_request`, `engine-drivers/src/helper.rs`).
A refusal is a result: it goes back to the lead, and Faber neither rewords the piece nor tries it on another vendor. A request
hands over at most 12 pieces, because this lead costs nothing to run and what it hands over does. The helper is its only way
out: it cannot start or write to other conversations, and in a conversation another AI started it hands over nothing, because
the words there are not the person's.

It sees its own, shorter version of the helper tool (`local_tool`, `engine-drivers/src/helper.rs`), with a field the other leads do
not have: the AI the person asked for by name. That AI does the piece even when Faber would have picked a stronger one; without a name
Faber picks. The name counts only when the person's own messages have it, never inside a file name, so the model cannot name another
AI to take a refused piece to, and a name Faber does not know is answered with the ones it does. A small model fills the call in wrong ways that are
still plain (an AI's name where a helper's name goes), so `local_call` reads those as the new piece they ask for.

Faber's own jobs keep out too: no title, lesson or commit message is drafted by a subscription while a conversation answers on this
PC, and the memory search of a project's agents leaves it out. When Auto or the person picks an account again in the same
conversation, that account is told what was said meanwhile.

Auto, helpers, reviews, titles and every other automatic job never pick a local model: `Vendor::Local` is outside
`Vendor::ALL`, and `Core::vendors` leaves it out. Only `Core::choices`, what the person may pick, has it.

## The settings page

`ui/LocalModels.tsx`, one row per model with its file and its state. "Found on this PC" lists what LM Studio downloaded;
"Choose file…" takes any `.gguf`, the first part when it comes in parts. Adding a model reads the settings LM Studio kept for
that same file once (matched by publisher, repository and file name, wherever the file is) and never writes there.

| Shown first | Memory and speed | How it writes |
| :--- | :--- | :--- |
| Name, context size, thinking limit, idle minutes | Conversations at once, threads, batch, layers on the graphics card, experts on the processor, checkpoints, tokens guessed ahead (MTP), cache precision, any other `llama-server` option | Temperature, top P, top K, min P, repeat penalty |

- An empty field is the engine's own choice and reads "Automatic". Each field saves when it is left; a value the engine
  would refuse says so and the old one comes back. A change is used from the next message, which loads the model again.
- "Other llama-server options" refuses the address, the port, the key, the name and the file, because another address would open
  the model to the network, and the server's own tools, because they would run outside Faber's permissions.
- "Free the memory" ends the server now. Removing a model leaves its file on the disk. Neither works while it answers.
- Only the person reaches these commands (`Reach::Person`, `host/src/table.rs`). Faber's AI may open the page.

## Costs

Nothing until a local model is used: no process, no timer, one small file read when the app starts. In use, the server is
the model itself, outside Faber's 500 MB (R125): with the 34 GB model above, 12.2 GB of memory and 7.1 GB on the graphics card, given
back when it ends. Faber adds one task that reads its log.

## Limits

- The person's own Claude Code rules and hooks do not apply here; Faber's permissions do. In Full access projects the tool
  servers they connected still join, and get what the model sends them.
- Another AI at work in Faber can open this conversation through Faber's commands, as it can any other.
- Before opening a web page the program asks its maker whether the address is safe, sending the site's name alone.
- In Auto a second model of the maker's judges each action. Here there is none, so Accept edits runs and the reply says so.
- A reply whose model says nothing for 30 minutes, not even in its log, is stopped, and a summary after two hours.
- On macOS and Linux a crash of Faber can leave the server running.
- Claude Code's makers do not support other models behind it; an update can break it.
- The CLI's web search does not work through a local server. The agent opens pages by address.
- No pictures: the add-on file that reads them (`mmproj`) is not used.
- The first read of a long conversation takes minutes. Later messages reuse what was read.
