# Delete a Memory item with one click and an undo

Area: Project memory
Files: ui/ProjectMemory.tsx, ui/locales/, tests/ui/, docs/design/
Depends: none
Size: about 100 changed lines

Why: slice 3 of `docs/history/superpowers/specs/2026-10-22-own-work-method.md`, "Staying small and current": one click in
Memory deletes any stored item. Already built: deleting an entry also removes its record (`removes` in
`src/store/project_memory/edit.ts`, `src/engine/memory/notes.ts`), and `rules.md` shows no delete control.

Missing: delete takes a second press to confirm (`ui/ProjectMemory.tsx`). Make it one click with an undo toast kept only in
memory; adopted sources are never deleted from here.

Leave out: bulk delete and any new surface.

Done: a screen check that fails today: one click deletes an entry and Undo brings it back with its record. What's-new
entry in every language. One review by the other vendor (R146).
