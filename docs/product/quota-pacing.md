# Auto quota pacing

How Auto paces the shared quota, and what was measured about it.

## Auto quota pacing

Auto prices the per-task runs of Artificial Analysis's Intelligence Index v5.1 (read 2026-12-21),
using rounded intelligence and coding scores, seconds per task and US$ per task. The class floors and exclusions
are in [models.md](models.md#auto-a-blind-router). Spare quota buys one rung within 600 seconds per task, or 1,200
for hard-or-higher code, non-easy math and expert-or-higher work where quality matters (code, math, research).
Frontier can step to summit (61/60), currently Opus high, only through spare quota or the existing learned rung;
no verdict lands there directly and nothing steps above it. Visual work (pages, interfaces, animations, videos made with code) stops at hard and takes no spare-quota step or learned rung (R568); Claude leads it while its quota has room, and near its limit or running fast Sol leads with the `low` or `fast` note (R569). Multipliers, gates and learned adjustments keep their rules.
The strongest sufficient row within 15% of the cheapest factored price wins if neither score falls and one improves,
within the task's time cap. Easy/medium chat permits slower quality upgrades within its eligible 450 s pool.
Ties favor lower price then shorter time. This includes token-read cost and learned weights.
Medium chat uses a 31 intelligence floor and
excludes rows over 450 s when a sufficient row within 450 s exists. At neutral factors medium work, chat included and math
aside, uses Sol low, Sonnet low with Claude alone, or Terra medium on an account without Sol 6.2. The concrete easy/medium/hard task guide, unchanged
scope/check contract and stronger-answer order are in [auto-task-guide.md](auto-task-guide.md):
below high raise effort first, then compare that row against the cheapest stronger model by
price and time. Sources read 2026-11-11: [Anthropic task guide](https://claude.dev/blog/which-claude-model-should-you-build-with/),
[Anthropic cost guidance](https://platform.claude.com/docs/en/about-claude/models/optimizing-for-cost-and-intelligence),
[OpenAI models](https://developers.openai.com/codex/models) and [reasoning](https://developers.openai.com/api/docs/guides/reasoning).

Auto requires billing confirmed as a subscription before any user, router or summary request. The same quota gate
checks every dispatch and rechecks waiting requests; plan checks spend no quota. Unknown billing is denied. An API key,
auth token, Bedrock, Vertex or Foundry switch, or an `ANTHROPIC_BASE_URL` other than the default endpoint in Faber's own
environment makes Claude billed per use; the default endpoint a Claude Code session passes to Faber opened from it does
not, and the CLIs Faber starts never inherit that session's marks (`CLAUDECODE`, its session ids). A turn moved because
its AI may be billed per use says so, never that its quota ran out. The shell
starts account watching before Auto, and the screen supplies the local UTC offset on start and each minute. Vendor-wide
windows pace the whole shared account; family windows restrict only that family. Each 24-hour day started in a weekly
window adds exactly one seventh of its quota to the cumulative allowance, measured from that window's reset. Unused quota
on earlier days carries forward until the weekly reset (R592, replacing R88). Auto starts raising prices above neutral
at 90% of the accrued allowance. Spare-quota upgrades from a weekly window require more than two days' worth of
unused room, and the learned shape still sizes the discount. Shorter windows still use that shape, and the existing near-limit and
exhaustion guards still apply. The sidebar tooltip shows today's available share, the accrued allowance less reported use,
floored at zero, with the existing counting note when the reading is provisional. Paid-fallback evidence survives
restart, and missing evidence remains possible. Approval for
paid credits is bound to one conversation, reply and vendor, is consumed by that dispatch, and cannot authorize an
auxiliary request or bypass unknown billing.

Quota readings never ask a model anything (see "Quota readings that stay current" below). `budget.json` stores bounded quota history, metered spans, learned whole-account shape, explained model weights and
own spend. User turns, routing and hand-over summaries count in Faber's own API-equivalent USD, including cache
reads and writes. Percentage changes and shared-account credits never become Faber's own dollars. Codex prices each
request's token delta at its context tier; a multi-request turn does not inherit a long-context fee just from its sum.
Incomplete meters show a lower bound and cannot teach weights or plan size. Idle account movement is flagged as foreign,
even below the two-point resolution of the numerical outside-use estimate. Own-cost learning accepts only explained,
non-overlapping stretches; the weekly shape continues to describe the whole account. The spec's R89/R90 sections are
in `docs/history/superpowers/specs/2026-10-11-auto-quota-pacing-design.md`.

When included quota runs out, Auto tries another eligible profile once, carrying the conversation and partial reply;
long histories use a bounded, tool-free summary. It waits only for a usable reset within six hours, with guarded
resumption, Stop and shutdown cancellation. A pinned vendor asks before moving. The composer retains an unsent request
and its attachments without overwriting newer input; explicit resumption clears only the matching restored draft.
Settings separates whole-account bars from Faber's own spend and explains foreign use, incomplete meters and billing.

### Quota readings that stay current

Both vendors' counters are read by commands that answer locally, so a reading costs no model tokens. A PC with
`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` set keeps Claude Code from fetching its limits, so both of its readers run without that variable and
turn telemetry, error reports and updates off by name instead ([issue 770](https://github.com/startRED/faber/issues/770)):

- Claude Code: a control-only stream sends `initialize`, then `get_usage` with `skip_behaviors: true`. No user message,
  model request, transcript scan or saved session is needed. The correlated successful reply must confirm zero session
  cost, no model usage, available plan windows and a present `model_scoped` array. Window
  utilization is a percentage, with a UTC ISO reset timestamp. This experimental contract is documented by SDK 0.3.312 (paired with CLI 2.1.312); unsupported commands or
  invalid/missing windows retain the previous reading. Synthetic `tests/fixtures/claude/usage-control.jsonl` models that
  contract; it is not an authenticated capture. Plan checks and scheduled refreshes both use this reader first (half a
  second; the text command reads every transcript, about 14 seconds). The text command runs only when the CLI does not know the
  request. When it knows it and has nothing new, the text could only print an old copy, so it is skipped. An answer from the CLI's own
  file (up to an hour old, given as if new) carries the old time in `seven_day_breakdown.as_of` and no `limits`: past 5 minutes it is
  no reading, so the age on screen stays true. A reading that told nothing waits 15 minutes for the next, since the server limits how
  often an account may ask (HTTP 429, up to an hour). The text command is `claude -p /usage --output-format json` (isolated, no session saved).
  `/usage` is a local
  command; the result reports `num_turns` 0, zero tokens and zero cost, and Faber checks that on every reading: if a CLI
  version ever answered it with a model, the result is thrown away and `/usage` is never run again. Its text gives the session
  and weekly percentages; the reset times are printed in the PC's own time, which the screen's offset converts. A reset time
  within two minutes of the one already held is the same window (the stream prints seconds, `/usage` the minute).
  Claude Code 2.1.307 and later print no percentages there (only what contributes to the limits). The structured slash
  report exposes only the server
  `limits[]` rows, which may be null even for a subscriber. The control reply instead exposes the named windows. If both
  local readers yield no windows, the same scheduled reading may send one tiny request instead (`account::claude_probe`):
  cheapest model, no tools, no skills, one turn, about 500
  cached tokens (US$0.0001 at list price, measured 2026-10-28). Its rate-limit event carries both windows. A probe that failed
  or cost over US$0.01 is no reading; it is never stamped as zero-turn evidence for R131 and never counted as Faber's own
  spend. The probe runs only when `/usage` says the login is on its subscription, extra usage is not running, and a turn or
  probe of the last hour said extra usage is off, so a request past the limit is refused, not charged. With nothing known
  it waits for a real turn to say so, and a probe that gave no clean reading holds the next until newer word. Left open:
  extra usage switched on within that hour while a window is out, one probe under its US$0.005 budget, whose own event
  then stops the next.
- Codex: `account/rateLimits/read` on a short-lived `codex app-server` (handshake, the two reads, nothing else).
- A successful scheduled reading also refreshes the ledger's confirmed no-model evidence. A failed reading or any result with model turns, tokens or cost never refreshes that evidence.
- During Faber's own requests both CLIs already send their windows with the stream (Claude's rate-limit events, Codex's
  rate-limit updates); those go through the same recording.

When it is read (`src/core/cadence.ts`, tested with a fake clock): on start, then every 15 minutes whether the window is
visible or hidden (the owner’s ceiling is a reading never more than 30 minutes old). A vendor still counting Faber's own use
(a turn of it running, or work that ended in the last 30 minutes and is not counted yet) is read after its debounce gap
instead of the 15 minutes, when a known window expires or its reading is older than that gap, so a turn whose own stream keeps the readings
fresh starts none (R580). The 30 minutes bound an account whose readings keep failing and never settle.
A turn that runs for hours is read at the gap for as long as it runs. With no turn running, a Faber whose last request
ended more than 30 minutes ago reads no more often than before. Three things may ask for an earlier
reading: a request that ended, the window gaining focus, and the PC waking up (a loop that was not heard from for 90 seconds
slept). All three share ONE debounce per vendor: no reading sooner than 5 minutes after the last one for Claude Code (whose
reading starts a heavy Node process, about 12 CPU-seconds and 330 MB for a few seconds) and 1 minute for Codex (about 1
CPU-second), whatever caused the last one. The timer counts from the last reading too. A sleeping PC reads nothing.

Reads are short-lived, hidden (no console window, no shell), one at a time per vendor (a marker lifted by a guard, whichever way
the read ends), and a failure leaves the old reading in place. Windows creates them below normal priority
(`BELOW_NORMAL_PRIORITY_CLASS` in the creation flags; never idle, which a PC with every core busy starves: a status check took
over 45 s at idle and 1.6 s below normal, so every AI read as not connected and all conversations waited, 2026-12-06); elsewhere there is no safe way to
lower the priority from Rust (it would need unsafe code, which Faber keeps to one Windows file), so they run at normal
priority. `/usage` is accepted only after a clean exit, `is_error` false, and every metering field present and well typed
(`num_turns`, the four token counts, the cost); a missing field is no reading, never zero, and any model work makes it `Spent`.
The reset times it prints are parsed defensively (ASCII am/pm only, minutes 0 to 59, hours 1 to 12, days 1 to 31, checked
arithmetic), because the text comes from a program Faber does not control.

The vendors count with a delay (docs below, "Quota lag, measured"). Faber therefore keeps, per vendor, its own requests (`Work`
in the ledger). A request is pending for a window from the moment it ends until that same window has been read after it ended plus
the lag: reading another window settles nothing, and time alone releases nothing, so when every refresh fails the floor stays up.
Pending requests are never dropped; past 100 the oldest are folded into one record that keeps their convertible points and the
latest end. While anything is pending, or a turn of the vendor is
running (for decisions as well as for the screen), the reading is marked "still counting" and no discount is believed on it.
On screen the marker is in the tooltip and for screen readers; the share itself is shown as read while its reading is
recent (9 minutes on the screen’s clock, which moves once a minute, so never past 10 minutes old) and reads "at least" on a
reading still counting that is no longer recent, or that has no time or is over a minute ahead of that clock (the system clock went back) (R580),
and on any reading older than 30 minutes, two timed readings: the account may have been used outside Faber since (R632).
Where the window is the one the conversion was measured on and the request’s model has a measured points-per-dollar (the
learned weights), the unreported share is added as a separate estimate (cost x points per dollar, minus what the reading has
already risen since the work began, taken off only when all the pending work is convertible). Work that cannot be converted adds
nothing to the number but never takes the known part away. No conversion, no number. Decisions use the reading plus that
estimate as a floor. The floor is only computed for the primary window (the shortest vendor-wide one: Claude’s five hours,
Codex’s week); other windows stay as read, so admission on them can run slightly past what a settled reading would allow.

"Running low" is said only when a vendor-wide window is past 90%: under one day of the daily line (R592: 100% / 7 = 14.3%) is
left. Being ahead of the line is said as "being used fast this week" and never as running out, in the answer’s note and in
Settings alike.

### Antigravity

The ACP account check reads the plan from `session/new` without calling a model. Google AI Pro and Ultra confirm
subscription billing. An unknown tier leaves billing unconfirmed and Auto applies its ordinary subscription gate.

Antigravity 1.5.14 and later stable 1.x releases support the official structured `agy -p /usage --output-format json`
command. Faber checks the version first, accepts only a successful local command with no conversation, turns or tokens,
and keeps the known model-group buckets with valid shares and future resets. Unavailable, disabled or unrecognized
buckets supply no number. The sidebar shows the tightest live group for Antigravity, and Accounts and limits names each
reported group and window. No group is treated as an account-wide limit. The driver still reports exhaustion separately,
until the reported reset or for one hour (`AGY_BACKOFF`) if no future reset was named.

### Quota lag, measured

Measured on 15/10/2026 with a 3-minute poller over 90 minutes (both zero-token sources) plus one deliberate Codex run; the
full table and method are in the maintainer notes (`pesquisa/quota-lag.md`).

| Source | Measured lag | Window Faber assumes |
| --- | --- | ---: |
| Claude Code `/usage` | session counter within one poll (3 min) of work ending; weekly counter seen rising 4.1 min after the last request | 10 min (`LAG_CLAUDE`) |
| Codex `account/rateLimits/read` | weekly counter rose 45 to 46 and was seen 29 s after a turn ended | 5 min (`LAG_CODEX`) |

Both are bounds, not physics: the percentages are whole numbers and the poll was every 3 minutes. The vendors do not make the
owner’s 30-minute ceiling impossible. Slow movement seen while Faber is idle is more likely use from the same shared account
elsewhere than a late counter. Points per dollar are not measured for every model; where they are unknown only the
"still counting" marker shows.

### Synthetic monthly acceptance

`tests/node/core/pacing_simulation.test.ts` runs four weeks with 200 deterministic seeds, busy weekday usage, shared-account use and
a burst. Both modes use the same gate and synthetic capacity: US$190.10 for the smaller vendor, US$760.40 for the larger
(100 and 400 old cost units, each US$1.901). The results below describe the original 2026-10-12 profiles;
they are historical measurements, not a rerun of the 2026-11-10 table.
The simulation provides ideal fresh readings; it does not model real account latency or establish a live guarantee.
Those results came from the Rust test of the same simulation, run by hand on 2026-10-12.

| Measure | Pacing on | Pacing off |
| --- | ---: | ---: |
| Mean exhausted hours per four-week run | 0.135 | 0.900 |
| Seeds with any vendor exhausted in four weeks | 2.0% | 14.5% |
| Median unused share of the larger quota at reset | 2.5% | 0.9% |
| Mean profile IQ + agent score on the tasks that matter | 81.42 | 80.58 |
| Dropped task share | 0.597% | 0.151% |
| Mean dropped tasks per four-week run | 65.5 | 16.6 |

No budget constants were tuned for that historical run. Its four-seed smoke used `[0, 1, 2, 12]`; seed 12 added an unpaced-exhaustion
case because the original first four seeds all tied at zero exhausted hours. The smoke asserts strictly fewer exhausted
hours, fewer than 1% dropped tasks, no worse quality, fewer than 5% exhausted seeds, and less than 25% unused larger quota.
It passed with 0.000 versus 1.500 exhausted hours and 0.844% versus 0.325% drops. The full 200-seed run passed all the same
acceptance limits. The current simulation lists Terra alongside Sol and Luna and keeps every original seed and
acceptance limit; the historical results above do not describe the 2026-11-10 profiles.
The 2026-11-10 smoke passed: 0.000 versus 1.000 exhausted hours, about 0.041% versus 1.024% dropped tasks,
and mean quality 76.82 versus 76.41 (pacing on versus off). The updated 200-seed run has not been repeated.

### Cache and router

Measured on 13/10/2026: [cache-router.md](cache-router.md#cache-and-router-measured-on-13102026).

### Measurement still requiring the owner

The manual cache probe (it left with the Rust engine) obtained one baseline before its measured pulses, retains each window's
latest reading, checks unchanged resets and plausible readings, closes immediately on overage, rejection or lost billing,
and applies the gate before each pulse with a sixty-second timeout. It prints own API-equivalent USD separately from
account movement, which is an upper bound on a pulse's quota effect because the accounts are shared. Its three tests
use fake events only, covering the denominator, invalid/reset/missing readings, duplicate windows and immediate stops.
The cache experiment ran on 13/10/2026 (above). The real CLI pulse memory peak has not been measured, and no pulse peak
is claimed.

Existing hidden-screen memory proofs passed: Task 11 measured 108-110 MB idle, 184 MB after six looks, and 141 MB for
1,000 messages. These measurements used the fake CLI and are not a real pulse memory measurement. With
the Rust builds of the time, test artifacts and screenshots lived in `target/proofs/faber-test`; no junction is
needed. The locale keys, review disposition and implementation limits are listed in
`docs/history/superpowers/auto-quota-pacing-report.md`.
