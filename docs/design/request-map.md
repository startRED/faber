# Request map (R589)

Below the newest answer, the request map counts working, current, redone and missing parts. It stays visible on reopening,
including when all parts work or the plan has no technical steps. Technical details holds the agent's steps.
The area where work is under way opens first. A single area needs no strip. With more than six areas, a single pile
holds the completed areas and any overflow. Select an area to open its panel.

Up to five blocks show the working pile, the latest working part, current work, the next missing part and how many
remain. When two parts are under way, the working pile makes room for them. See all reveals folded and removed parts.
Working parts have a solid green edge. Current work and redone parts have a dashed amber edge, and missing parts a
dashed neutral edge. Examples and reasons hang below their block. See proof shows the evidence and newest saved
picture.

Narrow layouts stack the blocks and show two areas per row. During a reply, the live line shows how long the current
part has been under way and when the most recent part started working.
When a now part has failed tries, the live line adds their count and says the part is being fixed until a check passes.
It then says how many tries failed before passing, the same wording See proof uses for a working part. Redo keeps the
count off the live line. The timer stops when hidden, and the gentle pulse follows the person's motion preference.

One agent `verify` call adds one try when at least one check fails. Unfinished checks, stops and runs with no checks
leave the count alone. A successful run with a passed or previously passed check ends the fixing message; a later
failure brings it back. Faber captures the sole non-removed part under way (now or redo) at call start. Moving on
keeps the result on that part. Moving it back to missing clears the count and pass and discards late results from
before the reset, even if that part starts again. The count stays through done and redo and saturates at the `u32` limit.

## Map capture comparison

The comparison opens from a map block with two distinct browser captures. It starts with the explicit before capture, or
the first capture, and the newest capture after it. A single call's screen sizes count as one capture. Portrait pictures
without size information use the phone layout. Phone captures use two frames side by side. Wide captures share a divider
that moves with the pointer or keyboard. Choose Phone or Computer when saved variants let you switch.

The strip opens each capture in order, shows its time when available and marks the newest. The note below repeats what
the person asked for. The close button and Escape both return focus to the map. The comparison requests pictures only
while it is open.

Before-and-after outlines what changed (off in Settings > Projects; on by default) and can attach a selected region.

Proof names failed checks and says they passed only when confirmed; only failed agent checks count on the part under way.
