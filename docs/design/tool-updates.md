# What a tool update broke

How Faber tells the person that a tool update stopped part of Faber from reaching Claude Code, Codex or Antigravity
(task 452). The account cards are in [settings.md](settings.md); the rows themselves live in one file,
`engine-core/src/sentinels.rs`.

## What the person sees

- One calm line per broken part, on that tool's card in Settings > Accounts and limits, under its name, where the AI's
  state already is (C001: never error styling, no new screen, no new setting). It says what stopped working with which
  tool since its last update, and that the rest works: "Since its last update, Claude no longer loads Faber's guide.
  Faber now gives it another way; everything else works."
- "Report" beside the lines copies what Faber saw (the tool, its version, the part and what the tool listed instead), to
  send to whoever helps the person; it reads "Copied" for 2.5 s. At 720 px it drops under the lines and stays inside the card.
- A card with nothing broken shows nothing. The line leaves by itself once a newer version of the tool passes; the card
  reads it again each time the section opens.

## The rows

Each row is what Faber depends on, for one tool, read from that tool's own start report, never from its version (rule 6
of [models.md](../product/models.md#rules-for-driving-the-clis)):

| Part | Tool | Read from | Turned off while it fails |
| :--- | :--- | :--- | :--- |
| Faber's guide loads | Claude Code | `system/init` lists `faber-guide` among `plugins` or `skills` | `--plugin-dir`: the guide then arrives as a file to read |
| Faber's own tools connect | Claude Code | `system/init` lists the `faber` server as `connected`; only `failed` fails | nothing |
| Catalog skills | Codex | `skills/extraRoots/set` answers without an error | nothing |
| Auto's models | Antigravity | `session/new` still lists the ids of Auto's table the previous version listed | nothing (the next version compares with this one) |

A row is judged only in a start that passed its part; otherwise it waits for one that does. A word that cannot tell
broken from slow (a server still `pending`) is no verdict, and neither is a `faber` server missing from the list: the
recorded starts that passed it list none, so its absence may only mean it is not reported. A row with no switch that
failed is read again on later starts and clears once the part arrives; a failure no start judged again during the next
version leaves with the one after. A model gone is said once, for the version that dropped it: the next version compares
with the shorter list. Report copies a count of the person's plugins and skills, never their names, and writes the home
folder as `~`.

Not covered, because no start report says it: whether the appended instructions arrive (only a live run tells, and that
spends the person's plan), the session agents Faber passes with `--agents` (the start report lists the built-in `Explore`
they replace, so their absence cannot show), Claude Code's and Codex's model lists, and Codex's tool servers (reported only
when asked).

## When rows run

Once after a tool's version differs from the one last seen, on the first sessions that tool starts anyway; the version is
only the trigger. A judged row is not read again until the version changes, and nothing runs between sessions. Each
process gives one report: Claude Code its first `system/init`, Codex its greeting with the answer to the skills folder,
Antigravity its `initialize` version with the models of `session/new`.

`tool-checks.json` in the data folder keeps, per tool, the version, the rows that passed and the ones that failed with
what they saw (400 characters at most), so a restart reads nothing again. A failed row's switch is off only while the
tool is on the version it failed on: the next version's first start gets the feature back so the row can be judged again.
At rest this costs no process and no timer; the file is a few hundred bytes and is written only when a verdict changes.

## Checks

`engine-core/src/sentinels.rs` (the rows), `engine/src/engine.rs` (`a_tool_update_that_drops_a_part_says_so_until_a_newer_version_passes`:
one line, the switch, no second read, a restart, the next version), `engine/tests/claude_session.rs`
(`the_first_start_report_reaches_the_engine_once_with_what_was_passed`), `engine/tests/agy_session.rs`
(`agy_start_report_feeds_the_update_sentinels`), `host/src/setup.rs` and `tests/ui/settings.check.ts` (`tool update`).
