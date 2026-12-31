# Catalog kits and how the AI chooses

The [Catalog](catalog.md) opens on its kits (R635), and the model picks what each step needs from what is installed (R601).

## Kits

A kit is a set of checked items for one kind of work, curated in `kits` of `tools.json` with at most eight items each and
drawn by `ui/CatalogKits.tsx`. The essential kit comes first while it is missing: what helps any project, used by itself once installed.
The others are for what the person makes (websites, a screen's design, large code changes, Roblox, 3D, browser games, phone apps, documents, launching, video,
audio, Godot, Unity, Unreal, Minecraft), those already begun first. Each is a folder with a few words, or how much of it is here.
The chosen one is open beside them: what the AI learns with each item, by a name that does not repeat the kit's, a tick to leave
it out and an arrow to read it first, a request to try, one Install button always in view, and whether any program comes with
it (Impeccable and REA are skills that download their author's own program on first use, so their kits never say "no programs"). Their order is decided on arrival, so no folder moves while it installs; a kit that becomes whole stays in place until the
person leaves, then goes to the folded line of complete ones. Each kit has a hue of its own on its folder, never as the only
sign. In a window too narrow for both, a folder opens the kit's page, which the panel also leads to. It shows the kit's items as ordinary rows, one request to try (it opens in a new conversation, not sent) and, for Roblox, the
ready-made requests. A search shows up to two fitting kits before the items.

Installing and removing a kit go through the same queue as items picked by hand: one after another, Stop, failures kept
with Try again. Remove, on the kit's page, asks once by the kit's name, takes out what no other complete kit needs and says how
many stay; Cancel leaves nothing picked. The last item removed is still kept for Undo, so installing the kit again brings that
one back from there. A version the person made of a skill is theirs and leaves with no kit.
No kit is saved anywhere: a kit is here when its items are.

An item whose tier is `retired` left the Catalog because models do that work well without it or a better one took its
place. Nobody is offered it, no search or agent finds it, and a session gets it only when pinned or named. A person who has some sees one
line above the kits with Remove all N; Your extras still lists them.

## How the AI chooses

Usage profiles describe `use_when` and `not_when`; text is hardened against injected instructions. Hard stack gates use
the project's manifest dependencies and fixed marker files (`project.godot`, `pubspec.yaml`, `schema.prisma`,
`wrangler.toml`...) and file endings in the project's own folder (`.rbxl`, `.uproject`, `.blend`, `.vmap`), never words in the request.
The model chooses among the skills the person leaves on "AI chooses" (R601); [always and off](own-skills.md#how-the-ai-uses-a-skill)
are the person's word. A skill of theirs is indexed by the words they wrote for when to use it. Every skill on offer has one line written by hand in
`src/projects/tools/kits/uses.ts`: the moment it helps, when it does not, and the kinds of project it is for. A test keeps
the lines and the offered skills equal. Projects receive a frozen, domain-grouped index of those lines capped at 6,000
bytes (about 1,500 tokens): pins and selected guides first, then the project's own kind, then general skills. Ordinary
wording keeps the same bytes for prompt caching, and compaction re-arms it where it went in input. Its header tells the
model to compare each step with the lines before its first change and as each new step begins, open every skill that fits a
different part of the work as that part starts, only the closest for one same part, with no number to reach and none when no
line fits (R646); a question about these tools is answered from the index without loading any. Faber's own skills are said to
be apart and never counted. Measured on 2026-12-31 with eight requests of several parts (`skill-eval.mjs --suite multi`): Claude Sonnet
5.6 went from 10 to 16 of 17 parts and from 2 to 7 whole requests, with nothing opened in vain; GPT 6.3 Astra, twice each, stayed
level (26 and 24 of 34). Naming Faber's guides with their moments in the header took it back to 10: they were opened in place of
the catalog's. The header says once where a skill is read, and a line
repeats it only when its folder has another name. Skills for other kinds of project are one last line with
only their names and where to read them (only the kinds when that does not fit), for a new folder that says nothing yet.
Claude Code loads a folder made for the project with only the skills that fit it and the pinned ones, hardlinked from the
verified copy, so its own listing never holds a hundred descriptions; a skill named from outside it says where to read it. Codex and
Antigravity read skill files on demand; Chat keeps bounded verified inline instructions without external file reads.
Faber loads a skill or runtime itself only when pinned, named by the person or delegated (R610). Installed runtimes nobody
loaded are listed after the index as one line each with their command (at most 2,000 of its 6,000 bytes, always all of them so
naming one never changes the cached bytes; in Chat after the loaded instructions), for the model to run only when a step
needs that kind of audio; they are checked before launch like loaded items and never shown as tools
Faber got ready. It adds no per-turn hint and offers to install only a named, uninstalled item. A name is `@name` or `faber:name`,
with the item's id, the short name its skill is listed under, or its plugin; a skill's own id with a hyphen or a digit
also counts bare (`systematic-debugging`). `/name` and backticks are not names (a slash is the CLI's own command or a
route, backticks hold code), and a server always needs the mark, so no process starts from a word in pasted text. A pin
or a name loads whatever the project's stack; the index holds as many lines as fit in its 6,000 bytes, selected guides first, and
a skill left out of it still loads when named in Chat or pinned.

Whether the right one is opened is measured with `scripts/bench/skill-eval.mjs`: 28 short requests in everyday words, sent
through the engine to small projects and stopped at the first change. On 27/12/2026, with Auto choosing the model, the rule
above took it from 22 to 26 right; no run opened a wrong one or one nobody needed, and the last two asked the person a
question first. One run each, so a difference of one or two is noise.

Checks: `tests/ui/catalog.check.ts` (catalog kits), `tests/node/projects/kits_selection.test.ts`, `kits.test.ts`, `tool_catalog.test.ts`.
