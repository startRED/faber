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

1. **No first audience.** X shows a new post from a small account to about 200 people in its first two hours and lifts
   it to strangers only if the like rate is high. With no followers, nobody gave those first likes; 64 views is the
   floor.
2. **The hour.** 03:49 is outside the two hours that decide a post, and the kit's own calendar said 7/12 and "stay near
   for two hours".
3. **A hook that needs context.** "Your agent says done. Then the site offers pickup on days the shop is closed" has to
   be decoded. The posts that spread are understood in under two seconds.
4. **Category words.** "Runs Claude Code, Codex and Antigravity on your plans" is what a dozen apps say. Nothing in it
   is something only Faber shows.
5. **Caveats in the pitch.** "Not cheaper or faster", "the installer is not signed", "one person" belong in the README
   and in replies, where they earn trust; in the first line they give a stranger a reason to scroll on.
6. **The headline promise is soft in the product.** The README says "the agent harness that proves the work is done",
   but after two refusals an unproven conclusion still ends the task, labelled "not confirmed"
   (`engine-core/src/proof.rs:14`), and keep going resends a fixed text (`engine/src/engine/keep_going.rs:19`). A
   skeptic who reads the code finds it, and the owner's own verdict is that Faber does not yet feel like a real harness.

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

Ranked by fit. Each needs the product work in the next section to be true first.

1. **Drama with receipts (fear, the strongest fit).** "Claude Code told me 'done' 20 times. 9 weren't. Here are the
   receipts." A split-screen video: the plain CLI says done; Faber's line says what was not confirmed (a switched-off
   test, a check that never ran). It rides the "Claude sabotages" wave with evidence instead of anger. The numbers must
   come from the measured task set below, never estimated.
2. **A free secret (save-worthy).** "The one hook that stops Claude Code from saying 'done' too early", with a Stop hook
   anyone can paste, Faber named only in a reply. It gives value without an install, the way @kimuai08's sentence did.
3. **Rivalry (awe plus drama).** "I made Claude and Codex review each other's code." A real review: 19/25, the bug it
   caught, the fix, 24/25. Two vendors people argue about, scoring each other, is the one thing Anthropic's own app will
   never ship.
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
2. **A measured task set (20-task suite built in `bench/done-gate/`, ready for live run).** Twenty real tasks from the
   owner's own sessions where an agent said "done" and was not, each with a passing starter test and an independent
   hidden proof (`scripts/bench/done-gate.mjs --validate` proves 20/20 buggy starters fail and 20/20 reference fixes
   pass). Next: run Faber and the plain CLI on the same twenty (`--run`); the post quotes that measured result and
   nothing else. Every later change to the harness must raise the score.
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
- **Launch day.** Post 1 from the list above with the task-set numbers; then the r/ClaudeAI "Built with Claude" post.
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
