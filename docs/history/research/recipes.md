# Save this as a recipe

Status: history, done on or before 2027-01-02.

Before: chosen, changed by the owner. An AI proposal of 2026-12-03 that he reshaped the same day. Brief: task 453 in
`docs/tasks/`.

## In the owner's words

"Fazer assim da próxima vez, só que com menos usuário filtrando: tipo coisas que são melhorias lógicas e estável long
term ou algo assim vai automático; quando não, aí sim aparece pro usuário confirmar, de fácil interpretação."

So there are three ways a lesson is kept, not one: by itself when it is a logical, stable improvement a machine can
check; after a question a layperson can read when it is not; and from the button below when the person asks. The rules
for each are in [learn-by-itself.md](../../ideas/learn-by-itself.md#when-faber-asks).

## What the person gets

After a piece of work they liked, one button: "Do it this way next time". Faber writes down how it was done, shows one
line with a name the person can change, and from then on the same kind of request follows that way. A list shows the
recipes of a project; each can be opened, edited or removed.

## Why in Faber

- It is [learn-by-itself.md](../../ideas/learn-by-itself.md) with the person as the filter, so it cannot keep a wrong lesson by
  itself. It is the safe first slice of that idea.
- It produces real examples of what a good lesson looks like before any of it is automated.
- Antigravity ships the same shape (`/learn`, a proposal the person reviews), so people will expect it.

## Rides on

A recipe is a `SKILL.md` folder in the project's `.agents/skills/`, which Codex and Antigravity read by themselves and
which Faber hands to Claude Code through `--plugin-dir` ([maker-structures.md](../../ideas/maker-structures.md#what-the-three-share-2026-12-03)).
The tools do the matching: name and description are always loaded, the body only when the work matches.

## What exists today

Checked on `origin/dev` at `3226530e2`.

- Faber already hands skill folders to a session: `engine-projects/src/guide.rs`, `engine/src/engine/kits.rs`.
- A saved, repeatable plan with steps is designed and its storage is built ([orchestration.md](../../product/orchestration.md#save-a-repeatable-plan)).
  A recipe is smaller: how to do a kind of work, with no steps to run and no checkpoints.
- The Memory screen lists and edits project notes and learning: product map, "Project memory".

## Smallest version worth building

The button on a finished project answer, one cheap model call that writes the lesson from that conversation, the line
with rename and undo, and the lessons shown in the existing Memory screen. No sharing, no global lessons. It ships
together with the automatic path and the question card, as one way to learn with three ways in.

## How we would know it works

A new conversation in the same project, given the same kind of request in other words, follows the recipe (the work
log shows it loaded); with the recipe removed, it does not.

## What could make it wrong

- **Every recipe adds a line to every session.** Codex gives the whole skill list 2% of the context. A project needs a
  cap, and a recipe not used in a long time is offered for removal.
- **A recipe copied from tool output can hold a secret.** The text is filtered before it is saved.
- **The description decides whether it loads.** A vague one never matches; the person's rename must not break it.
- **Two ways to save how to do something** (recipes and saved plans). They need one place on screen.
