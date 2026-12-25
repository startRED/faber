# Catalog search

The Catalog opens on one search field, "What do you want to do?" with examples, the first control on the screen
([catalog](catalog.md) holds the places, cards and actions). Typing filters Faber's own catalog at once, on the device, by
name, job, description and repository, whatever subject was open; the words keep to Installed, Updates or Ready-made
requests when one of those is open. Accents never matter (`ui/find-words.ts`): what holds the whole phrase comes alone; when
nothing does, the rows with the most and rarest of its words, leaving out the ones that say nothing ("my", "a", "want"),
so "test my site" finds what tests sites. The heading counts the results and Enter goes to the first one.
Everything also matches the localized names and summaries of collections when no kind is selected.
Matching collections appear before individual results on the first page. Enter can focus the first cover.

## Collections

Everything previews three illustrated collections first (R629). Collections opens all eight, from everyday writing and
software development to design, site testing, games, Roblox, media and product planning. Each shows a task and how many
items are installed. Opening a collection downloads nothing. Its example request describes the goal, and the person can
inspect any item and return without losing their selection. Only missing, available standalone instruction skills on the
light list start checked. Optional tools, plugins and large programs start unchecked. Reset restores that choice.
An installed item, including one switched off, stays untouched. The existing batch installer takes only checked ids
still eligible at the click, reports progress, can stop before the next download and offers retry per failed item.
Selections are local to the open collection. A collection neither grants access nor changes agent approvals.

The December review adds two MIT skills from the Superpowers repository, each pinned and checked independently.
Implementation planning and responding to review feedback enter the ten recommendations. Interface polish and
UI stress testing move to the design collection and remain available individually. Existing installations stay valid.

Original local SVG covers and item marks in `ui/CatalogArt.tsx` distinguish collections and individual tools.
The detail offers the exact `@id` to copy into a request (except computer control). On clipboard failure it selects
the name for manual copying. Links from a standalone item open the collections it belongs to.

## Public sites

Under the results of a search, one quiet box says that public sites list other extras, that Faber has not checked them and
cannot install them yet, and that only the typed words are sent. Only its button, "Search public sites", asks: opening the
Catalog, typing and Enter never reach the network. The host command is `tools_search`, the screen's own: it runs the agent
tool's `open_search` with its plain-word filter, cache and two-search limit, and only with live web search on in Settings.
With web search off or the directories down, the box says so in words (`error.tools.searchOff`,
`error.tools.searchUnavailable`), its button becomes "Try again" and the local results stay.

"On public sites" holds up to eight hits, each with its id, kind and repository and a dashed Unchecked seal. It has no
install, switch, select box or link. A changed query hides the answer to the earlier words; going back to them shows it
again without asking twice.

## On each card

The Checked seal is on an item's page; the screen's first line says it for every card. Size shows when known (the audio
runtimes' download size). In Installed and on its page, an item says who installed it only when the install log (`self-changes.jsonl`) says so: its newest successful
`tools.install` line, unless a removal came after. The agent's lines name its conversation ("Installed by the AI in
“title”", with "in Full access" when that mode let it skip the card; a gone or untitled one reads "in a conversation").
Installs and removals from this screen write the same kind of line with how `catalog` and no conversation, so a
reinstall here reads "Installed by you". An item the log does not mention (installed before the log, or trimmed from
its 200 KB cap) shows no origin, never a guess. Undo after a removal shows none either. Last use is not recorded
anywhere yet, so cards do not show it. With no local match, public hits replace the empty state; Installed never
offers the public search.

## Cost

`tools_list` reads only a plain log file and at most its newest 256 KB, once per list read, on the existing blocking thread; a line that does not parse is skipped. The open shelf
keeps one small answer in a signal while the Catalog is open; nothing stays alive after it closes. No new process.

Checks: `tests/ui/catalog.check.ts` (question first, overview and subjects, public search only by its button, unchecked with no control, origin line);
`host/src/tools.rs` (`origin`).
