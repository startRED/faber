# Faber says what an update broke

Status: chosen. An AI proposal of 2026-12-03 (four idea runs, a skeptic's pass, a check against the base); the owner
said "gostei" the same day. Brief: task 452 in `docs/tasks/`.

## What the person gets

When Claude Code, Codex or Antigravity updates and something of Faber's stops working with it, one plain line says what
("after today's Codex update, guides are not loading in Codex") and what Faber did or offers. Everything else keeps
working. Today a break like that shows up as a worse answer nobody can explain.

## Why in Faber

- Faber sits on three tools that each change often. A single-maker app is told of its own maker's changes; Faber is not.
- Building on the makers' structures ([maker-structures.md](maker-structures.md)) makes breaks rarer and quieter: a
  guide that silently stops loading fails no test and raises no error.
- The goal already exists: zero sessions broken by a tool update ([README.md](../product/README.md#goals)).

## Rides on

Each tool's own report of what it loaded at start (its capabilities, plugins, skills and MCP servers), its plugin
validators (`claude plugin validate`, `agy plugin validate`), and one tiny live run per new version.

## What exists today

Checked on `origin/phase-1-base` at `3226530e2`.

- Faber detects features from what the tool reports at start, never from version strings: rule 6 of
  [models.md](../product/models.md#rules-for-driving-the-clis); `engine-drivers/src/codex.rs`.
- Nightly tool-version tests are planned for phase 4 and not built; a weekly pass reads the tools' changes by hand
  (`testkit/coherence/weekly.md`).
- Nothing tells the person which feature a tool update broke.

## Smallest version worth building

A short list of sentinels, one per thing Faber depends on (the guide folder loads, Faber's tools are listed, the
appended instructions arrive, a hook fires if hooks are used). They run once per new tool version, not per session:
first from what the tool reports at start, which costs nothing, then one small live run. A failed sentinel turns the
affected feature off for that tool, says so in one line, and files what it saw for the maintainer.

## How we would know it works

With a fake tool that drops one capability, exactly that feature's line appears and the others stay silent. With
the real tools unchanged, no line appears for a week.

## What could make it wrong

- **False alarms** teach the person to ignore the line. A sentinel that cannot tell "broken" from "slow" stays out.
- **A change in behaviour, not in structure,** passes every sentinel. This finds missing parts, not worse answers;
  [guides-with-tests.md](guides-with-tests.md) covers the second.
- **Repair by itself.** Rewriting configuration without the person's word is out; it turns off and tells.
