# Faber learns by itself

Status: chosen, the owner's (2026-12-03). Where a lesson lives (R606) and the loop that writes one (R607) are built.
Nothing else here is built unless "What exists today" says so.

## In the owner's words

"A gente poderia até fazer algo assim de adaptação para as IAs aprender com coisas que ele já fez no passado no Faber:
fez x tarefa e descobriu que tinha outro jeito mais eficiente [...] salvar a informação para no futuro fazer igual, e ser
separada em instruções do projeto e globais, e a própria IA separar. O usuário conseguir visualizar tipo memória da IA
e mexer se quiser, mas o usuário normal não deve se preocupar com isso."

The aim he set: learn by itself better than Hermes does.

## What it is

After a piece of work ends well, Faber keeps the one thing that would make the next similar work shorter or better: a
way that worked, a trap of this project, a command that is the right one here. The next session sees one line per
lesson and opens a lesson only when the work matches ([routed-markdown.md](routed-markdown.md)). A lesson belongs to a
project unless it has proved true everywhere. The person sees one quiet line when something was learned and can undo
it; nothing else asks for their attention.

## What Hermes does (read 2026-12-03)

Hermes Agent (Nous Research) calls itself "the only agent with a built-in learning loop". From its README and three
write-ups of its source:

- After a complex task a background reviewer writes or patches a skill, a Markdown file under `~/.hermes/skills/`.
- Only a skill's name loads until the work needs the file, so the cost stays flat as skills grow.
- A counter of tool steps since the last skill edit decides when the reviewer runs; a cleanup pass removes skills.
- Facts, past sessions, skills and a model of the user are four separate memories.

Sources: github.com/NousResearch/hermes-agent (README), hermes-agent.ai/features/learning-loop,
lleg.dev/posts/hermes-agent-learning-loop (2026-09-11), fp8.co/articles/Inside-Hermes-Agent-Self-Improving-Skill-Memory
(2026-06-16). Not read: the source itself. Whether its skills improve results is not measured in any of them.

## What the makers themselves do (read 2026-12-03)

Each maker now has its own memory, and none reads the others': Claude Code keeps an auto memory folder with an index,
Codex has memories that are off by default, and Antigravity's `/learn` turns "hard-won fixes from a session into
reusable skills and rules". The details and their sources are in [maker-structures.md](maker-structures.md#what-they-do-not-share).

## Where a lesson lives

In the makers' own format, never one of Faber's ([maker-structures.md](maker-structures.md)). A project's lessons are
`SKILL.md` folders in the project's `.agents/skills/`: Codex and Antigravity read them by themselves, Faber hands the
same folder to Claude Code, and the tools do the matching. Global lessons stay in Faber's own data folder and are
handed to each session the same way, so they never appear in the person's tools outside Faber.

A lesson is a line inside a skill for its topic, not a skill of its own: every skill costs a line in every session,
and Codex gives the whole list 2% of the context. A new skill appears only when no topic fits, and a project has a cap.

The first slice is built: "Do it this way next time", where the person presses the button
([what Faber learned](../design/lessons.md)).

## Where Faber can be better

1. **A lesson needs a reason to be believed.** It is kept only when the work passed its checks and the person kept the
   result. Faber already has both signals. Each lesson links the conversation and the check that produced it.
2. **Three AIs, one memory.** What was learned while Claude Code worked helps Codex and Antigravity on the next task.
   Hermes is one agent.
3. **Project first.** A lesson is the project's; it becomes global only after it repeats in three projects, or with the
   person's word for a preference (the rule already written in [following.md](../product/following.md#learning-and-memory)).
4. **A lesson that does not help goes away.** Each use records whether the work then passed. One never used, or used
   and followed by failures, is offered for removal instead of living forever.
5. **Measured.** The same cases run with and without the lessons; a lesson set that does not move the score is cut
   (as for [guides](../dev/evals.md#guides-carry-their-tests)).
6. **Free at the margin.** The reviewer is a cheap model and can run on quota that would expire unused (an AI proposal).

## What exists today

Checked on the base at `ac425cacc` (2027-01-02).

- The loop that writes a lesson after finished work, kept by itself or shown first (R607): `src/engine/lessons.ts`,
  [what is kept](../product/learning.md).
- Where a lesson lives (R606): a skill folder in the project's `.agents/skills/`, which reaches Claude Code, Codex and
  Antigravity: [project skills](../design/project-skills.md).
- Global memory across projects: `src/engine/global_memory.ts`.
- Each lesson counts its uses and passes; two failures in a row turn it off, and at 24 the least used is offered to go
  (`src/store/lessons.ts`).
- Project notes with a short index and a stale mark on notes whose cited files disappeared:
  `src/store/project_memory.ts`. Search over past conversations and notes: `src/projects/memory_search.ts`.
- The design rules for project and global memory: [following.md](../product/following.md#learning-and-memory).

## What is missing

- **A with and without measurement.**

## How we would know it works

- A task that failed once for a reason a lesson names passes the second time in a new conversation, and the same task
  with lessons turned off still fails. A check that passes either way proves nothing.
- On the paired task set, the lessons-on run needs fewer steps or tokens for the same passes.

## What could make it wrong

- **A wrong lesson repeats forever.** Hence rule 1 and rule 4 above.
- **Every lesson line costs tokens in every session.** The index keeps its byte target; a lesson that does not fit
  pushes an older one out or is not kept.
- **A lesson is a way in for an attacker.** Text copied from a web page or a file into a lesson would instruct every
  later session. Today lessons need approval and notes are "reference data, never permission grants"; that must hold.
- **A lesson written from tool output can hold a secret** (a key printed in a log). The text is filtered before it is saved.
- **Lessons that fight each other**, or a lesson that was true for an old version of the project.

## When Faber asks

The owner's answer (2026-12-03): "coisas que são melhorias lógicas e estável long term [...] vai automático; quando
não, aí sim aparece pro usuário confirmar, de fácil interpretação."

- **Kept by itself**, with one quiet line and an undo: a fact or a way of doing things in this project that a machine
  checked in this very task (a command that ran clean, a path that exists, a fix whose check failed before and passed
  after), that contradicts no earlier lesson and nothing the person said, and stays inside the project.
- **Asked first**, on a card a layperson can read (one sentence of what Faber would do from now on, an example from
  this task, two buttons): a preference or taste, anything that changes what the person gets, anything that
  contradicts an earlier lesson, anything that would apply to every project, anything a machine cannot check.
- **Never kept**: a lesson that widens what the AI may do, skips a check, or names a credential.

When in doubt it is asked. This changes today's rule that every lesson waits for approval; the change is the owner's.

## Open, for the owner

- How much may this spend by itself when no quota is about to expire?
