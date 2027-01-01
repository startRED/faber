# Local models

A model file on the person's own PC can lead a conversation in Chat and in Projects (R622). It shows in the composer's
model list under "This PC", next to the subscriptions, and its settings are the page **Local models** in Settings.

## What runs

- **The model** runs in `llama-server`, from llama.cpp. Faber never bundles it. It takes, in this order, the file the person
  chose, the one Faber installed when they asked (below), or the newest one LM Studio installed
  (`~/.lmstudio/extensions/backends`, the NVIDIA build first). One server at a time, on `127.0.0.1`, at a free port, with a new
  random key per start. The key travels in the environment, so a list of processes does not show it
  (`src/store/local_models.ts`).
- **A `.basalt` file** runs in [Basalt](https://github.com/jesdga95/basalt) instead (R641), an engine for NVIDIA cards of the RTX 50
  series that speaks the same API and reads no other format. The person brings it and points at `basalt.exe` with the same "Choose
  file…" as the other engine; each keeps the files it reads. One server at a time counts for both. It takes its key from a file only:
  Faber writes one in its data folder and deletes it once the program listens (`src/store/local_models/basalt.ts`, `launch` in
  `src/engine/local/server.ts`). These files do not join the list by themselves.
- **The agent** is Claude Code's own program, unmodified, with the server's address and key in the environment of that
  one process. The token and the key are always set: with the address alone the CLI would send the person's sign-in there. The
  address skips the person's proxy, which would otherwise read the conversation, and every other provider their environment
  names is switched off for that process. It needs the program, not a Claude plan; without it the page says so and the model
  leaves the list.
- **When.** The server runs below normal priority, since it keeps every core busy for minutes and the screen and the person's own
  programs come first; once the model is loaded, each of its processes is put there again, because Basalt starts the one that
  does the work at normal priority. It starts when a conversation on the model sends, and Faber hands the message over once the model is
  loaded: the program would ask again only every 36 seconds and give up after six minutes. The log says what it is doing: the line under the
  reply reads "Loading the model into memory…", then "Reading the conversation: 40% · 350 tokens/s". After the idle minutes of its settings
  the process ends (asleep it would still hold almost 1 GB), as it does with Faber, and within two minutes when nobody is asking it
  and a game or another full-screen app is in front, which needs the card and the memory more. It begins to load while the person types in a conversation it answered last, since that
  takes one to two minutes: never with a game in front or another model loaded, and it goes after five minutes without a message
  (`loadAhead`). Another model takes its place, never under a
  reply still being written. Basalt measures the free memory only as it loads: when others take it later, it refuses every
  request. Faber then has it let go of the model, and the next request of the same reply loads one that fits, slower when less of it is in
  memory (`resize`, `src/engine/local/server.ts`); when even that finds no room, or the card has none, the reply says so (`reason.fail.memory`), as when none is free at its start (`error.localModel.memory`). If it dies, the replies that waited fail at once and the page shows its last words.
- **When the choice is gone.** A conversation whose model was removed keeps it, and sending says so. It never becomes Auto,
  which would hand the message to a subscription.

## What the agent gets

A home PC reads slowly (about 50 tokens a second on an 8 GB card with a 34 GB mixture-of-experts model), so every
word before the person's own is time they wait. The agent starts with its own short instructions, seven tools (read,
write, edit, two searches, commands, web page), no personal plugins, hooks or connected servers, the effort chosen for the conversation, the person's instructions
for it ([Instructions](instructions.md)) and no subagents. In Projects it also has Faber's checks and the helper tool. Permission cards, saved points, changes and the
undo work as with any other AI. `Tuning.local` (`src/drivers/claude.ts`) is the one switch.

