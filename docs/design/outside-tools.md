# Outside Faber

Agents here get what is in Faber: the Catalog, the person's own skills and servers, and what a project brings under its own rules. What
is set up in Claude Code, Codex or Antigravity themselves never loads, with no list of names, so tomorrow's installs stay out too (R652).
"Outside Faber", in Your extras, shows it: skills, commands, tool servers, plugins and hooks, each with the program it is in, whether it
runs a program and the values only the person has.

- "Bring to Faber" makes a copy through the same paths as a skill brought from a folder and a server added by hand. Plugins and hooks as such
  stay out, which the row says; a plugin's skills have rows of their own.
- A value that may be a key is never read out: a server that needs one opens its form with the name there and the value empty.
  What looks like a key in an argument or address becomes `<...>`, and such a server does not save until it is written.
- Claude Code keeps its servers in the file that also names the account. Faber passes over everything but the list of servers, never decodes the rest
  and keeps none of it. Files that hold a key by their name (`.env`, `*.pem`, `auth.json`) and a clone's `.git` stay out of a skill's copy.
- A yes is for what the card was shown for: a copy that changed since is not brought.
- What Faber already has under the same name says so, with a link to it, instead of the button.
- An agent never searches these folders. Asked by name for something Faber lacks, it uses `bring` of its `Catalog` tool: a card asks the
  person, always, whatever trust is on. It hears nothing of what else is there.
- Connectors of a Claude account stay out and have no names to list. Codex's connected apps and both makers' own tools stay (R638).

Code: `src/projects/outside_tools.ts` (reading), `src/engine/tools/outside.ts`, `ui/OutsideTools.tsx`.
