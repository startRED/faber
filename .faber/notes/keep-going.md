# Keep going

What Faber does by itself after a turn: go on with a list, come back from a wait, or pick up work that something cut. Each of these sends a message nobody typed, so each has a limit and a way to stop it.

## Code

- `src/engine/waits.ts`: reads the end of a turn and picks at most one thing to go on with. Its parts are in `src/engine/waits/`.
- `src/engine/keep_going.ts`: the list the person leaves running. `src/engine/dry_run.ts` ends it when turns deliver nothing.
- `src/engine/wait.ts`: a wait an agent declared, on a report, a pull request or a time. It is saved and returns once.
- `src/engine/command_wait.ts`: a turn that ended while its own background command still runs.
- `src/engine/carry_on.ts`: sends the agent on when it stopped before the job was done and asked nothing real.
- `src/engine/overload.ts`: a busy service or a lost connection, tried again after a rest in the same reply.
- `src/engine/silence.ts`: a reply whose AI says nothing for too long is stopped.
- `src/engine/resume_cut.ts`, `src/engine/closed.ts`: work that closing Faber cut.
- `src/engine/clock_offset.ts`: the person's own time zone, for waits that name an hour.
- `ui/KeepGoingNote.tsx`, `ui/RecoveryNotes.tsx`, `ui/keep-going.ts`: what the person sees of it.

## Depends on

- [conversations](conversations.md): owns the turn and the queue. A message of the person always goes first.
- [auto](auto.md): says whether an AI has room, and when a spent quota comes back.
- [checks](checks.md): a closing box that says done is what ends a list.
- helpers: a lead waits for its helpers through the same waits.

## Pages

| Page | Read it when |
| :-- | :-- |
| [keep-going](../../docs/design/keep-going.md) | Keep going: the chip, the quiet lines, the quota warning, the running row and the summary on coming back |
| [autonomy](../../docs/dev/autonomy.md) | Delivered wait repairs, real and controlled proofs, installed-app status and remaining recovery work |

## Checks

`tests/node/engine/keep_going.test.ts`, `tests/node/engine/wait.test.ts`, `tests/node/engine/carry_on.test.ts`, `tests/ui/keepgoing.check.ts`, `tests/screen/scenarios/waits.ts`

## Decisions in force

Search [the decisions](../../docs/decisions.md) for the number before you go against one.

- R199: Keep going sends next turn by itself.
- R216: Keep going waits or switches AI on quota.
- R559: resume a cut reply once per cut.
- R603: carry on by default when done-when exists.
