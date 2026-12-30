# Catalog updates

How an installed catalog item is updated or repaired: the moved pin, the check, group updates and the repair card; and
how installs and groups go on in the background.
Browsing, installing and Undo are in [Catalog](catalog.md).

A moved catalog pin keeps the installed copy, its on/off choice and its previous recovery copy, including while removing
or undoing another item. Its row and page show a localized update-available line, even when off or
the new pin has identical bytes. Review replacement is the existing manual update path; nothing downloads automatically.
New sessions go on with the older copy, checked against the pin it was installed from (`earlier` in `tools.json`; whoever
moves a skill's pin adds the one it leaves), so a new Faber never takes a tool away from the AI. Bytes that match neither pin
are left out; a server or runtime waits for its update. While that older copy works it can still be switched as
it is, and the update line follows its state on the row and the page.

Check for updates, beside the filters, reads the installed copies against the checked pins once and asks the app updater
once. Its line says how many updates there are, or that everything is up to date; when a newer Faber is ready it adds that
newer checked versions come with it and points to the sidebar's update button. Only pins Faber checked are offered, never
an item's newer upstream commit (R33). Moved pins open the "Needs you" filter of Your extras, with one
Update all button, and one line on Discover while any waits; the selection bar offers Update beside the other group actions. One question covers the whole group
and states what the single one states. Each item then gets a fresh plan and its own journal, one after another, so a
failure or a crash never undoes the items already done; failed items stay selected with Retry, and Stop lets the item in
hand finish and keeps the rest selected.

An installed item with a failed source digest check stays listed with one localized repair line on its row and page. It is unavailable to new sessions; healthy items remain available. The repair shortcut opens this same page. Review replacement captures the exact old copy before showing old and curated pins, the preserved on/off choice, and one retained backup. Confirm revalidates that snapshot and replaces through the journal; a later confirmed replacement supersedes that backup. Cancel, Back and Escape discard the question. Failure requires a new review. Batch installs accept only new copies; initial installation refuses occupied paths and Undo even without a ledger entry, and preserves off switches and unrelated ledger entries when current files are absent. Install errors keep their retry; transient snapshot I/O
errors do not mark healthy source files as needing reinstall. Catalog returns its current cached status without waiting
for snapshot preparation. A `catalog` publication event refreshes mounted rows without polling;
the listener closes with the tab, including when registration completes after closure. These controls and status never
return to Settings.

Update and repair ask on a consent card of their own, as removal does, with separate grants and show both curated pins. The card states that local edits and
an earlier backup are replaced; the current files become the one retained backup outside all launch roots. It keeps
the tool's on/off state, and running conversations keep their leased kits. An incomplete journal is recovered before
new catalog preparation, while unknown or changed recovery files remain preserved and block new delivery.

A [version of the person's own](own-skills.md) is never replaced by an update: the new original waits beside it.

## Work in the background

Work goes on when the person leaves the Catalog, while Faber is open: the running batch, single installs, the selection and
what failed are held outside the page (`ui/Catalog.tsx`), so the next visit shows the bar at the item in hand with its Stop,
or the result. An item on its way says Downloading, with its size on its page when the catalog knows it, and one waiting in
the batch says so; neither offers Install again. A line above the list names the single downloads. A download holds only its
own item: other items can be switched, removed or installed meanwhile. A replacement checks only its own item's switches
again before it publishes, so switching another during the download never refuses it (`src/projects/tools/replacement.ts`). Its end
moves the focus only from its own button. A failure names its item, with Try again, and stays until that item's page is
seen or the item is tried again, installed or removed.
Checks: `tests/ui/catalog.check.ts` (`catalog background`).
