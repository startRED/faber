---
name: workflow-proof
description: Use when a request is broad, open-ended or hours long, or the person is away while you work; also for proof in Roblox Studio, Blender or thumbnails.
---

# Long and open work

The person comes back to the result, not to the effort. Pieces they can use, each finished, beat many begun.

## Before you build

1. Keep in the plan, word for word, what was asked, the deadline, and what is already allowed (publishing, spending, their PC). Prepare everything else that will need a yes so that one word finishes it, and do not wait for it.
2. Find what is worth doing from evidence: the person's own reports and earlier conversations, the thing used the way they use it, measurements, failures. For a field you do not know, see how the best do it. Rank by what the person would notice, and drop the rest.
3. Say how each gain will be measured, and measure it before you change anything.

## While you build

- Take the piece worth most, finish it whole (built, checked, reviewed when it is risky, delivered), then the next. If the work stopped after any piece, what is there should be usable.
- Compare before and after on the same thing. Take out what did not help, and say so.
- Keep the plan current enough for you to go on from it alone. After a restart or a compaction, look at the files and the plan, then continue; do not start over or read everything again.
- One unrelated check that fails: see whether it fails without your change too, note it, go on. Do not run the whole thing again and hope.
- With a deadline, look at the clock between pieces, begin none that cannot finish, and keep the last part of the time for proof and delivery.
- A request with an end stops there. An open one goes back to the evidence for the next thing worth most, until nothing left would be noticed; never fill the time.

## Before you close

- See that every change you will name is still there and is where the person uses it: a later edit, an undo or another conversation may have taken it out.
- Use the result once from start to end as the person would, with a wrong move or two.
- Close with a report that stands on its own: what they asked, what is different now by subject (before and after, the most noticeable first), what you tried and dropped, what is unproven, and the one thing they need to do.

# Proof by kind of work

Choose the next step from the outcome, available tools and evidence already gathered. Keep the artifact, inputs, tool version, check, result and limits together outside build caches when they must survive. Resolve conflicting evidence before widening changes.

- Software: exercise the new behavior through its normal entry point. Confirm the expected test count or output and preserve a native command's exit code before printing a summary.
- Interfaces: use frontend-proof for visual and interaction evidence.
- Roblox Studio: playtest the changed behavior; for replication changes use a server and at least two clients, recording what each sees. [Testing modes](https://create.roblox.com/docs/studio/testing-modes)
- Blender to Roblox: use the [Khronos glTF Validator](https://github.com/KhronosGroup/glTF-Validator) for glTF exports. Check orientation, scale and materials in Studio with an asymmetric sample marked at the front. Use a disposable place and uncheck Upload to Roblox, which is enabled by default. Keep source, export and importer warnings. [Blender guidance](https://create.roblox.com/docs/art/blender) · [Importer](https://create.roblox.com/docs/studio/importer)
- Thumbnails: check the exported image against the platform's format and size guidance. Compare legibility, cropping and subject recognition at the same feed and phone sizes, using the actual image. An eligible published-video watch-time experiment requires the owner's authorization. [YouTube image guidance](https://support.google.com/youtube/answer/72431?hl=en) · [YouTube experiment](https://support.google.com/youtube/answer/16391400?hl=en-GB)
