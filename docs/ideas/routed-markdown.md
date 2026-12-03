# One line that points to a file, everywhere

Status: chosen, the owner's (2026-12-03). Task 450 (the tools pick the guide) shipped as R601 and R606; the brief of
task 454 (Faber's own text) is in `docs/tasks/`. Nothing here is built unless "What exists today" says so.

## In the owner's words

"Vê o pedido e vê 1 linha para cada tipo de trabalho, e com essa linha, se houver algum que se encaixa com o prompt do
usuário ou a tarefa, ele é redirecionado para outro .md que é instrução de como fazer aquele trabalho."

"Percebi que esse workflow de redirecionamento de MD é muito eficiente, é até bom colocar mais no Faber, porque aí os
modelos não precisam ler nada desnecessário."

"O problema é que assim os .md ficam desatualizados se fizer de qualquer jeito. Tem que pensar de um jeito que os .md
fiquem fáceis de manter atualizados, para as IAs manterem e também já saberem e terem conhecimento dessa estrutura."

## What it is

Everything an AI reads in Faber has two sizes. The small one is always loaded: one line that says what a file is for and
when to open it. The large one is the file, opened only when the work matches. This holds for guides on how to do a
kind of work, for what Faber learned ([learn-by-itself.md](learn-by-itself.md)), for a project's notes and for Faber's
own instructions to the AIs. The structure is the same in every place, so an AI that learned it once knows it everywhere.

## The makers already built the router

The three tools load a skill's name and description always and its body only on match
([maker-structures.md](maker-structures.md#what-the-three-share-2026-12-03)). So Faber writes no router: a guide is a
skill, and writing its one line well is the whole job. The line is not free. Codex gives the whole list 2% of the
context and Antigravity caps its rules at 20,000 tokens, so a project holds few guides, each earning its place
([guides-with-tests.md](guides-with-tests.md)).

## How a page stays true

A file goes stale when nobody is told it is wrong and nobody is made to fix it. Each rule below removes one of the two.

1. **One fact, one place.** A page points to the code or to another page; it never repeats them.
2. **The index only routes.** A line holds a title and when to read it, so it changes only when a file is added,
   removed or renamed. A machine checks both ways: every file has a line and every line has a file.
3. **Facts name their source.** A statement about how things are today cites a path. A machine can then tell when the
   cited file changed or disappeared after the page was last checked, and mark the page before an AI trusts it.
4. **The page says when it was last true.** A date and the commit it was checked on, so a reader knows how far to trust it.
5. **Whoever changes the thing changes its page, in the same change.** Finishing the work includes the page.
6. **Small enough to rewrite whole.** A page that is read whole is noticed when it is wrong; a long one is skimmed.
7. **Pages that are never opened leave.** Count opens; a page no session opened in a long time is offered for removal.
8. **The AI is told the structure in one fixed line**, in the part every session loads, never in prose that grows.

## What exists today

Checked on `origin/phase-1-base` at `3226530e2` (2026-12-01).

- **Faber's own documents already work this way.** `docs/README.md` lists every living page with "Read it when";
  `scripts/docs.mjs` fails when a page is missing from the list, passes 240 lines or 20,000 bytes, or links nowhere
  (rules 2 and 6). `AGENTS.md` makes the product map and design page follow in the same commit (rule 5).
- **Project notes** have an index and topic files, a fixed path line in the start card (rule 8) and a stale mark for
  cited files that disappeared (half of rule 3): `engine-projects/src/knowledge-skills/project-notes/SKILL.md`.
- **Guides for a kind of work** exist as skills: `engine-projects/src/frontend-skills/` (frontend-craft, frontend-proof,
  media-craft, media-proof, workflow-proof), `engine-projects/src/game-skills/roblox-game-dev/`, and the catalog.
- **The router** shipped with task 450 (R601, checked at `44f398895`): the AI picks a catalog guide from one frozen index
  and Faber loads only what is pinned or named, with no keyword matching (`engine-projects/src/tools/kits/`,
  [catalog](../design/catalog.md)). A project's own guides in `.agents/skills/` reach the three tools the same way,
  one line each, when in use (R606, [project skills](../design/project-skills.md)).

## What is missing

- **Rule 3, second half.** A note whose cited file changed (not disappeared) is not marked.
- **Rule 4 and rule 7.** No checked-on stamp and no count of opens, in notes or in guides.
- **Guides for the work vibe coders ask for.** There is none for sign-in, a database, putting an app online, payments
  or fixing a bug.
- **The always-loaded part is still large.** The lead's instructions have an 11,800-byte budget
  (`engine/tests/claude_session.rs`, `LEAD_BUDGET`); the same split has not been applied to them
  ([slim-standing-text.md](slim-standing-text.md)).
- **The product map is 191,324 bytes in 722 lines**, exempt from the 20,000-byte limit, and its two guides disagree:
  `docs/README.md` says "Read whole on purpose", `AGENTS.md` says to search it and never read it whole.

## How we would know it works

- A request for a sign-in screen loads the site guide; a request to tidy a folder loads none.
- Renaming a file a note cites marks that note at the end of the turn, and the next session is told before it reads it.
- The bytes every session loads go down while the paired task set scores the same or better.

## What could make it wrong

- **The AI picks the wrong guide or none.** One line has to be enough to choose by; that is a writing problem, tested
  by the first check above on many requests.
- **Too many lines.** The index is itself always loaded; it needs its own byte target.
- **A guide that makes results worse.** Each guide is measured with and without before it stays.

## Open, for the owner

- Which five kinds of work get a guide first. A proposal: take them from the requests in his own conversations.
