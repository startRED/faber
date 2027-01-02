# Permissions and trust

What an AI may do without asking. Each conversation has its own access level; a request outside it becomes a card, and what only the person may decide never comes from an agent, a page or a file.

## Code

- `src/engine/answer.ts`: decides each request: refused, allowed by a rule, or a card.
- `src/engine/approvals.ts`: the mode of a conversation, its grants and its cards. Its parts are in `src/engine/approvals/`.
- `src/engine/approvals/boundary.ts`: how far an action reaches, links in its path included.
- `src/engine/parked.ts`: requests refused while nobody could answer, shown later.
- `src/engine/settings_change.ts`, `src/engine/project_settings.ts`: the one setting an agent may ask for, and whether a project's own settings load.
- `src/store/permissions.ts`, `src/store/trust.ts`: the folders and the sandbox of a session, and what the person approved of a project.
- `src/host/reach.ts`, `src/host/dispatch.ts`: who may send which command. One rule for the screen, the command line and agents.
- `src/core/browser/mask.ts`: what never reaches an agent from a page.
- `ui/Ask.tsx`, `ui/PermissionDetails.tsx`: the cards.

## Depends on

- [drivers](drivers.md): each program has its own sandbox and its own way to ask.
- changes: a separate copy changes what a session may edit.
- [engine](engine.md): every command passes the same table before its module.

## Careful

- This is a change that needs a review by somebody who did not write it; two when it is about security.

## Pages

| Page | Read it when |
| :-- | :-- |
| [permissions](../../docs/design/permissions.md) | Permission choices and safeguards |
| [access](../../docs/design/access.md) | Each conversation's own access level: the chip, the default and how grants follow it |
| [copy-access](../../docs/design/copy-access.md) | What a session may edit and run inside a conversation's separate copy |
| [security-r97-review](../../docs/security-r97-review.md) | The verified security review; its R121/R124 section is kept current |

## Checks

`tests/node/engine/approvals.test.ts`, `tests/node/engine/access_stored.test.ts`, `tests/node/engine/parked.test.ts`, `tests/ui/permissions.check.ts`, `tests/screen/scenarios/permissions.ts`

## Decisions in force

Search [the decisions](../../docs/decisions.md) for the number before you go against one.

- R97: Projects default to Don't ask, hard blocks stay.
- R107: Chat has no permission prompts either.
- R121: Don't ask means full access, no sandbox.
- R124: Faber's own requests never run person's hooks.
- R140: five permission modes, Full access default.
- R499: every command names who may send it.
- R545: Full access can forge approval records.
- R546: guarded Claude with command grants can forge approvals.
- R564: Full access never refuses, few files stay closed.
- R575: kept "never touch path" rule is really enforced.
- R585: AI operates Faber except sign-in, money, permissions.
- R587: Full access runs ask commands without cards.
- R598: repository's Claude settings and hooks do not load.
- R617: access level is set per conversation.
- R623: Windows guarded Claude modes offer PowerShell, not Bash.
- R644: Full access holds no step for plan contract.
