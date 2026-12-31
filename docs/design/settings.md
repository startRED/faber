# Settings

How the Settings screen looks and behaves. The first run and the tutorial are in [first-run.md](first-run.md).

## Settings

- A search field tops the side navigation. It matches each word of the query against a row's name and line in the screen's language (case and accents ignored) and lists the rows with their section. A result, or Enter for the first, opens its section and focuses the row. The count is announced once, not per key. Escape clears the search, then leaves Settings. Rows come from one registry, `ui/settings-index.ts`, which a check compares with every page; fold contents and per-project rows are not in it: one entry, "Your projects", stands for them.
- About offers Report a problem. Its dialog shows the exact version and environment fields before Open launches the bug form in the external browser; Cancel opens nothing. A recovery notice also offers it with only the newest crash kind, source file and line. No message or path is included and Faber sends nothing.

- Boards 6-20 to 6-25, controls from 7-24: nav 172 to 272 px, 34 px items, a 36 px search box; About ends the list
  (version, tutorial, AI experience, Report a problem, size fold). Manage accounts is inside the opened account. Browser
  has Advanced then Security; Terminal is three selects. Switches 34x20, pills and selects 32 px, buttons 28 px.

- What Faber does by itself: a switch each, grouped before, during, after and around a reply, on by default. Without
  Claude or Codex, ask first, choose while typing, name and learn are off, disabled and say so (`ui/Automatic.tsx`).

- AI and models offers the shared marked model menu for the default in new Chat and Projects conversations. The Antigravity
  group requires a connected account. If a saved model is unavailable, the draft uses Auto until the model comes back.
  At phone widths the Settings navigation wraps above the screen so controls retain the full width.

- Keyboard: Back takes focus; closing restores the opener (composer, Settings or quota). Tab and rings cover enabled controls; the custom color input explicitly carries the shared focus-visible ring to its wheel on macOS too. Choices keep focus through saves and translations. Checked at 720 px.
- Settings replaces the shell. Preferences groups General, Appearance, AI and models, Local models, and Access and security. Tools
  groups Browser, Terminal, Projects and Git, and Voice. App groups Notifications, Shortcuts, Privacy and About. The
  Catalog is the sidebar's tab. The version titles About. The title bar's sidebar button hides the Settings nav. Ctrl comma opens Settings, a vendor quota opens AI and models, and Esc or
  Back to Faber returns to the opener. With native select options open, the first Esc dismisses only those options.
  Sections switch immediately and open at the top, with no animated copies. Each page has a 34 px heading (41 px line), an 800 px
  reading column (Appearance keeps its preview), 32 px between groups and 48 px of bottom space. A fade on the
  window's last 24 px marks more content below. At phone widths navigation wraps above the page.
- One grammar for every section (`ui/controls.tsx`). A group lays out rows under a
  16 px title; each option is a row at least 48 px high, or 60 px with a description: the name and one short line (one line, 70 characters at most) at the left
  and the control at the right, rows divided by hairlines. The longer text of an option unfolds under its row from a small
  round "?" next to the name (`aria-expanded`, `aria-controls`, one accessible name, `set.learnMore`); there is no
  "Learn more" link. A fold (`Fold`) is a row whose title is a button; what is inside it is not in the page while it is
  closed. Switches are native checkboxes with `role="switch"`; segmented controls and selects sit in the control slot; the
  help button and checkbox hit areas use the small-control height token (28 px at standard density); the 20 px switch track uses ink when on. A pending save preserves focus and a refusal restores the saved state. The same checkbox in Catalog keeps its centre aligned with the quick action button using
  the two control-height tokens, without native margins. Forced colours uses the native checkbox so its checked state remains visible. The
  mode menu is a select-only combobox whose open list shows each choice with its own line. Text fields share one class,
  `.field`. Under 960 px the control slot moves under the name.
