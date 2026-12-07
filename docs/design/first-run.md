# First run and tutorial

How the first-run steps and the tutorial look and behave. The Settings screen is in [settings.md](settings.md).

- On a new installation with no saved data, when the default drive has less than 10 GB free, a modal offers Change and
  Keep default before the accounts. The account setup must still be due.
  Change opens the system folder picker for new project copies and catalog installs. The choice also lives in
  Settings > General > Storage.

- The first run has three steps in a window with no sidebar: connected accounts, appearance, first conversation. A quiet stepper
  above the column shows the place, there is no frame around the step, and the title bar says "First run". Each step is a modal dialog: its heading takes focus when it opens, and Esc and the
  shortcuts of the shell (Ctrl N, Ctrl comma, Ctrl period) do nothing until a button is used.
- Step 1 shows the account choices as 70 px cards in a centered reading column: a ring (a check when picked), the name and one
  line about the plan it needs. The foot names Faber's default access. Choosing only checks the account.
  Installing or signing in still needs its own action. When the selected card has actions, the step scrolls them above
  the footer if necessary. With Continue and Skip, both go on to step 2 (or straight to the Chat home when a look is
  already saved). Opened later, from the no-AI state or from
  Settings, the same cards have no stepper and only a Close button. They save `setup` and nothing else, so reconnecting an
  account never restarts the first run or the tutorial.
- Antigravity is a third choice, after Codex, always. Its CLI (`agy`) is found on PATH or in its installer's folder
  (`%LOCALAPPDATA%\agy\bin` on Windows). Without it, its card is the other two's: Not installed with Install, the same
  steps while installing, and Try again beside the official page (antigravity.google/docs/cli/install) after a failure;
  outside Windows only the official page, as for the other two. Install does what Antigravity's own installer does, without
  PowerShell: the manifest of the platform, the program it names checked against its SHA-512, `agy.exe` placed in that
  folder, then `agy.exe install`, hidden and ended after 60 s ([the source](../dev/antigravity-install.md)). Its card says the plan under its name ("Google AI Pro or Ultra. The free plan works too, with a smaller weekly
  limit.", from antigravity.google/docs/plans, 2026-11-22) and offers Sign in, which runs `agy acp --login` in a terminal the
  person sees. Whether it is signed in comes from Antigravity's ACP server: `agy acp`, a handshake, then one new session in
  `<data>/agy-check`, read for a session (signed in) or "Authentication required" (signed out); no prompt is sent, and the
  process ends with the answer or after 20 s. The cards ask once when it is picked (a session only when `agy` is found) and again only on
  Check again, never on window focus as for the other two. Each ask leaves one empty conversation in the CLI's own list,
  under that folder; Faber keeps only the verdict. Connected Antigravity cannot answer yet: it is not one of the AIs Faber
  lists or starts (R531).
- A failed install explains the problem and next step in the card, with Try again and the official page together. The same card appears in Settings. A rejected install request also leaves the card ready to retry when no progress event arrived.
- Step 2 presents one choice at a time in this order: look, text size, spacing, motion, AI experience, optional name
  and access to other windows. The three look cards show small previews and the look controls apply their draft
  immediately. Back walks through the questions and keeps the draft when returning to accounts. Enter from a
  question heading or the name field advances. The last Continue saves the appearance, experience, name, any changed
  other-window access and tutorial state in one call. Returning from a refused save keeps the last question open.
  The new conversation shows a receipt 18 px below the composer: the AIs found and what Faber decided (default model, default
  access, a separate copy per task), each a button into its page of Settings, and a Settings button that opens Appearance. The receipt is in memory for this launch and clears on sending. An older install whose appearance lacks a base sees step 2 once.
- The tutorial starts at the new conversation, with an AI connected, while `tutorialDone` is false. A beginner gets three
  cards (Chat, Projects, Follow along); someone who answered "A lot" gets two (Auto, the running list); no answer counts as
  a beginner. A card has Curioso, "n of total", a title, one or two sentences, Next (Got it on the last) and, except on
  the last card, Skip.
  Its entrance starts after the anchor has been measured, beside the element it explains; hidden initial coordinates
  never make the first card fly across the window (`tests/ui/motion.check.ts`).
  A ring and a pointer mark the real element the card is about (`data-tour`). When that element is missing or hidden, such
  as the Projects button below 900 px, the card is centred. The cards for the running button are pinned: that button is in
  the corner and is what they are about, so when the greeting is in the way they still sit under it with their pointer, at
  every width from 720 px, instead of floating in the middle (`placeStep` in `ui/tour.ts`).
- The tutorial is modal: the shell is inert, focus starts on Next and stays on the card, and Esc skips. Finishing or
  skipping saves `tutorialDone: true` and gives focus back to where it was, or to the composer. It never reopens. If the
  save fails it still ends for that window and may show once more at the next launch.
