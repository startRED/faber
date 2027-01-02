# Drivers

Faber runs the official programs of each AI, unmodified and signed in by the person. A driver turns what one of them says into the same events for all, so nothing above this part asks which AI is running.

## Code

- `src/contract/driver.ts`: the one shape of a driver. A new AI is a pure reader and a thin session behind it.
- `src/drivers/claude.ts`: one long-lived process for each conversation.
- `src/drivers/codex.ts`: one shared process for each area, a thread for each conversation.
- `src/drivers/agy.ts`, `src/engine/agy.ts`: Antigravity, one process for each conversation.
- `src/drivers/persona.ts`, `src/engine/reply_language.ts`: what every AI is told before the person's words. memory says what else a project adds.
- `src/engine/sessions.ts`: starts, keeps, warms and ends those processes. Its parts are in `src/engine/sessions/`.
- `src/engine/cache_health.ts`: a local line for each turn that hardly used the prompt cache.
- `src/engine/pick_up.ts`: goes on with a session the person started in a terminal.
- `src/store/cli.ts`, `src/store/install.ts`: finding and installing the official programs.
- `src/host/codex.ts`, `src/host/antigravity.ts`, `src/host/tools.ts`: what a driver needs of this PC, and the tools of Faber a session is offered.
- `src/core/failure.ts`, `src/core/sentinels.ts`: which kind of failure ended a turn, and what an update of a program broke.
- `ui/Setup.tsx`, `ui/SignInCard.tsx`, `ui/Accounts.tsx`: install, sign in and check an account.

## Depends on

- [permissions](permissions.md): decides each request a program makes, and the mode it starts in.
- local-models: a model on this PC answers through Claude Code's own program.
- [catalog](catalog.md): the skills and tool servers a session starts with.
- [engine](engine.md): processes start without a shell, through the native addon.

## Careful

- Never read, copy or log a sign-in file or token. Account questions go through the program's own commands (`src/drivers/account.ts`).
- Prove a reader with recordings in `tests/fixtures/`, never with a live program.

## Pages

| Page | Read it when |
| :-- | :-- |
| [shared-codex-service](../../docs/dev/shared-codex-service.md) | Controlled shared-service recovery, Windows resource samples and memory budget |
| [cli-qualification](../../docs/dev/cli-qualification.md) | Nightly unauthenticated CLI candidate contracts, bounded metadata receipts and missing compatibility evidence |
| [antigravity-cli](../../docs/dev/antigravity-cli.md) | How the Antigravity CLI behaves, recorded: output events, approval, resume, isolation, MCP, quota |
| [antigravity-folders](../../docs/dev/antigravity-folders.md) | What the Antigravity CLI lets Faber refuse before it happens, and what stays unprotected |
| [antigravity-session](../../docs/dev/antigravity-session.md) | How Faber runs an Antigravity conversation: start, modes, stop, resume, tools and what it cannot do |
| [antigravity-install](../../docs/dev/antigravity-install.md) | How Antigravity installs its CLI, read from its own installer, and how Faber does the same |
| [cache-router](../../docs/product/cache-router.md) | The prompt cache and the routers, measured on the real CLIs |
| [tool-updates](../../docs/design/tool-updates.md) | What a tool update broke: the line on its account card, the rows read from each tool's start report |

## Checks

`tests/node/drivers/claude_session.test.ts`, `tests/node/engine/sessions.test.ts`, `tests/ui/setup.check.ts`

## Decisions in force

Search [the decisions](../../docs/decisions.md) for the number before you go against one.

- R9: works with Claude, Codex, or both.
- R28: subscription sign-in first, Faber never sees keys.
- R34: only approved CLI versions are used.
- R87: detect plan itself, Codex stays on subscription.
- R482: Antigravity joins as third AI through official CLI.
- R531: Gemini through agy is third Projects AI.
- R581: call the third AI Antigravity, never Gemini.
- R638: makers' own CLI tools work inside Faber.