- Settings uses plain names in all five languages: automatic actions (with "hooks" explained beside the switch),
  Stored copy for saved web results, and named limit periods. The hook hint and help explain that Claude Code keeps automatic actions off outside Full access to protect saved approvals; the stored switch still applies to other backends. Incomplete readings say "at least" instead of a symbol once they are no longer recent (9 minutes on the screen’s clock, which moves once a minute, so never past 10 minutes old); a recent one shows the share as read (R580).
  The account total keeps the shared "in API value" wording and immediately explains the estimate and that it is not a bill.
  Both access menus show every choice's description, with Ask's existing approvals and Full access's file, command and
  internet access stated in plain words. Long security warnings remain. Names and choices: [access.md](access.md). The Full access explanation also says in every language that the AI can bypass approval of project preferences and lessons.
  The permission row's closed details explain the requested CLI policies and their limits; they do not claim machine isolation has been verified.
- Settings has these groups. General starts with *You* (language, name, profile). *Access and security* (the default access: four levels,
  automatic actions (hooks), "Full trust for Faber’s own setup" (one switch with one short line and a "?": off by default; it only skips the cards for the agent’s catalog installs, installed-tool switches, reversible removals and bounded web-search preference changes, and never covers sending, publishing, paying or deleting; it is written only here, and it is not a wall against an agent in Full access, which can edit the settings file as it can edit any file)). Projects and Git keeps the Chat working folder and its recents where their control exists. AI and models has Reply style, Web search and a closed Codex fold with the reasoning summary. Notifications has Notify me and Play a sound. General has startup options and *Updates* (one switch, "Receive previews", off by default,
  for previews, one for each landed change, R636). Changing it checks the selected channel and discards any queued update the new choice forbids.
  Windows rechecks before installing and keeps the download if preparation fails. "Check now" retries immediately. "Full access" is the default for new and
  existing settings; "Ask for everything" keeps the previous behavior. Choices save at once and stay at the saved
  value if the save fails. R107 applies the same default to Chat. Chat uses its chosen canonical folder
  (fixed before the first message), or private per-conversation scratch; deletion/draft cleanup never removes a chosen
  folder. Projects and Git explains the rule and offers the folder choice.
- General ends with *Storage* (`ui/StorageUse.tsx`); the size-by-kind fold is in About. "Where new copies and tools go" shows the effective
  folder, opens the system folder picker with Change and offers Reset to default. A choice applies immediately to new
  project copies and catalog installs, including audio runtimes. Existing project copies stay where they were created.
  `Faber-storage.json` beside the main data folder retains the choice. `FABER_DATA_DIR` overrides it. An unavailable
  choice at startup uses the default with a notice. If the record cannot be read, Faber keeps it and finds existing
  external copies through their saved paths. A drive lost during use stops a new copy or download with a notice.
  On a new installation, Faber asks only when the default drive has under 10 GB free. A folder inside a project (checked
  when chosen), a link, or a system folder (on Linux also `/run` outside `/run/media`, `/tmp` and `/boot`) is refused. Copies on a
  chosen drive are locked in Git, so making another copy while that drive is away never makes Git forget them.
  Accepted limits: a CLI in Full Access, or Antigravity (it runs without a sandbox), can change this record and the
  folder's owner mark like Faber's other records, and the chosen folder keeps the drive's own permissions.
- Storage can show a previously requested tool move, its result and the originals it kept. Faber recovers an interrupted
  move and lets the person cancel a pending one or remove originals. Starting a new move is unavailable in this shell.
- The move runs in the host at the next start, before the engine exists; each host holds `storage-move/start.lock` for
  its life, so no session, kit, install, storage change or other Faber meets a moving tool; the first frame shows "Moving your tools",
  the item number and its bytes. It runs only for the folder still chosen, checked again as a new choice is, with none
  of the chosen folder, its parent or `Faber-storage` in a project. Per tool (`src/projects/tools/moving.ts` has
  the order): copy to `move-staging` hashing and flushing every file and folder, publish, read the source again by
  content, read the copy back where it lies following no link, set the original aside in `storage-move/old/<attempt>/`,
  then write and flush `tools/locations/<id>.json`, the switch. A tool with an update half done, in two kinds, already at
  the destination or whose place something else took stays; one that changed, was held open or did not match stays with
  its reason; lost room (each needs its size plus 256 MB) or a lost drive stops the move. After a crash the next start
  decides by each record as the disk has it (`storage-move/journal.json`): originals with no record go back and the
  copies it published go (nothing else but a copy equal to its original that nobody noted), copies a record names stay, and a copy on a drive that is away waits in `storage-move/leftovers.json` until
  a start reaches it, half a copy in `storage-move/halves.json`. Nothing new moves then, and a move never retries itself. Storage says what moved and what stayed.
