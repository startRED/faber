# A project's own skills

A skill is a folder with a `SKILL.md`: a name, one line that says when to load it, and the text. The three AIs read the
same format, so a skill kept in the project is one memory for all of them. This page says where a project's skills live,
which of them a session gets, and what Faber could not confirm. The catalog's skills are [another page](catalog.md).

## The rule

A skill in the project's `.agents/skills/<name>/` reaches every Projects session of Claude Code, Codex and Antigravity
when it is **in use**. A skill is in use while its files are exactly the ones Faber recorded: Faber wrote it, or the
person turned it on in Memory. One that came with the repository, or changed outside Faber since, is listed as not in use
and stays out of every session Faber starts in the project until the person turns it on. That is the rule that already
protects a project's own setup (R598): what a repository brings is the repository's word, not the person's.

`.agents/skills/` is the one folder the makers agree on: Codex and Antigravity read it themselves and Claude Code gets it
from Faber. Faber records nothing about `.claude/skills/`: Claude Code reads it itself, only when the session loads the
project's own settings (once the person trusted them;
`engine-projects/src/project_settings.rs`). A skill found there is then not copied a second time.

## What each tool gets

What a Projects session received before this rule, from the makers' own pages (read 2026-12-03) and Faber's launch code:

| Tool | `.agents/skills/` of the project | `.claude/skills/` of the project |
|---|---|---|
| Claude Code | Nothing: it never reads that folder. | Nothing under the person's own settings only (`--setting-sources user`). |
| Codex | Everything, with no question asked: it scans the working folder and each parent up to the repository root. | Nothing. |
| Antigravity | Everything, with no question asked, in the working folder and its parents. A read-only helper works in an empty folder and gets nothing. | Nothing. |

What each gets now, each through its maker's own way:

| Tool | A skill in use | A skill not in use |
|---|---|---|
| Claude Code | A checked copy, in a plugin folder under Faber's data (`--plugin-dir`), listed as `project-skills:<name>`. | Never copied, so it cannot load. |
| Codex | Read by Codex itself from the project. | Switched off for this thread only: one `skills.config` entry per `SKILL.md` (`enabled = false`) in the thread's own settings. The person's `config.toml` is not touched. |
| Antigravity | Read by Antigravity itself from the project. | Named in `exclude` of `config/skills.json` inside the profile folder Faber already runs it with. |

- The copy for Claude Code is made from the bytes that were hashed, in a folder named by those exact bytes
  (`<data>/project-skills/<id>/`). A changed set, or the same skills checked out with other line ends, gets a new
  folder, so a running session keeps reading the one it started with; a folder someone changed is rewritten before use; one no session asked for in 30 days is removed.
- A session's set is decided when it starts, on the launch worker. Turning a skill on or off, or removing it, applies
  when the AI next starts in the folder: a session that is open, or kept warm, goes on with the set it started with.
- A Codex quick question is told to skip every skill of the folder, in use or not: it needs none. Its list is made
  where the question is asked, from folder listings alone, with no file opened.
- A tool is never started where Faber cannot tell it what to skip. When the folder holds more than Faber looks at (see
  below), Codex and Antigravity do not start in that project and the person is told to tidy the folder; Claude Code
  starts, since it reads nothing there.
- The folder read is the one the session works in. A conversation's separate copy has the skills that are committed;
  one Faber wrote and nobody committed is not in the copy for any of the three.
- Read-only helpers get the project's skills in use like any other session, except Antigravity's (empty folder).
  Claude Code gets none in an Isolated session, or from a CLI too old to take a plugin folder; a copy that cannot be
  written leaves the plugin out, and Memory still says in use.
- Under Ask, Claude Code reads a skill in use without a card: it is allowed by name, like Faber's own guide. The
  person already decided on it, or Faber wrote it. The copy cannot be edited by the AI: a skill is changed in the
  project. The copy holds the skills and nothing else; a folder with anything more in it is rewritten before use.

## What is refused

A folder is never in use, whatever is recorded, when it is or holds a link, its name is not a skill name (lowercase
letters, digits and single dashes, at most 64), its `SKILL.md` does not open with its settings block, names another
skill, has no one-line description of at most 1,024 characters, or sets a key that widens what the AI may do
(`allowed-tools`, `hooks`, and every key outside the allowlist of `tools::standalone_skill`), when it holds a second
`SKILL.md`, or passes 64 files or 1 MB. Only 32 folders are read, the recorded ones first; the rest are not listed and
not in use. The text of a skill is not judged: turning one on is the person's word for all of it.

Every folder not in use is switched off for Codex and Antigravity, with the folders inside it, a hidden folder and a
`SKILL.md` left straight in `.agents/skills/`: Codex by each file's path (as written, as resolved, and where a link
leads), Antigravity by the folder's name and the name the file gives itself. Faber looks at 4,096 folders, six levels
down and 65,536 directory entries; past that, or on a folder it cannot read (or a `skills` that is not a folder) or a
name that is not text, it does not start those two tools there.

## Trust record

