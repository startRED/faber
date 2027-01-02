# Catalog and tools

Skills, tool servers and programs the person adds to the AIs. Faber ships none of them: the curated list says where each comes from, which version was checked and which licence it has.

## Code

- `src/projects/tools.ts`, `src/projects/tools/tools.json`: the store on this PC and the curated list. Its parts are in `src/projects/tools/`.
- `src/engine/tools.ts`, `src/engine/kits.ts`: what a session gets of it, and what the reply says was used. Parts are in `src/engine/tools/`.
- `src/engine/mcp_servers.ts`, `src/engine/own_servers.ts`, `src/engine/opened_servers.ts`, `src/projects/server_index.ts`, `src/projects/mcp_client.ts`: tool servers, the person's own, and the ones an AI opens by itself.
- `src/engine/toolbox.ts`, `src/engine/toolbox_replace.ts`: what an agent may ask of the Catalog.
- `src/engine/project_skills.ts`, `src/projects/project_skills.ts`, `ui/ProjectSkills.tsx`: the skills a project brings.
- `src/projects/outside_tools.ts`, `ui/OutsideTools.tsx`: what is in an AI's own folder, which no session gets until it is brought in.
- `ui/Catalog.tsx`, `ui/CatalogKits.tsx`, `ui/CatalogInventory.tsx`, `ui/CatalogGuides.tsx`, `ui/CatalogPipelines.tsx`: the Catalog.
- `ui/McpServers.tsx`, `ui/SkillEditor.tsx`, `ui/SkillReader.tsx`, `ui/MovingTools.tsx`, `ui/ToolsLine.tsx`: servers, the person's own skills, moving tools to another disk and the line of what was used.

## Depends on

- [drivers](drivers.md): each AI loads skills and servers its own way.
- [permissions](permissions.md): install, switch and removal are separate consents.
- desktop: where tools live on disk, and the hold on updates while one installs.

## Careful

- Nothing of the Catalog is copied into this repository, not even to study it.
- A total of skills or servers written in a page must match `src/projects/tools/tools.json`; `npm run docs` checks it.

## Pages

| Page | Read it when |
| :-- | :-- |
| [catalog](../../docs/design/catalog.md) | Catalog browsing, installation, on/off, Undo and per-source inventory |
| [catalog-kits](../../docs/design/catalog-kits.md) | Catalog kits, what left the catalog, and how the AI chooses among installed skills |
| [catalog-updates](../../docs/design/catalog-updates.md) | Catalog updates: moved pins, Check for updates, Update all, the repair card, installs in the background |
| [catalog-search](../../docs/design/catalog-search.md) | Catalog's search in its two places, public sites and who installed each item |
| [outside-tools](../../docs/design/outside-tools.md) | What stays out, and bringing it |
| [own-skills](../../docs/design/own-skills.md) | The person's own skills: writing, versions, how the AI uses each skill, and what an AI may propose |
| [own-servers](../../docs/design/own-servers.md) | The person's own MCP servers: how they are saved and who gets them |
| [opened-servers](../../docs/design/opened-servers.md) | How the AI opens an MCP server in the middle of a request |
| [project-skills](../../docs/design/project-skills.md) | A project's own skills: what each AI's session gets, the trust record, the listing budget, what is not confirmed |
| [makers-tools](../../docs/design/makers-tools.md) | What Faber turns on of Claude Code's and Codex's own tools (private pages, pictures, connected apps), when a card shows, and the panel that says what was used and why |
| [audio-runtimes](../../docs/design/audio-runtimes.md) | Pinned audio downloads, offline Python environments, GPU matching, licences and runtime recovery |

## Checks

`tests/node/engine/tools.test.ts`, `tests/node/engine/kits.test.ts`, `tests/node/engine/opened_servers.test.ts`, `tests/ui/catalog.check.ts`, `tests/ui/kits.check.ts`

## Decisions in force

Search [the decisions](../../docs/decisions.md) for the number before you go against one.

- R33: recommend only checked tools, ask for others.
- R344: Catalog tab manages skills, plugins and MCPs.
- R570: sound work is made studio-style by skills.
- R584: Full access installs checked items without card.
- R601: model picks skills from a frozen index.
- R606: project skills load only when recorded or enabled.
- R610: audio runtimes load only when the task needs.
- R635: Catalog opens on installable kits.
- R640: Catalog is Discover plus Your extras, own skills.
- R646: answers show skills used; AI combines them.
- R652: agents get only what is in Faber.
- R653: AI opens MCP servers itself when needed.