- *Tools waiting to go back*: kept by a cut move until their place is free.
- *Old copies of moved tools* shows their size with *Remove* and a second confirm (`storage_move_remove`). The
  originals are out of every folder a tool is found in, so removing them needs no lock and cannot reach a running tool.
  The folder is renamed before it is deleted, so a cut removal still shows its size and finishes at the next one.
- The fold measures the main data folder on opening and "Measure again" (`storage_usage`, bounded, at background priority).
  It shows total and free space, kinds by size and copies by project, including removed projects and loose copies.
  Unreadable sizes say "Unknown". A partial scan says sizes may be larger. Loading keeps old figures and announces
  "Measuring…"; failure offers "Try again". Copy cleanup runs automatically and has no button here. Below 600 px the
  bars go under their rows.
- Reply style is one select row for both AIs in AI and models, before the Codex fold: AI's own way, Short (default, R605), Explained,
  My own words. My own words opens a three-line text field below the row, named by the row's label, limited to 400
  characters. Leaving the field or closing Settings (including Escape while typing) saves trimmed plain text;
  switching away keeps it for next time. Failed saves restore
  the saved choice or text. The short line says it applies from the next message in Chat and Projects; the closed "?"
  explains the limit and that a running reply keeps its style. Like a permission change, a reply-style change applies
  from the next turn of an idle conversation, after the running turn otherwise. The existing settings-change path
  closes idle sessions and retires affected Codex servers; running checks, a scheduled compaction and its continuation,
  messages being sent and Keep going rests still count as work. A stricter access or search choice stops replies under way, so with one working it asks first ("Stop and apply"); a looser one waits for the next reply, and the page says so, then says idle conversations start fresh. A queue left by Stop stays saved but does not keep a
  retired session alive; sending it later starts a session with the new settings. A pending compaction and its
  continuation follow the
  conversation across session replacements, including an automatic correction after failed checks. The next launch
  resumes the history with the latest style
  through a new Claude Code process or a fresh Codex app-server. The old session closes when its work ends, also after
  Stop, a check result, Keep going ending by itself or being turned off, archive or a quota stop. The shared running-state
  refresh handles that cleanup; removing a conversation closes its session too. The old server closes with its last
  session. Replacing a session for the next message lets background commands finish on the original driver, including
  commands announced after replacement: their output and Stop still belong to that driver;
  an old thread waiting for that shared server to close does not keep the current idle session alive.
  No new motion or restart prompt.
- Projects and Git lists "Your projects"; opening one shows its pause, rules, model and access, goal fixing and checks ([project controls](project-controls.md)). Skills and tool servers are in the sidebar's [Catalog](catalog.md) tab.
  Refreshing a project's saved data retains its open card, unsent check editor and keyboard focus by project identity;
  removing an earlier project cannot transfer those controls to another project. Saved copy preferences still update.
- Permission choices and their safeguards are described in [permissions.md](permissions.md).
- Appearance is a draft, in the same cards and rows as the other sections. The first card, Look, has the six looks as small
  live renders (one look card, shared with the first run) and the accent with a hex field; the second, Text and layout, has
  the background (each colour with its name beside it), the two fonts, text size, density, corners and motion. A closed
  "Advanced" fold holds the measured contrast of text, faint text and the accent, the three effect switches, the fixed-meaning colours and the theme file. The controls
  change the draft, and the preview panel on the right wears the answer of `preview_look`. The panel
  says "Not applied yet" until "Use this look", which sits in a bar that stays in view. "Back to default" returns the
  draft to Dark Room. The three meaning colours are shown read-only, with their shapes and words.
