# Growth: how Faber gets seen

What made AI posts spread in late 2026, why Faber's first launch did not, and the plan that follows from both. The
numbers are what X and GitHub showed on 2026-11-30; the launch kit itself (texts, video, calendar) lives outside the
repository, in the owner's `reports/launch/`.

## Where Faber starts

- The X account had 0 followers when the launch post went out at 03:49 (Brasília) on 2026-11-30. It reached 64 views.
- The repository has 1 star (the owner's) and 0 forks. Reddit and Discord posts brought no stars either.
- The category is crowded. T3 Code (about 31.5k stars, free, MIT, launched by a creator with a large audience) runs the
  same CLIs on the same subscriptions; Anthropic's own desktop app tops every "best GUI" list; roundups name 10 to 15
  more apps that drive Claude Code.

### Why the first launch flopped

1. **No first audience.** The account had no followers and the post recorded 64 views. The available figures do
   not identify who saw it or how X ranked it.
2. **The hour.** The owner posted at 03:49 Brasília. The launch calendar called for being available for two hours
   after posting. One post does not isolate the effect of its time slot.
3. **A hook that needs context.** "Your agent says done. Then the site offers pickup on days the shop is closed" has to
   be decoded. The posts that spread are understood in under two seconds.
4. **Category words.** "Runs Claude Code, Codex and Antigravity on your plans" is what a dozen apps say. Nothing in it
   is something only Faber shows.
5. **Caveats in the pitch.** "Not cheaper or faster", "the installer is not signed", "one person" belong in the README
   and in replies, where they earn trust; in the first line they give a stranger a reason to scroll on.
6. **Proof at launch.** At the first launch an unproven conclusion could close as unconfirmed. R599 later made
   exhausted proof attempts end in `needs_you`. A green project check can still miss a bug that its tests never
   exercise. Case 17 in the [paired run](../dev/done-gate-eval.md#december-1-2026-paired-run) shows this limit.
The launch kit was correct and careful, and that was its limit: it was written to avoid mistakes, never measured
against "does a stranger stop scrolling", and an agent cannot supply the followers, karma and friends that decide the
first hour.

## What spread: eleven posts the owner picked (2026-11-30)

| Post | Views | What it is | Why it spread |
| :--- | ---: | :--- | :--- |
| @ClaudeDevs, artifacts install as apps | 10.2M | Official feature news | News first, from the source |
| @punyakrit_22, Claude on the Touch Bar | 971k | Short video, a tiny pixel Claude | Awe at an odd object; a reposter, credit in a reply |
| @prayag_sonar, videos with no video model | 836k | Motion graphics made in HTML | Awe plus a question; the how-to in replies |
| @j4kcdq, "Fable 5.2 may be AGI" | 604k | A link to a Claude artifact | Awe; the thing itself is one click away |
| @Spectromachina, "Claude sabotages your work" | 354k | Side-by-side outputs, anger | Fear and drama about the model everyone uses |
| @mafuzgm, "Opus 5.6 leaked" | 292k | Rumoured numbers | News (unverified); speed and price numbers |
| @SubhadipShips, recursive self-improvement video | 232k | A video Claude made | Awe turning to unease ("now I'm scared") |
| @kimuai08, one sentence that fixes long tasks | 210k | A tip with a source link | Save-worthy: bookmarks (1k) above likes (830) |
| @angeldot_, seven Anthropic repos | not read | A list of free links | Save-worthy list |
| @danikkk_wqs, 98.7% fewer tokens | not read | A rewrite of Anthropic's code-execution article | A big number plus a prompt to save |
| @rammcodes, Unslop Anything | 29.6k | A curator reposting someone's tool | Curator reach; the tool's author gets the traffic |

Five mechanisms cover all eleven:

1. **Awe at an object.** Something that looks impossible, shown in seconds, with almost no text.
2. **Fear or drama about the model.** "Claude sabotages", "now I'm scared": the audience already has feelings about it.
3. **A save-worthy secret.** One sentence, one number or one list that makes your Claude better today. Bookmarks run
   level with or above likes, and bookmarks are what turn into stars.
4. **News first.** A release, a leak, a limit change, posted within hours.
5. **Curators.** Accounts that repost tools daily carry a stranger's project to their audience.

No viral post listed features, explained a category or opened with a caveat. Most came from accounts that post every
day. Research on launches in the same months says the same: a 15 to 45 second video that works without sound, the link
in a reply rather than the post, one line or one number as the hook, first stars from people the author knows, and a
moment to ride (Cline shipped days after a model release; opencode gained 18k stars in two weeks from a policy fight).

## What Faber can post, by mechanism

The owner writes each post. These are angles, examples to demonstrate and receipts to collect.

1. **Hold the comparison post until Faber wins.** The December 1 score (18 direct, 17 with Faber) is a development
   baseline. The owner wants to launch after Faber passes more tasks than the direct CLI in a complete, matched run.
   Freeze the tasks, model, scoring and order before measuring. Keep every result, including ties and losses, and
   quote the exact winning run and its limitations. Pilot cases guide engineering and cannot unlock publication.
2. **A useful technique.** Show how to build a regression check that fails on the original bug. Use an example
   readers can run in the starter and then on the fix. Link to the files in the first reply.
3. **Independent review.** A future clip can show a reviewer finding a missed case, the repair and the same
   check rerun. Record an actual review and its outputs before preparing that clip.
4. **News-jacking.** When Claude Code or Codex ships, changes limits or goes down, post within hours what Faber does
   about it: pacing a changed weekly limit, routing to the other CLI while one is down. Keep a short clip ready.
5. **Curators.** Send the 20-second video to accounts that repost AI tools. Some charge ("promote your AI product
   here"); paying for reach is the owner's decision.

Rules for every post: the hook names an outcome or a fight, never "Faber" or a feature list; the video carries the post
and the link goes in the first reply; post on a weekday between 10:00 and 13:00 Brasília and stay to reply for two hours,
in the owner's own words (replies flagged as machine-written lose reach, and an AI-sounding post is removed on Reddit
and flagged on Hacker News).

## What the product must make true first

The best hook is a claim about "done", so "done" has to hold:

1. **The model never declares done; the code does (built, R599).** Plan steps can carry an executable `check`, Faber
   runs the project's `verify` checks itself at the `done` boundary in Full access when `verify` has not passed since
   the last edit, failing checks return the command, exit code and output tail to the agent in both normal mode and Keep
   going, and after three failed repair attempts the task ends as `needs_you` (never `done`).
2. **A measured task set.** The first [20-task paired run](../dev/done-gate-eval.md#december-1-2026-paired-run)
   recorded 18/20 for the direct CLI and 17/20 for Faber using the same model and effort. Use its original
   score, paired outcomes and the two undocumented fixture conventions (09 and 19) together. Record each complete evaluation, including ties and regressions.
3. **Fewer standing rules.** A long rule set loaded into every session lowers accuracy on long tasks (Anthropic's own
   guidance, quoted in @kimuai08's post). Rules that do not move the task-set score are candidates to cut.

## The 30 days after the product work

- **Days 1 to 14, warm the account.** One short clip a day of Faber catching something real, in English and Portuguese.
  Brazilian developer X is less crowded, so Portuguese posts may earn the first followers faster.
- **Days 10 to 20, first stars from people the owner knows.** Ten to twenty friends try it on their own projects; a
  star asked from someone who used it is normal. A quiet "star on GitHub" note in the app after a few finished tasks
  (T3 Code's daily stars rose about tenfold after adding one). Never ask for votes on Reddit.
- **In parallel, karma.** Answer Claude Code questions on r/ClaudeCode and r/ClaudeAI until the 100 karma that
  r/ClaudeAI needs to post.
- **Launch day.** After the comparison meets the launch condition, use its verified result; then the r/ClaudeAI "Built with Claude" post.
  A hand-written Show HN fits this kind of tool best by the launch research; the owner chose no Hacker News, so it stays
  out unless that changes.

## What to log each week

Followers, views and bookmarks per post, GitHub stars, release downloads, Discord members, issues opened by strangers,
and the first outside pull request. A post is judged against the previous one with one thing changed.

## Sources

- Launch research, 2026-11-30: stringers.io pages for unslop, terminal-mac and Kiri; the xai-org/x-algorithm ranking
  write-ups (espressio.ai, postfjord.com); the agmsg and AFFiNE star postmortems on dev.to; the T3 Code star-ask note on
  indiehackers.com; the Vibe Kanban interview on scalingdevtools.com.
- The eleven posts in the table, read on X on 2026-11-30.
- Anthropic: *Code execution with MCP*; *How the Claude Code team thinks about verification* (claude.dev).
