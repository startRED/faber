# Catalog search

The Catalog has one search field under its two places, "What do you want to do?" with examples in Discover and "Search your
extras" in the other ([catalog](catalog.md) holds the places, rows and actions). Typing filters at once, on the device, by
name, job, kind, description and repository: in Discover everything Faber checked, with the kits of that work first, and in Your extras
only what is there, with a way to search the whole Catalog when nothing is. Accents never matter (`ui/find-words.ts`): what holds the whole phrase comes alone; when
nothing does, the rows with the most and rarest of its words, leaving out the ones that say nothing ("my", "a", "want"),
so "test my site" finds what tests sites. The heading counts the results and Enter goes to the first one.

## Nothing fits

A search in Discover always offers "Create a skill for this", which opens [Create a skill](own-skills.md) with the words in it.

## Public sites

When a source is selected, the search stays within it. Otherwise, under the results of a search, one quiet box says that public sites list other extras, that Faber has not checked them and
cannot install them yet, and that only the typed words are sent. Only its button, "Search public sites", asks: opening the
Catalog, typing and Enter never reach the network. The host command is `tools_search`, the screen's own: it runs the agent
tool's `open_search` with its plain-word filter, cache and two-search limit, and only with live web search on in Settings.
With web search off or the directories down, the box says so in words (`error.tools.searchOff`,
`error.tools.searchUnavailable`), its button becomes "Try again" and the local results stay.

"On public sites" holds up to eight hits, each with its id, kind and repository and a dashed Unchecked seal. It has no
install, switch, select box or link. A changed query hides the answer to the earlier words; going back to them shows it
again without asking twice.

## Where it came from

Everything Discover lists was checked by Faber, so no row carries a seal; only a public hit is marked. Size shows when known (the audio
runtimes' download size). On its page, an item says who installed it only when the install log (`self-changes.jsonl`) says so: its newest successful
`tools.install` line, unless a removal came after. The agent's lines name its conversation ("Installed by the AI in
“title”", with "in Full access" when that mode let it skip the card; a gone or untitled one reads "in a conversation").
Installs and removals from this screen write the same kind of line with how `catalog` and no conversation, so a
reinstall here reads "Installed by you". An item the log does not mention (installed before the log, or trimmed from
its 200 KB cap) shows no origin, never a guess. Undo after a removal shows none either. Last use is not recorded
anywhere yet, so no page shows it. With no local match, public hits replace the empty state; Your extras never
offers the public search.

## Cost

`tools_list` reads only a plain log file and at most its newest 256 KB, once per list read, on the existing blocking thread; a line that does not parse is skipped. The open shelf
keeps one small answer in a signal while the Catalog is open; nothing stays alive after it closes. No new process.

Checks: `tests/ui/catalog.check.ts` (places and subjects, public search only by its button, unchecked with no control, origin line);
`src/host/tools.ts` (`origin`).