- A refused accent, or a look with a failing pair, shows its sentence in the bar and "Use this look" stays as it was; a
  refused accent puts the draft back to the last one the shell accepted.
- An account counts as connected only when its CLI says someone is signed in; an installed CLI that says nobody is, or
  that cannot answer, is shown as such. The check runs each time the section opens.
- The preview draws the effect of the new conversation (a still picture of the beam, the loom or the line) and the two
  lights, so each of the three switches shows what it does before "Use this look".
- A theme file is written beside its destination and renamed over it only when the whole write worked, so a full disk
  leaves an old file as it was. A failed read or write shows words of Faber's own, never the system's.
- "Manage accounts" opens the account cards alone. Closing them (or Esc) brings Settings back on the same section, with
  the draft that was not applied. An install failure explains what happened and offers Try again and the official page, including when the request fails before reporting progress.
- Account limits use the engine's sanitized quota windows, including control-only subscription readings before any model turn. Missing windows keep the existing unavailable state; no account credentials reach the screen.
  The model picker refresh shares one isolated Codex process with this account reading. The account and limits update as
  soon as those two requests settle, even if the model list is still waiting; a reply received before the deadline is kept
  if another request fails or never answers.
- Antigravity has a card in Accounts and limits when connected. It shows the tier name and the same quota bars as the
  other accounts, labeled with their shared model group and reset window. The sidebar shows its tightest live window and
  names the others in the tooltip. A CLI without a valid quota reading still shows the existing no-reading state.
- Accounts and limits has one card per AI: its mark, name, a line per part a tool update broke ([tool-updates.md](tool-updates.md)),
  the plan with its first letter capital, and one status word in a pill that is amber only when a window is really near
  its limit (C002; fast use is said calmly). Then one row per quota window the vendor has reported (name, used share, a
  bar with a mark at the share of the window's clock time gone, and the reset time in days and hours, such as "3 d 13 h"); an old reading, or none, has no bar and reads "No reading yet", and the card says once, above its spend line, to check the limits with the provider. The card ends
  with Faber's own spend today in API value, written the language's way with two decimals. Every note about how the
  figures are read (counting delay, shared account, incomplete meters, learning, foreign use, extra usage, each window's
  projection and age) is behind one "Details" fold per card. Inside it, a second fold shows the last 30 days of Faber’s API value as daily bars and explains that replies of unknown cost are excluded. "Manage accounts" appears once in the section. After the cards comes one more card titled "Auto", with one row, "What Auto learned": a Forget button (it reads "Forgotten" for 2.5 s and cannot be pressed twice; an error shows under the row). It sits here because Auto's picks follow these limits.
- Browser has one Blocked sites row: one short line, details behind its ?, a field limited to 253 characters and Add, then the saved hosts with a named Remove button each (at most 50). Removing returns focus to the add field. It blocks hosts and their subdomains in Faber’s browser only.
- Privacy has an "Other windows" group, the key (R586). "Let the AI see other windows" is a switch, off by default; its line says what is on screen goes to the AI, and its ? says it is the AI of the person's own subscription and that text on screen written to trick an AI can try to steer it. "Kept out of reach" has the Blocked sites grammar: an add field of 128 characters and Add, then one row per program with a named Remove, quiet until it is pointed at or focused (at most 100), or one line when the list is empty. It starts with password managers, authenticators, disk encryption and key tools, a finance app; the engine keeps each entry's file name in lower case. A failed save keeps the typed name. Both are Person reach only (`PERSON_SETTINGS`). On while the Catalog's computer control is not installed, a line says so and its button opens that item. Search offers only rows the page draws now.
- [Computer control](computer-control.md) reads the key and the list. Accepted limit, as for Full trust: in Full access an AI can edit `settings.json` like any file the person can.
- Privacy then has three statements: no telemetry, history stays on this PC, and Faber never reads the CLI logins.

## Known incoherences

- Blocked sites are checked for each navigation callback the platform reports. The platform can omit redirect hops.
