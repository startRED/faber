# First run and tutorial

How the first run's one screen and the tutorial look and behave. The Settings screen is in [settings.md](settings.md).

- On a new installation with no saved data, when the default drive has less than 10 GB free, a modal offers to move Faber
  to another disk or keep the default, before the first run's question. The first run must still be due. Where Faber
  cannot move, Change picks the folder for new copies and installs. The choice also lives in Settings > General > Storage.

- The first run is one screen with one question (board F01, R618), in a window with no sidebar, no frame and no steps; the
  title bar says "First run". It is a modal dialog: its heading takes focus when it opens, and Esc and the shortcuts of the
  shell (Ctrl N, Ctrl comma, Ctrl period) do nothing until a button is used. The column is 640 px wide and centred.
- "How do you want to start?" with "You can change the profile later." under it, then three radio cards (a ring, the name, one
  line): Chat only (the tools stay closed until needed), Chat and browser (picked, marked Recommended: the preview opens when
  the app runs) and Chat, browser and tools (the preview, and the terminal when a project's AI starts a command). An install
  from before the question has no profile and opens nothing by itself. What opens by itself never takes the focus, waits
  while the person types, and stays out of the Catalog, focus mode, a view already open and a narrow window. Arrows move
  the pick and the focus and wrap; Tab stops once, on the picked card; Enter on a card or the heading continues.
- Under a line, the foot: "Default access: …" names the access new conversations start with by its level (Full access
  unless changed), one line under it says what that level lets the AI do (the level's Settings hint) and that Settings
  changes it, since nobody is asked, and "Customize installation" is folded under both; Continue with its Enter key is on the right. The profile
  never changes the access.
- "Customize installation" opens the account cards under the foot; they are not in the page while folded, so nothing is
  checked until the person opens them. The cards are 70 px with a ring (a check when picked), the name and one line about
  the plan it needs. Choosing only checks the account. Installing or signing in still needs its own action, and the card
  scrolls into view when its actions appear. Opened later, from the no-AI state or from Settings, the same cards are a plain
  dialog with only a Close button. They save `setup` and nothing else, so reconnecting an account never restarts the first
  run or the tutorial.
- While waiting for sign-in, the card keeps Sign in beside Check again so a closed terminal can be reopened.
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
  under that folder; Faber keeps only the verdict.
- A failed install explains the problem and next step in the card, with Try again and the official page together. The same card appears in Settings. A rejected install request also leaves the card ready to retry when no progress event arrived.
  A sign-in that does not start and a status check that fails say what to do and keep a button for it (Sign in, Check
  again). Details shows only words from outside Faber, never one of its own keys. If it fails again, the person is told to quit Faber
  from the icon by the clock and open it, since closing the window leaves it running.
- Continue saves the setup decision (`skipped` with no AI connected, so the sidebar later offers another AI), the profile
  and the tutorial state in one call and opens a new conversation; a refused
  save keeps the screen open with the error. The look, text size, name, AI experience and access to other windows keep
  their defaults and live in Settings.
  The new conversation shows a receipt 18 px below the composer: the AIs found and what Faber decided (default model, default
  access, a separate copy per conversation), each a button into its page of Settings (the profile and "Adjust profile" open General).
  With no AI connected it waits: "All set" never stands under "No AI connected". The receipt is in memory for this launch and clears on sending.
- The tutorial starts at the new conversation, with an AI connected, while `tutorialDone` is false. A beginner gets three
  cards (Chat, Projects, Follow along); someone who answered "A lot" gets two (Auto, the running list); no answer counts as
  a beginner. A card has Curioso, "n of total", a title, one or two sentences, Next (Got it on the last) and, except on
  the last card, Skip.
  Its entrance starts after the anchor has been measured, beside the element it explains; hidden initial coordinates
  never make the first card fly across the window (`tests/ui/motion.check.ts`).
  A ring and a pointer mark the real element the card is about (`data-tour`). When that element is missing or hidden, such
  as the Projects button below 900 px, the card is centred. The cards for the running list point at the foot of the
  sidebar, where the "Running now" button shows while something works (`data-tour="run"`: a new chat has no top bar, board
  2-04), so their words name the place and never "this button". They are pinned: they sit
  above the tray or beside it with their pointer on it, and below 900 px, where the sidebar is behind its button, they are
  centred (`placeStep` in `ui/tour.ts`).
- The tutorial is modal: the shell is inert, focus starts on Next and stays on the card, and Esc skips. Finishing or
  skipping saves `tutorialDone: true` and gives focus back to where it was, or to the composer. It never reopens. If the
  save fails it still ends for that window and may show once more at the next launch.
