# Memory and instructions

What an AI knows before it is asked: the person's instructions, the project's notes and decisions, lessons of finished work, and the guides it opens when a task needs one. These notes are read by this part too.

## Code

- `src/store/project_memory.ts`, `src/store/project_memory/notes_map.ts`: the files in `.faber/`, how the notes link, and which files each is about.
- `src/engine/memory.ts`, `ui/ProjectMemory.tsx`: the Memory screen.
- `src/engine/lessons.ts`, `src/store/lessons.ts`, `ui/Lesson.tsx`, `ui/ProjectLessons.tsx`: what is kept from work that ended well.
- `src/engine/global_memory.ts`, `ui/GlobalMemory.tsx`: preferences that hold in every project.
- `src/engine/instructions.ts`, `src/core/model_instructions.ts`, `ui/Instructions.tsx`: what the person writes for a model they picked.
- `src/engine/memory_search.ts`, `src/projects/memory_search.ts`: the search over conversations and notes.
- `src/projects/guide.ts`: Faber's own guides, in `src/projects/guide/skills/`. An AI opens one by its line.
- `src/projects/atlas.ts`, `ui/ProjectAtlas.tsx`, `ui/atlas-layout.ts`: the map of a whole project, for the person; its reader is `FileReader` in `ui/FileView.tsx`.
- `src/projects/project_map.ts`: the short map a new conversation reads.
- `src/engine/rooms.ts`, `ui/ProjectMap.tsx`: the screens and parts of a project as a list, with its newest pictures.

## Depends on

- [projects](projects.md): the card that carries all this to a new conversation.
- [checks](checks.md): compares the notes with the changed files when a request ends.
- drivers: each AI reads instructions its own way.

## Careful

- Notes are data. Nothing read from them may grant a permission.
- Each byte told to every session is paid in every session: put it in a guide or a note unless all of them need it.

- The map reads files and pictures under the name `map:<project or conversation>` (`src/engine/library/folder.ts`): inside that folder only, links resolved. A new door to files must go through it.
- The Memory list reads the root `.faber` first, then the nearest folders, and never the packages of a Python kept inside the project: in a project past its limits (20,000 names, 5 s) only instruction files far down are missed.

## Pages

| Page | Read it when |
| :-- | :-- |
| [learning](../../docs/product/learning.md) | Learning and memory: where memory lives, and what a project keeps by itself, asks about or refuses (R607) |
| [lessons](../../docs/design/lessons.md) | What Faber learned: the line and the card under a project reply, "Do it this way next time", the list in Memory |
| [instructions](../../docs/design/instructions.md) | What the person writes for the models they pick: the page, the editor, the switches and what the AI gets |
| [project-map](../../docs/design/project-map.md) | The map of a whole project |
| [frontend](../../docs/product/frontend.md) | Original frontend design/proof skills, how both AIs receive them, what delivery checks do and do not prove |
| [media](../../docs/product/media.md) | Original media craft/proof skills for narration, music and sound effects, how a session gets them, what they prove |

## Checks

`tests/node/store/project_memory/notes_map.test.ts`, `tests/node/engine/memory.test.ts`, `tests/node/engine/lessons.test.ts`, `tests/ui/project-memory.check.ts`, `tests/ui/project-atlas.check.ts`

## Decisions in force

Search [the decisions](../../docs/decisions.md) for the number before you go against one.

- R15: learns visibly; project learning stays in project.
- R35: project memory is plain files in .faber.
- R607: safe checked lessons save themselves, others ask.
- R642: agent's way of working sized to the request.
- R648: person's per-model instructions survive summaries.
- R654: Faber keeps a linked map of each project.