`<data>/faber-trust/skills-kept.json`: project id, skill name, and the hashes (SHA-256 of every file's path, length and
bytes; a text file whose every line ends the Windows way is counted with plain line ends, so a Windows checkout is
the same skill, and one line changed alone is a change) it may load with, the last
16 (one alone for a skill Faber writes: what it wrote before is dropped). It lives outside the project, like `learning-kept.json`: no repository can write an approval and no agent tool
does (a Full access session can write any file the person can, here as everywhere). A missing or damaged file
approves nothing. Turning a skill on records the files as
they are, and only if they are still the ones on the list the person was looking at; turning it off or removing it
drops the record first.

## The budget

Each tool shows the model a short listing, names and descriptions, and cuts it when it grows: Codex keeps 2% of the
model's window, or 8,000 characters when it does not know the window; Claude Code keeps 1% of the window (2,000 tokens
of 200,000) and at most 1,536 characters of one entry; a description is at most 1,024 characters for all three.
`project_skills::listing_cost` counts names and descriptions the same way for Faber's guides and a project's skills,
which share the 8,000. The catalog's index is Faber's own text with its own limit; where the catalog's plugin is
loaded, its skills also sit in the tool's listing, so the project's share there is smaller than the table says:

| Part | Target | When passed |
|---|---|---|
| Faber's own guides (`engine-projects/src/guide.rs`) | 2,000 characters, a quarter of the 8,000 | A test fails. They cost about 1,230 on 2026-12-03. |
| The catalog's index | 6,000 bytes ([catalog](catalog.md)) | Entries are left out of the index (existing rule). |
| The project's skills in use | 6,000 characters, the rest of the 8,000 | Memory says so; nothing is turned off. They are the person's. |

## Memory

The Memory fold lists the project's skills above the instruction files: the name, the line that says when it loads,
whether it is in use, and why not (not turned on, changed outside Faber, or refused). Turn off, Turn on and Remove are
the person's alone; no agent tool reaches them. Turn on shows the line that says when the skill loads, not its text:
the person reads the file first. Remove deletes the folder from the project after one more press, and a held key does
not count as that press. The list is read when the fold opens and after each action, not by Refresh; nothing watches
the folder.

## Not confirmed, and not covered

- No real CLI was run for this work, so the table of what each tool got before is from the makers' pages and Faber's
  launch code, not from a tool's own start report. What Faber sends is tested with recorded tools; that Codex and
  Antigravity then skip the skill rests on their makers' pages and, for Codex, on its open source (thread settings
  become its session layer, which `skills.config` is read from). A Codex that refuses the entry fails the thread, so
  nothing starts; one that ignored it would load the skill. A live run of each should confirm it before the rule is
  relied on.
- Antigravity's `exclude` is by name and shared by every session of Faber's profile: while a session with a
  skill named `x` not in use is open, `x` is skipped in other projects too, and so is a skill of that name the
  person keeps for themself or has in use here. It errs on the side of not loading.
- Codex and Antigravity read the folder themselves, while a session runs too. What Faber told them to skip is the
  folder as it was at the start: a skill folder that appears later (a pull, a branch switch, a file an agent writes)
  is not on the list and may load in that session, and a skill in use that changes is read as changed. The next
  start checks again.
- Not covered: `.agents/skills/` in a parent folder of the project, the older `.agent/skills/`, any other folder a
  tool may read skills from (a `.codex/skills/` in the project, if Codex reads one), extra roots named by a
  `skills.json` in the project, threads a tool opens for its own helpers, a `SKILL.md` that names itself in a form
  Faber does not read as the tool does, Continue in a terminal (the tool runs there as the person's own, with no skip
  list), and a Chat conversation whose working folder holds skills (Chat sessions get none from Faber, and Codex and
  Antigravity read the folder as before).
- `write_project_skill` has one caller: what Faber learned (R607, [lessons.md](lessons.md)), which writes a
  `learned-<topic>` skill for each topic with a lesson in use and removes it when none is left. What Faber writes is
  the only text approved for that skill: the hashes of what it wrote before are dropped. The lessons replace or remove
  a folder only when its files hash to a text their own record remembers writing; a skill of such a name that the
  person turned on is never touched. For a lesson's skill, Turn on is refused (`error.skills.lesson`: the skill of a
  topic with a lesson in use or off, a folder holding a text the lessons wrote, and any `learned-` name while the
  lessons' record cannot be read), and Turn off and Remove turn the topic's lessons off first, then drop the approval.
  Both take their turn with the lessons' writer, so a write on its way approves nothing behind them and the two never
  delete one folder at once. Under a `learned-` name a Turn on records its hash alone, dropping the earlier ones. Every other skill in use is one
  the person turned on. A record is not dropped when its project is removed.
- A person's own skills (`~/.agents/skills`, `~/.claude/skills`) are theirs and unchanged.

Code: `engine-projects/src/project_skills.rs` (reading, hashing, copies, the count), `engine-store/src/store.rs` (the
record), `engine/src/engine/project_skills.rs` (list, on and off, remove), `engine/src/engine/mcp_servers.rs` (a
session's set), `engine-drivers/src/claude.rs`, `codex.rs` and `agy/session.rs` (delivery), `ui/ProjectSkills.tsx`.
Checks: the tests of `engine/src/engine/project_skills.rs` (one recorded tool per maker) and of the files above,
`tests/ui/project-skills.check.ts`.