Faber asks it for no plan and no closing block, because it has no tool for the first and nothing teaches it the second: the
project's start card leaves that line out, *Keep going* tells it to end with one plain line instead, and a broken block it writes
anyway only leaves its answer. What
would wait for a plan goes to the person's card with the command in view, and runs in Full access; its last words are how its
work ends, unless Faber refused what it called done or the last checks failed. With no plan before it, an "Always allow" covers its
everyday work alone: a command that deletes, rewrites history, publishes or goes online, a file outside the folder, `.git`,
sign-ins and Faber's own data show their card each time, in Chat too (`riskyOnThisPc`, `src/engine/approvals/boundary.ts`). The command's
words decide; what a script it runs does is not looked into, and installing packages follows the "Always allow". With no block there is no "done" to hold against the project's checks, so
Faber's own run of them does not start when *Keep going* ends.

**Its context is shared out for a home PC** (`Room`, `src/store/local_models.ts`). Claude Code keeps room for its longest
answer (20,000 tokens at most) and 13,000 tokens more, numbers made for windows of 200K. A 64K context was summed up at 32K, and with
32K nothing was left. A summary takes five to eight minutes here, and files of up to 25,000 tokens filled the rest again after each
one, until the program gave up ("Autocompact is thrashing"). Faber limits the answer to a sixth of the context and what a file or a
tool brings at once to an eighth: a longer file comes in pages. The summary now comes at 42K of 64K, 19K of 32K and 98K of 128K. When it still
gives up, the line under the reply says to send "continue", which goes on from the last summary (`reason.fail.refilled`).

## Handing work to another AI

Only when a subscription is connected, and one piece at a time. Faber adds the person's own messages, word for word, to every
piece a local lead hands over, and tells the other AI to judge the piece by them (`with_request`, `src/drivers/helper.ts`).
The person can turn that off for each model ("Send your request too", on by default): the other AI then gets the
brief alone and is told that a model on this PC wrote it and that the person's messages were left out (`without_request`). It
counts from the next piece on, and only the person can change it. When the choice cannot be read, the piece is refused. A model
taken off the list and added again starts with it on, as with its other settings. The rest of this section stays the same either way.
A refusal is a result: it goes back to the lead, and Faber neither rewords the piece nor tries it on another vendor. A request
hands over at most 12 pieces, because this lead costs nothing to run and what it hands over does. The helper is its only way
out: it cannot start or write to other conversations, and in a conversation another AI started it hands over nothing, because
the words there are not the person's.

It sees its own, shorter version of the helper tool (`local_tool`, `src/drivers/helper.ts`), with a field the other leads do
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

`ui/LocalModels.tsx`. The model at work (loaded, being tested or stopped by itself) has a panel: what it is doing, how fast it writes and
reads (the test's speeds until it does), what it uses of the PC, and in one line its effort, the size of its conversation, how many
instructions it follows and its file's size. The others are one line each. "Settings" opens the page of one model; the way back returns
to its button. At the foot, a quiet table has the folder, the programs and the models taken off the list; the programs unfold
from "Change", and by themselves while the one a model needs is missing.

**Models join the list by themselves** (R625). When Faber opens and when the page is shown, it looks in LM Studio's folder, in
its own and in the one the person chose for downloads, reads the first bytes of each new file
(`src/store/local_models/gguf.ts`) and leaves out what cannot lead a conversation: a model that turns text into numbers, an
add-on, one made for less than 16K tokens. A model the person takes off the list stays off and waits at the foot with "Put it back".
"Bring a model file" takes any `.gguf`, the first part when it comes in parts.

**Its settings come ready.** The ones LM Studio kept for that same file win (matched by publisher, repository and file name,
wherever the file is; read once, never written). Without them (`LocalModel::suited`): 64K tokens of context for a mixture of
experts or a card with 16 GB, 32K for the others, never past what the model was made for; the cache at `q8_0`, half the memory of
`f16`; and three tokens guessed ahead when the model has the heads for it.

**Effort** (R648) is how hard new conversations start thinking; the model menu changes it in one conversation. The levels are the
model's own: low, high and extra high for a `.basalt` file; for a `.gguf` one, what its engine says the model tells apart (`/props`,
asked once it is loaded and kept with its settings), so the page says they show up after the first load. It goes with each request,
so the model does not load again. A conversation that asks for a level the model does not have uses the model's own.

