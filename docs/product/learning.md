# Learning and memory

How Faber learns from use and what it keeps. The line, the card and the Memory list are drawn in
[design/lessons.md](../design/lessons.md); the Memory fold is in [design/projects.md](../design/projects.md#memory).

## Direction

Faber learns from use, in a way that stays visible and organized.

- What belongs to a project stays in that project. Global memory keeps only what holds 100% in every situation.
- A clear objective improvement becomes global by itself after it repeats in 3 or more projects, and it can be deleted.
  A personal preference becomes global only with the user's approval. When in doubt, Faber treats a lesson as a
  preference and asks.
- Everything sits in a visible list with one-click delete.
- Decisions, taste, plans, recipes and indexed notes (`.faber/notes/`) live in plain files in `.faber/`, readable by
  other tools and AIs (including Obsidian). Conversation history stays private inside Faber.

## The project's linked notes

`.faber/notes/` holds what the code does not say: how the parts depend on each other, the rules and values behind them, what
is planned. Faber keeps it going, so nobody has to remember a vault:

- **At the start** a new conversation is told the names of the notes, what each points to, and what the last conversations
  concluded. The names come from the repository, so only plain ones are shown; no sentence of a note goes on the card.
- **While working** `memory_search` says what a found note is connected to, in both directions.
- **At the end** Faber, and not the AI, compares the edited files with the notes that name them, and asks the conversation
  that made the change to correct what it left behind. A project with no notes gets its first map after real work.
- **On screen** the [project map](../design/project-map.md) ties each note to the parts and files it is about. Nobody keeps a second list.

A project that has its own documentation or vault keeps it: Faber points to it and starts no second one.

## What a project learns by itself (R607)

Faber keeps by itself what worked in a project and asks only when it must. The owner, 2026-12-03: what is a logical
improvement and stable in the long term goes in by itself; anything else is shown for the person to confirm, in words
that are easy to read.

**When.** A project request ends as done, after source edits, with a check Faber saw pass and none left failing, in a
conversation the person started (never a helper's, a temporary one or one a standing goal opened). Or the person
presses "Do it this way next time" on the newest finished answer. A request gets one question and one answer at most
one lesson, however many replies its wakes add.

**Who proposes.** One call to the cheapest connected model that can take a question in a session of its own (not
Antigravity yet: with nothing else connected the button says so), at low effort, with a bounded answer and 45 seconds. It
reads the person's messages of that request, the final answer, the checks Faber saw with how each ended, and the
lessons already listed. It answers with one lesson or none: a topic, when it applies (one line), how (at most four
lines), one sentence for the person, one example from this task, and what it claims about it (a fact, a way of working
or taste; the command or path that backs it; whether it changes what already happens, reaches beyond this project or
conflicts with an earlier lesson). A field it leaves out reads as the answer that asks.

**Who decides.** Faber's code, from its own records, never the model's word:

| The lesson | What happens |
| :--- | :--- |
| Names a command that is in its own steps and whose last run Faber saw exit clean, or a path that exists in the project; writes nothing else as code; holds no act that sends, publishes, deletes, installs or rewrites history; changes nothing in place; reaches only this project; conflicts with nothing; and the person's messages do not speak of that command or path | Kept with no question: one line, "Faber learned: …", with Undo |
| Taste, a change to what already happens, a reach beyond the project, the same moment as an earlier lesson, a second command beside the checked one, an outward act, nothing checked, or the person spoke about the very command | A card with the sentence, an example, what the AI will read and two buttons; in no session until the yes |
| Asked for with "Do it this way next time" | Kept on the person's word, unless it shares its moment with an earlier lesson or the model says it conflicts with one, which is a card |
| Carries something that looks like a key or a token, a link, an address or a program that reaches another computer, a sign-in file or a password, a wider permission (the makers' own switch names included), an instruction to skip a check, a place outside the project, or a character outside the five languages' letters | Refused whoever asks, with the reason in a sentence; the same holds for an edit in Memory and for a record read back from the file |
| Says what an earlier one said, kept or declined | Nothing: it is not kept twice and not asked twice |

The refusals are word and shape lists: a net that drops some harmless lessons and cannot catch every paraphrase. What
holds when it misses is that the person is always shown the steps the AI will read, under the line and on the card, can
undo or remove them, and that a lesson's text tells the AI it is reference and grants no permission.

**After.** Undo takes a lesson out of the next session. Asking the same thing again (a retry) takes back what Faber kept
by itself from the answer that was redone, and withdraws a card still waiting on it; a lesson the person said yes to
stays. A job that used a lesson and ended with its checks passing counts for it; two such jobs in a row that failed
turn it off and say so in Memory. A project lists at most 24, counting the ones that wait for a yes and the ones turned
off: at the limit nothing new is proposed, and when all 24 are in use Memory says which one is used least.

**Where it lives.** The record is in Faber's own data folder (`faber-trust/lessons.json`), never in the project, so no
agent can write it and a cloned repository cannot bring one. The lessons a person approved earlier in
`.faber/lessons.md` are untouched and still reach sessions through `memory_search`.

**How it reaches the AIs.** As the project's own skills ([design/project-skills.md](../design/project-skills.md), R606).
After a change to a lesson Faber writes one folder per topic, `.agents/skills/learned-<topic>/`, with the topic's
lessons in use, and records its hash as the only one approved for it; Claude Code, Codex and Antigravity get it from
their next start in that folder. Its text says it is reference and grants no permission. A topic left with no lesson in
use loses its folder, approval first. A lesson waiting for a yes is written nowhere.

- **When.** Undo, Turn off, Remove, an edit and a yes from the person are in the folder before the action answers, so
  the next session started is without them or with them. What Faber does by itself (keeping a lesson, taking one back
  on a retry, turning one off after two failures) follows on a worker at once; a session started in that instant, the
  retry's own turn included, has the folder as it was. A session open or kept warm goes on with what it started with.
- **Only Faber's text.** The folder is in the project, where an agent can write. What is in use for a lesson is always
  the text Faber wrote from the record: an earlier text put back does not load, and Turn on under Skills is refused for
  a lesson's skill, so nobody approves bytes found in the folder.
- **Whose a folder is.** Before it writes a text, Faber saves that text's hash on the topic's lessons, in the record
  outside the project (the newest six a lesson). A folder is Faber's to replace or remove only when its files hash to
  one of them. Nothing inside a file makes a folder Faber's, so no agent and no repository can hand Faber a folder to
  delete, or claim one as a lesson's.
- **Someone else's skill.** A skill of a lesson's name that the person turned on, their own or one the lessons of
  another person's Faber wrote and committed, is theirs: Faber does not write over it, remove it or take its approval
  away, whatever happens to the lesson, a declined card included. The lesson then reaches no session and its row in
  Memory says so. While a lesson of that topic is on the list, in use or off, Turn on under Skills is refused for that
  name, so a skill of theirs that changed is turned on again only after the lesson is removed. Lessons are not shared
  between people yet.
- **The approval goes with the record.** A change that alters what a topic's skill says (Undo, Turn off, Remove, an
  edit, a yes, a retry's take-back, two failures) takes the approval Faber gave the old text away in the same step
  that saves the record. The folder follows; if Faber closes in between, the next run loads nothing of it.
- **When it cannot be put right.** A folder changed outside Faber, a write or a removal that failed: the skill has no
  approval and keeps its files, it is in no session, and Memory says on each of its lessons that the AIs are not
  getting it and what to do (remove it under Skills, then turn the lesson on). The order makes it so: the approval goes
  first, then the folder Faber wrote, then the new text is written and approved.
- **A record that cannot be read.** Nothing is learned or changed, Memory says so, and Turn on is refused for every
  lessons' name. The lessons' skills in use lose their approval at the project's next finished request; until then the
  sessions get the last text Faber wrote. A record that is missing is an empty one: skills Faber wrote earlier stay as
  they are, under Skills, where the person can turn them off or remove them.
- **Off under Skills.** Turning a lesson's skill off, or removing it, under Skills turns the topic's lessons off first
  (if that cannot be saved, nothing changes and the person is told). The folder Faber wrote then goes, as it does when
  the lessons are turned off in Memory, and nothing writes it again until the person turns a lesson on in the list
  that shows its text.
- **Checked again.** Once a run, at the first finished request of a project, the folder is put right by the record: a
  change whose write was lost when Faber closed is written then, and a lesson a newer Faber's rules no longer pass is
  turned off and listed as off.
- A conversation that works in a separate copy of the project gets the lesson once the folder is committed, like any
  other project skill, and only while the committed text is the newest Faber wrote; nothing commits it for the person.
- Each topic adds its name and one line of at most 300 characters to the list every session reads. Many topics can pass
  the project's target for that list (6,000 characters), which the Skills list then says; nothing is turned off.
- That a tool opened a lesson is read from what its session reports (the skill's name in a tool call). A tool that
  loads a skill without reporting it leaves the lesson uncounted, so two failures cannot turn it off. No real tool was
  run for this work.

**Cost.** One cheap call for a request that qualifies, none for the others. The call is one short auxiliary session of
that maker's tool, as a title's is, stopped when it answers or after 45 seconds; nothing stays running, and there is no
timer or watcher. The list is read when a request ends and when Memory opens. A change to a lesson, and the check once a
run, read the project's skill folders (the bounded read of the Skills list), once and once more for each topic whose
text changed, and write one small file for each of those, off the engine's lock; a text not written before also saves
the record once, with its hash. What stays in memory is one lock, one
counter and the ids of the projects checked in this run.

**Not built.** Lessons shared by every project, sharing between people, lessons from Chat, runs that spend quota about
to expire, and any tie to what Auto learns about models (its own record, `auto-learned.json`).
