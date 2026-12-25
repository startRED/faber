# Costs per message

Part of the [light benchmark](benchmark.md): requests that go on after the first answer, runs that accept a missing price, and
how to read the tables they add.

The runner was an example of the Rust engine and left with it ([benchmark](benchmark.md)); this page says what it did.

## Later messages

A request file may hold one or more `then:` lines, each a message the person sends after the answer before it:

```text
---
id: expense-tracker
kind: project
fixture: empty
proof: expenses
then: Now show me where the money goes: ...
---
Build me a small expense tracker as a web page in this empty folder. ...
```

- Plain Claude keeps its session (no `--no-session-persistence`) and takes each later message with `--resume <session>`.
  Claude Code's reported total covers the whole session, so a message costs the difference. Plain Codex cannot take a later
  message yet: with `--plain codex` these requests are listed as not run.
- Faber gets it in the same conversation. By default it goes out 15 s after the first answer settled, or up to 15 s later while
  the CLI is still closing: the benchmark's engine closes an idle CLI after 10 s, the app after two minutes. The table says
  what the message found. With `--reopen`, Faber closes and opens again on the same data first, as when the person comes back
  the next day: the message always finds a closed CLI. The plain CLI starts again for each message either way.
- A side whose answer fails, stops or hits a cap gets no later message. The proof and the judge see the final folder; the judge
  reads every message of the request and the last reply.
- `--per-run-usd` covers a side's messages together. The 20-minute limit is per message.

`expense-tracker` builds a page from an empty folder and then changes it. Its proof (`bench/proofs/expenses.mjs`) runs the
submitted tests, calls `calc.js` with its own inputs and reads the page's files; it does not open the page. Its regression
checks are in `scripts/bench/expenses.test.mjs`.

## Partial costs

A side call of Faber's (the router, the first-request judge, the title) that is dropped before its answer has no price: the
ledger counts it as unmetered. By default one of them makes the side's cost unknown, stops Faber and closes the run. With
`--partial-cost` the run goes on:

- Faber's dollars are reported as "at least", with the number of calls without a price beside each request, and so are the totals,
  the dollars per solved request and the share of plain.
- The caps hold on the known dollars and on first-time tokens. The missing calls are not counted, so the real spend is a
  little higher.
- The person's own message without a price still makes the cost unknown and closes the run: it is most of the money.
- `results.json` records `partialCost`. `--workflow-pair` refuses the flag.

## Auto and the message being typed

The screen hands the message to Auto while the person types, so the router has usually answered by the time it is sent. The
benchmark sends at once: a router slower than its one-second budget leaves the choice to the area's usual row
(`reason.autoImmediate`). `--typed` hands Faber the first message as a draft 3 s before sending it. Compare a run only with
runs that used the same flag.

## Tables

`tables.md` ends with two more sections:

- **Per message**: model and effort, Auto's reason, first-time tokens, cache reads, seconds and dollars of every message on both sides, and what it
  found of the CLI session: `new`, `still open` (the same process), `resumed` (a new process with the same session, so the CLI's
  history and its cache stand) or `REPLACED` (another session: the conversation so far is read again as new text). A Codex thread
  that goes on shows as `still open`.
- **Where Faber's dollars went**: calls, calls without a price and dollars by the part of Faber that made them, from its
  private ledger. `main` is the person's own message; the rest is what Faber added.

A Faber message's dollars are everything spent from its sending to the next one, side calls included; its tokens are the
replies' alone.