**Conversation size** is speed (32K tokens), balanced (64K) or long conversations (128K). It only changes the context, which is what costs
memory and time. **Free the memory** is after how many minutes without a message, or never.

**Instructions it follows** has every instruction with a switch for this model, and "New" opens the editor with it ticked.

**Send your request too** is for when it asks another AI for help (see "Handing work to another AI").

**Advanced** is three folds that say what was set without opening: *Memory and speed* (the context as a number, thinking limit,
conversations at once, threads, batch, layers on the graphics card, experts on the processor, checkpoints, tokens guessed ahead (MTP), the
expert cache, cache precision), *Choice of words* (temperature, top P, top K, min P, repeat penalty) and *Other options* of the engine.
For a `.basalt` file the ones its engine decides alone are left out.

**Test** (`src/engine/local/trial.ts`) answers "is it any good here?" in two to four minutes. It loads the model as it is set,
reads about 2,000 tokens of made-up code and writes 200. A shorter round goes first and does not count: it also brings the file into
memory. Then it asks the model to read a file with a tool and answer from it; the file does not exist, Faber plays its part. For a
mixture of experts it loads it once more with the experts in normal memory and a cache of the ones in use on the card
(`--cpu-moe --moe-cache-fit`), and keeps that only when one step of an agent (2,000 tokens read, 500 written) takes at least 10%
less. When other programs hold the memory nothing changes. Any other model that does not load is tried with half the context, down to 16K, and then without guessing ahead: some files say they can
and come without the part that does it. Nothing else of the person's settings changes, and a
test that ends without a result changes nothing. While it runs, messages to a local model say so instead of taking its place; it
does not start under a reply, and "Stop the test" ends it at once.

The verdict is in the person's terms: up to 40 seconds a step it runs well, up to 2 minutes it works with waits, past that it is too
slow to work with files. A model that missed the tools twice is said to be better for talking. A changed setting takes the
verdict away, because it was measured with others.

- An empty field is the engine's own choice and reads "Automatic". Each field saves when it is left; a value the engine
  would refuse says so and the old one comes back. A change is used from the next message, which loads the model again.
- "Other options of the engine" takes for Basalt a fixed list of words about speed and memory, and for `llama-server` refuses the address, the port, the key, the name and the file, because another address would open
  the model to the network, and the server's own tools, because they would run outside Faber's permissions.
- "Free the memory" ends the server now. Removing a model leaves its file on the disk. Neither works while it answers.

## Its speed and what it uses

- **In the conversation.** While the model of the open conversation is loaded, the top bar has a quiet reading beside the Context
  meter, drawn like it: "Loading…", "Reading 40%", then how fast it writes ("15 tokens/s"), which stays between two steps. A click
  opens the panel: how fast it reads and writes, what it uses of the PC, and "Free the memory".
- **On the settings page** the row of the loaded model has the same figures (`LocalUseFigures`, `ui/LocalUse.tsx`), also during a test.
- **The speeds** are the engine's own, from its log: the last three seconds while it writes, and the whole step when one ends
  (`speed_of`, `src/engine/local.ts`). A step under 128 tokens read or 16 written says nothing about speed and is left out.
- **The use** is the model's alone, never the whole PC's: its share of the processor and of the graphics card, and its part of the
  memory of each (`src/engine/local/usage.ts`). The card's numbers are Windows' own counters for one program
  (`card_use`, `winproc/src/gpu.rs`), so any maker's card has them; other systems show the
  processor and the memory. Memory is all the engine holds there, shared
  pages too (`heldBytes`): the part of the model the card reads from memory, and the model's file, which Windows can take back.
  Windows may trim that count while the card's part stays, so the larger of the two is shown (`CardUse.shared`).
