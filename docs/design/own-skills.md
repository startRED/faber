# Your own skills

A skill is a sheet of instructions an AI reads when the work matches it. From the [Catalog](catalog.md) the person writes
their own, change any catalog skill, and say how the AI uses each one, by hand or with an AI (R640). Skills kept in a
project's folder are [another page](project-skills.md).

## Create, change, go back

Create skill, at the top of the Catalog, offers four ways: say what the AI should learn and read the draft it writes, write
by hand, start from a catalog skill, or bring a folder that holds a `SKILL.md`. A search that finds nothing offers the first
one with the searched words in it.

Customize, on a catalog skill's page, opens the same editor on a version of the person's own; the original stays as it was.
Saving one of a skill that is not here yet installs its original first. The editor holds the name (only for a skill they wrote), when the AI should use it (counted against the
120 characters an AI has in view while choosing; past them, the field says it can be saved and shows the beginning the AI sees), the instructions, and the other text files. Over a catalog skill it opens on an empty field for the person's own lines, which the
AI reads first; the original, often in English, stays folded under it, as does when to use it behind the Catalog's own line.
"See and edit" opens the whole text, and it opens by itself when something changed inside the original. Six files or more stay
folded too. Opened whole, it shows the instructions as
they are written, as they read, or as what changed since the last save. Text not saved yet stays with the composer's unsent
text, so leaving the Catalog or closing Faber loses none. Save, Discard and Accept stay in the bar at the top. Nothing is
used before Save; conversations started after it get the new version.

Each save is a version. The ten newest are kept; an earlier one opens for reading and can be put back in use. "Go back to the
original" and "Delete this skill" say so with Undo, and "Deleted", under the Yours filter, brings either back for 30 days,
with the words that were not saved yet.
Customizing again after going back starts at the original, with the older versions still there to return to. When the original
changes, theirs stays in use and the item waits under "Needs you": Compare shows both side by side, equal
lines folded behind one button, a side without a part saying so. The question under it stays in sight: which one the AI should
use, theirs or the original, or both joined by an AI. The same page opens from the versions at any time.

## How the AI uses a skill

Three choices, on each row of Your extras, on the page, and for Always in its three places above the list: **AI chooses** (the default, [choosing](catalog-kits.md#how-the-ai-chooses)),
**Always**, and **Off**. A project can differ from the choice for every project; "In effect in" above the list shows and
changes one project's choices, and the page lists the projects that differ. At most three installed skills can be on Always
in any one place. A fourth is refused in words, never dropped in silence;
one switched off holds no place. One that comes back after its
place was taken is left to the AI to choose. A session whose AI does not get the
whole text at its start is told by name to load those before anything else; a helper has its own job and is not.
Plugins, tool servers and audio runtimes keep the on/off switch.

## What an AI can do

Ask an AI, on the skill's page and beside the editor, sends the skill and the request to the cheapest connected model able to write well, with no
tools, for at most three minutes. One request at a time; Stop ends it. The answer is a proposal: a line-by-line difference and
a sentence on what it did. Accept puts it in the editor and Save is still the person's. Instructions above 24 KB are changed in
a conversation instead.

In a conversation an agent can read any skill (`skill_read`) and leave a new one or a change (`skill_draft`). It waits in the
Catalog as "Written by an AI in …", at most 20 at a time, and no session is given a word of it before the person accepts and
saves. A new one opens under its name as text to read, a change as the lines that differ. Saving, restoring and changing how a skill is used are the person's alone (`person` reach), and the Catalog tool of a
conversation neither switches nor removes a skill the person wrote or customised, whatever trust it was given: a skill is an
instruction to every AI, so none may put one into force. A catalog skill nobody changed keeps the rules of any other extra.

## On the disk

Everything is under the tools folder: `own/skills.json` lists the skills and their versions, `own/<id>/<digest>/` holds each
version, `own/drafts.json` what agents left, and `modes.json` what differs by project. The choice for every project stays in
`selection.json`, which older versions read. A version's folder is never written again, because sessions share its files by
hard link; its content is its pin, checked like any catalog item's before launch. A list that cannot be read is said and never
written over, and gives no own skill to a session. While `modes.json` cannot be read every skill is off, since
one may be off somewhere. A version whose files were changed outside Faber is not delivered and starts no new version. Limits: 256 KB of instructions, 1 MB a file, 200 files.

`src/projects/tools/own.ts` puts these skills into the store the kits read, so indexing, delivery and naming need nothing of
their own. A skill the person wrote has an id that starts with `my-`; a version of a catalog skill keeps the catalog's id.

Reading a skill that is not installed downloads its checked files to a temporary folder and keeps the last one's text in
memory. No process, timer or background work is added; the editor and its reader leave the page with it.

Checks: `tests/node/projects/own_skills.test.ts`, `tests/node/engine/skills.test.ts`, `tests/node/line_diff.test.ts`,
`tests/ui/own-skills.check.ts`.
