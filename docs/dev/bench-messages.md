# Costs per message

Part of the [light benchmark](benchmark.md): requests that go on after the first answer.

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
- Faber gets it in the same conversation, once the reply before it settled. The plain CLI starts again for each message.
- A side whose answer fails, stops or runs out of dollars gets no later message. The proof and the judge see the final folder; the judge
  reads every message of the request and the last reply.

`expense-tracker` builds a page from an empty folder and then changes it. Its proof (`bench/proofs/expenses.mjs`) runs the
submitted tests, calls `calc.js` with its own inputs and reads the page's files; it does not open the page. Its regression
checks are in `scripts/bench/expenses.test.mjs`.

## Money

`--per-run-usd` covers a side's messages together, and `--timeout-secs` is for one message. A Faber message's dollars are
everything its ledger grew by, side calls included. An unknown cost closes the run to further paid work.