- **Its cost** is paid only while somebody looks: the figures ask every 2 seconds while they are on the screen of a shown window, and
  each answer watches for half a second. Closed, there is no timer and no reading.

## Downloads

Nothing is asked of any site before the person presses a button, no account is used, and only the words they typed go out.

- **Search** (`src/store/local_models/hub.ts`) asks Hugging Face for GGUF models, or reads the link or `owner/name` typed;
  with nothing typed, the popular ones. A model behind a form is left out, because it needs the person's account there.
- **Versions.** Each says whether it fits well, tightly or not at all. A mixture of experts may have most of itself in normal memory
  (well up to the card plus half of it); any other model has to fit in the card with 3 GB to spare. A table the engine leaves
  on the disk (`per_layer_token_embd`, half of some models) does not count; the last part's own header says it is one. Faber
  marks the largest version that fits well, or else the smallest that still answers well.
- **The download** (`src/engine/local/fetch.ts`) runs one at a time and in order. What came waits as `.<digest>.part`; a lost
  connection tries again five times, a pause or a restart goes on from the same byte (after a restart it waits for "Continue"). An
  update of Faber by itself waits for it, as it does for a test. A file takes its name only when its SHA-256 is the one the site
  announced, and all the parts take theirs together. When the site changed the files meanwhile, it starts again. A part already on this disk is
  hashed and linked instead of downloaded: the smaller versions of some models share one of 11 GB. The person's own files are only
  read. It refuses to start
  without 1 GB to spare, and never writes over another file of the same name.
- **Where.** `local-models` in Faber's data folder, or the folder the person picks; models already downloaded stay where they are.
- **The engine** (`src/store/local_models/pc.ts`): one build of llama.cpp, fixed with the digest of each file, from its own
  releases on GitHub: the CUDA one (666 MB) for an NVIDIA card with driver 580 or newer, the Vulkan one (31 MB) for any other PC with
  Windows. It goes to `faber-trust/local-engine` in Faber's data folder, among the records no agent may write to in any mode, because
  what is there runs without a card. A model downloaded on a PC without an engine brings it along. When a
  new Faber fixes a newer build the page offers "Update"; nothing changes by itself. Other systems choose the file.
- Only the person reaches these commands (`Person` reach, `src/contract/commands.ts`). Faber's AI may open the page.

## Costs

Nothing until one is used. When the app starts it reads one small file, the names in the model
folders and the first bytes of files it has not seen. A download is one task and about 1 MB while it runs. In use, the server is
the model itself, outside Faber's 625 MB (R630): with the 34 GB model above, 12.2 GB of memory and 7.1 GB on the graphics card.

## Limits

- The person's own Claude Code rules and hooks do not apply here; Faber's permissions do. In Full access projects a tool
  server they connected joins [once named](local-speed.md), and gets what the model sends it.
- Another AI at work in Faber can open this conversation through Faber's commands, as it can any other.
- Before opening a web page the program asks its maker whether the address is safe, sending the site's name alone.
- In Auto a second model of the maker's judges each action. Here is none, so Accept edits runs and the reply says so.
- A reply whose model says nothing for 30 minutes, not even in its log, is stopped, and a summary after two hours.
- On macOS and Linux a crash of Faber can leave the server running.
- Claude Code's makers do not support other models in it; an update can break it.
- The CLI's web search does not work through a local server. The agent opens pages by address.
- Pictures: a `.basalt` file that holds the part that reads them (`vision/mmproj`) starts with `--vision dynamic`, which keeps
  nothing on the card between pictures and about 0.9 GB of memory; `--vision off` in the other options turns it off. For a GGUF file
  the add-on (`mmproj`) is not used. A model that cannot read a picture is told one was left out. A conversation whose
  request the engine refused starts a new session at the next message, with the words said so far.
- With 16K of context there is room to talk, hardly to work with files: the instructions and the tools take 6K of it.
- The first read of a long conversation takes minutes. Later messages reuse what was read.
