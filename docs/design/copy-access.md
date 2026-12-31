# Access inside a separate copy

A project conversation's separate copy lies in Faber's own data folder (the Store), which every mode but Full access keeps
closed to the agent. This page says what a protected Claude Code or Codex session on Windows may still do in the copy it
is attached to. Antigravity has no such rule and works there in Full access alone. The modes themselves are in [permissions.md](permissions.md).

Editing and commands below are Claude Code's; [Codex](#codex) has a section of its own. The engine checks the attachment (`sandbox_folder`: the conversation, its branch and where the folder's links lead) before
each request below, and a mismatch refuses it.

## Codex

- The thread opens with the copy as its one writable folder and its `.git` read-only (`dataSandboxConfig`); the rest of the
  Store stays read-only, and the system enforces it, through links too. This needs a release whose Windows sandbox was
  checked (from 0.166.0), and a folder that verifies when the thread opens. Without either the copy stays read-only.
- A request that reaches Faber is judged as in any project when all it names lies in the copy, as written and as its links
  lead (`deniesDataWrite` with the copy, verified again at each request). `.git`, a sibling copy, a written way out by `..`
  or by a link, leave for a whole folder and a repeat outside the sandbox are refused with no card. Command text is best
  effort, as everywhere: a way out the shell builds as it runs (`Split-Path $PWD`) is stopped by the sandbox, and by the
  person's answer when Codex asks to run without it.
- Plan changes nothing: the copy is read-only and a request to change it is refused.
- What the mode asks about stays: Ask shows a card, Accept edits and Auto let the sandbox decide. `git status` and `git diff`
  work, since reading is open; a commit is Faber's to make.

## Editing files

- **The CLI's rules** (`store_edit_rules`): the file tools may change the copy and nothing else in the Store. A deny rule
  takes no exception and Claude Code reads the set `[^a]` as `[a]` (checked with 2.1.335), so the rules name, character by
  character, every other name beside the way to the copy. A name they miss lies outside the working folder: when the CLI
  asks about it, Faber's check refuses.
- **Faber's check** (`edits_own_copy`): a request that reaches Faber must name one file of the copy, as it is written and as
  its links lead. A stream, a name Windows would change, a home path (`~`) and a link that leads nowhere are refused. An
  approval is checked again when the person answers, since the folder can change while the card waits.
- The `.git` file that ties the copy to its repository stays closed. Faber's records and the person's "never touch" paths do too.
- What the mode asks about stays as in any project: Ask shows a card for each edit, Accept edits and Auto do not.
- A Claude Code helper works in its lead's copy under the same rules. Nobody answers its cards, so it edits only in the modes
  that do not ask, and it is offered no shell at all (`unheardHelper`), nor any writing tool when it only reads: a tool whose
  every call is refused only costs it turns. A reviewer reads the whole change, removed lines included, in a file Faber writes
  beside the logs of verify whenever its excerpt leaves something out.

## Running commands

- Approved commands run through MXC with a default-deny profile that grants the copy and reading the program folders on
  `PATH` (`program_folders`: none inside a repository, beside a secret or holding the person's data). Plan gets a read
  grant. Faber's own tools stay usable.
- A partial scan of up to 100,000 entries, a link or a nested Store refuses the command. This includes links made by
  dependency or build tools. The scan reads metadata on a bounded worker, and Stop can discard an approval while it runs.
  Commands that exceed the Windows launch budget are refused. MXC supplies temporary storage inside its own container.
- A kept path makes the first workspace child on its path read-only. If that child does not exist yet, the copy is
  read-only for the command. Secret paths are also denied inside their read-only workspace child.
- The source repository and other copies are outside the grant, unless such a program folder holds them. The shell cannot
  read the source Git configuration, which can hold credentials, so `git` does not work there: the attached copy's Git
  state comes from the conversation workspace action, a separate read-only host lookup.

Fake-process checks prove replacement and refusal, not OS enforcement; native qualification does.
