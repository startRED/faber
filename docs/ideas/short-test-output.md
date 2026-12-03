# After a test run, the AI gets the failures

Status: chosen. An AI proposal of 2026-12-03 (four idea runs, a skeptic's pass, a check against the base); the owner
said "gostei" the same day. Brief: task 455 in `docs/tasks/`. Built for Faber's checks and for Claude Code's own shell
([test runs](../design/test-runs.md)); Codex and Antigravity keep the whole output. Not measured yet: no paired run.

## What the person gets

The same work for less of their allowance, and long conversations that stay sharp for longer. Nothing new on screen.

## Why in Faber

- The owner's point: on equal work Faber cannot change how many tokens the model needs. What it can change is what the
  model is made to read. A test run that prints 400 passing lines and 2 failures costs the 400 every time.
- It is one of the few changes that can bring Faber under the plain tool's cost instead of over it.

## Rides on

The after-tool hook. In Claude Code and in Codex it may replace what the tool returned; for Antigravity that was not
on the page read ([maker-structures.md](maker-structures.md#what-the-three-share-2026-12-03)). The hook calls a tool
of Faber's, so one implementation serves two makers; the third keeps today's behaviour.

## What exists today

Checked on `origin/phase-1-base` at `3226530e2`.

- Faber runs a project's checks itself and returns the command, exit code and the tail of the output:
  `engine-projects/src/verify/run.rs`.
- Rereading a page in Faber's browser costs 67 tokens against 899 and 2,254 for the whole page
  ([why-faber.md](../product/why-faber.md)), which is this same idea, already measured.
- Commands the AI runs by itself in the tool's shell return their whole output; no hook of Faber's was found.

## Smallest version worth building

Only recognised test commands. The AI gets a fixed summary (how many passed, each failure with its message and place)
and the path of the full log on disk, which it can open. Everything else is returned untouched.

## How we would know it works

On the paired task set, tokens per passed task go down and the number of turns does not go up. Bytes saved are not the
measure: output cut too short makes the AI ask again and costs more.

## What could make it wrong

- **Hiding the one line the AI needed.** Hence tests only, a fixed shape and the full log one step away.
- **Test tools differ.** A summary that misreads an unknown tool is worse than none; unrecognised output passes through.
- **Two makers out of three.** The gain is uneven until Antigravity's hook can do the same.

## Outside evidence against it (2026-12-03)

Tools of this kind were measured and did not save money with current models. Read before starting task 455.

- JetBrains ([blog, 2026-07-20](https://blog.jetbrains.com/ai/2026/07/rtk-claude-code-token-savings)): rtk, a hook that
  compresses shell output, made 80 paired SkillsBench tasks a median 7.6% more expensive at low effort (p=0.004), with
  13.8% more turns, and changed nothing at high effort. The hook saw about a fifth of the tool output.
- Quesma ([blog, 2026-09-11](https://quesma.com/blog/does-rtk-make-ai-coding-cheaper)): 1,740 Terminal-Bench 2.1
  attempts; no reliable saving, pass rates slightly lower. Terminal output was about 7% of Fable's context, cached reads
  bill at a tenth, and about half of Claude Code's shell calls already cut their own output with `head` or `tail`.
- Faber's own check tool already returns the tail (`engine-projects/src/verify/run.rs`).

What is left for this idea is narrow: a failure summary inside Faber's own check tool, judged by tokens per passed task.
Whether to keep task 455, shrink it to that, or drop it is the owner's call.
