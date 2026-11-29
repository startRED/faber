# T3 Code and Faber, side by side (2026-11-28)

Status: research, dated. Why Faber's conversation was rebuilt on 2026-11-28 (R593, R596) and what was taken as a direction,
never as code. The owner compared the two apps side by side and called Faber's thread and screens "muito poluídos"; T3
Code showed only the AI's answer and a closed "Worked for 1m 24s ›". The source read is T3 Code's web app (MIT), as
cloned on 2026-11-28, read only; nothing of it was run or copied.

## What T3 Code does that reads cleaner

- **A finished turn is one closed line.** Everything but the final answer (tool calls, thoughts, older messages of the
  run) folds under "Worked for {time} ›": muted, small, no border, a chevron, closed by default. It does not fold while
  words stream, nor when the turn failed or was stopped.
- **Steps read as a sentence.** A run of tool calls is one row ("Ran 3 commands and changed 2 files"); each call, opened,
  is one 24 px line with a small icon.
- **Helpers are one row.** A reply that started subagents shows one compact row: up to three marks overlapping, "3
  subagents", a status line ("2 working · 1 done", zero counts left out), the time from first start to last end on the
  right, a chevron. Opened, one line per child: mark with a state dot, title, one line of progress or result, its state
  and time; a click opens the child's own thread. The model is only in a hover card.
- **System events are almost invisible.** Interrupts, forks and handoffs are a hairline divider with 11 px text; some
  internal events are dropped; errors are banners outside the thread.
- **One live line while it works**, with a ticking "Working for 12s" written straight into the text node (no re-render)
  and a shine on the current step, instead of spinners and several status lines.
- **Sidebar rows are title first.** The right slot is the relative time, or a small state icon and word when the thread
  needs a look; the rest (branch, diff, provider) is a small meta line or a hover card.
- **Restraint in type and motion.** 14 px prose at 1.625, a 46rem column, three weights; folds open and close with no
  animation, height changes are 200 ms, a reorder 150 ms, every animation guarded for reduced motion; panel motion is off
  by default.

## Where Faber is already ahead

- **Proof, not claims.** Checks that ran, files changed with the facts the engine counted, the plan's evidence, the live
  request map with before and after pictures (R589). T3 Code shows what the AI did, not whether it holds.
- **A person who does not program.** Plain words for steps, an answer in the person's language, the cost and time line,
  Auto's reasons. T3 Code is a developer tool.
- **Nothing Faber does by itself is hidden** (R593 keeps R501's guarantee): the exact words Faber sent are one click away.
  T3 Code drops some internal events entirely.
- **Lighter at rest.** Faber's budgets (R125) and no ticking timer in the DOM for finished work.

## What changed in Faber

| Faber before | Now | Decision |
| :--- | :--- | :--- |
| One row per Faber act, each with "· because …" and its own "What Faber said" (six identical rows on the owner's screen) | One closed line per run of acts that counts them ("Faber · 4 reports passed on · asked to keep going ›"); each act, its reason and words one click away, drawn only while open | R593 |
| A Keep going run's acts listed in the thread after its "Worked on its own" block | Inside the block, in order with the turns they started | R593 |
| The same running state said up to five times (top bar, team card, plan line, "Working · updated just now", "1 thing still running · details") | Said once: the top bar and the team or plan; the reply's foot and the details line stop repeating it while the conversation works | R589, R593 |
| Motion on every swap (section switches, list reorders, status text) at 200 to 400 ms | Only arrivals, exits, openings and closings a person must notice, at 120 to 200 ms; switches and reorders are instant | R596 |

What T3 Code does that Faber does not take: a ticking per-second timer on screen (a still screen reading as stuck is
answered by the minute-age of the reply and the stall note, without a timer per frame), the shine animation on the
current step (endless motion on text being read), and hiding the model of a helper behind a hover (a person choosing
between subscriptions needs to see it).
