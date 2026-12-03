# Usage

Settings > Accounts and limits, last: what Faber's own replies would cost at API prices. The rest of Settings is in
[settings.md](settings.md); how the figures are counted is in [orchestration](../product/orchestration.md#see-how-much-the-ais-used).

## Layout

Usage closes Accounts and limits, under the account cards and the Auto card, with a heading of its own, so spending reads
under the limits it eats into (product rules: no new section when one fits). It reads when the section opens, on the last
30 days. One row of filters: a segmented period (24 hours, 7, 30, 90 days), then AI and project selects. A headline card:
the API value large, one quiet line (conversations, tokens), one row per AI (its mark, name and value; under it
conversations, share and tokens; the limits are the cards above), and the shared API value note.
Then a card of stacked columns, one per day (per hour over 24 hours): each AI in its own colour (Claude Code, Codex, the
Antigravity second ink) in that fixed order whatever the filter, 2 px gaps, 4 px round tops, three hairline levels with
round values in a left gutter (with the decimals each line needs), a few dates under it and a legend of marks when two or more AIs are drawn. The pointer or
the arrow keys (Home, End) pick a step: the others dim, a tooltip lists each AI and the total, and a live line reads the same
for screen readers; API value or Tokens switch the scale. Each step is named on the clock the engine cut it with, so a day
never moves to its neighbour across a clock change (a reply in the hour a clock change moves can still fall in the day next
to it). Two cards share a row when there is room: *Tokens* (six
figures) and *API value by kind* (one thin split bar and its list). *Breakdown* switches between Model, Project, Day (Hour)
and Conversation; a conversation name is a button that closes Settings and opens it. Coverage lines (no price, partial
counts, blended helpers, unreadable conversations) and how the figures are counted end the section. The last report stays
dimmed while the next filter is read; a failed read offers Try again; an empty period says so. Forced colours draw the
columns in CanvasText with GrayText for blended replies; the legend's mark shapes keep the AIs apart without colour.

## Why it beats reading the CLIs' logs

Faber counts from its own records, so a reply is counted once whichever helper ran it, archived and older
conversations stay counted for the whole period, and nothing scans gigabytes of logs: the section reads only the
conversations updated in the period, off the engine lock, and keeps nothing once it closes. Activity outside Faber
shows only in the account limits, on the cards right above.
