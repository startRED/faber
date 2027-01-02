# Auto, quota and cost

Which AI and model answers, how much of each subscription is left, and what the work cost. Auto asks a small model what the request is, reads a measured table, then weighs the quota of this moment.

## Code

- `src/engine/auto.ts`, `src/core/route.ts`, `src/core/route/profiles.ts`: the read of the request and the measured table.
- `src/core/router.ts`: which model answers, and why. Pure, so a test gives it any quota.
- `src/engine/routing.ts`: the accounts, the quota windows and moving work to another AI. Its parts are in `src/engine/routing/`.
- `src/core/budget.ts`, `src/core/cadence.ts`, `src/core/learn.ts`: pace of a window, when to read it, and the person's own week.
- `src/engine/quota_watch.ts`, `src/store/ledger.ts`: fresh readings without a model call, and where they are kept.
- `src/engine/recovery.ts`: a turn whose account ran out goes on elsewhere, or when the quota is back.
- `src/engine/expiring_quota.ts`, `ui/ProjectGoals.tsx`: quota about to expire pays one short look at a quiet project.
- `src/engine/usage_view.ts`, `src/engine/unbounded.ts`, `src/store/budget.ts`: cost of each answer and the spending ledger.
- `src/store/auto_learned.ts`: the small nudge Auto takes from what the person redoes.
- `ui/ModelMenu.tsx`, `ui/QuotaCard.tsx`, `ui/TopMeter.tsx`: the choice, the quota warning and the meters.

## Depends on

- [drivers](drivers.md): the readings and the figures of a turn come from each program.
- [helpers](helpers.md): picks the AI of a helper from the same table.
- keep-going: waits for the quota this part says will return.

## Careful

- Credits and pay per use are the person's money: `src/engine/routing/paid.ts` stops a turn that began to spend them without a yes.

## Pages

| Page | Read it when |
| :-- | :-- |
| [models](../../docs/product/models.md) | Auto, model choice, or how the CLIs are driven |
| [auto-task-guide](../../docs/product/auto-task-guide.md) | Auto's router: the task guide, well-defined against open work, the makers' guidance it follows |
| [quota-pacing](../../docs/product/quota-pacing.md) | Auto's quota pacing, quota readings and their measurements |

## Checks

`tests/node/engine/routing.test.ts`, `tests/node/engine/recovery.test.ts`, `tests/node/engine/quota_watch.test.ts`, `tests/ui/quota.check.ts`, `tests/ui/models.check.ts`

## Decisions in force

Search [the decisions](../../docs/decisions.md) for the number before you go against one.

- R85: no login sharing, outside use still counts.
- R86: never spend paid credit without asking.
- R90: measure Faber's spend as API-equivalent cost.
- R102: Auto picks effort, manual choice always passed.
- R240: every amount is shown "in API value".
- R404: Auto learns from redos, says so on screen.
- R562: Auto starts at makers' model and effort.
- R567: Auto reads first message; quota only brakes.
- R568: wording raises effort, never a bigger model.
- R569: Claude leads visual work when quota allows.
- R580: fresh quota shows exact share, read more often.
- R592: unused weekly quota carries over daily.
- R612: Auto judges each later turn by its work.
- R620: model picks follow Artificial Analysis scores.
- R632: readings over 30 minutes say "up to".
