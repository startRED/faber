# Project map

The whole project on one screen, for a person who does not read code: `ui/ProjectAtlas.tsx`, a layer over the stage like
Catalog. It opens from the project's page, the project's ⋯ menu, the palette and "Screens and parts". The owner asked for it after
a list of notes told him nothing, and on 2027-01-02 for a second make of it: circles and nameless dots gave way to folders one
enters and files that open where they are, formatted.

## What is drawn

- **Folders are places.** Each folder of the place on screen is a region with its name, its number of files and how many notes
  speak of it; a big one shows the folders in it too. Pressing one enters it, and the names at the top lead back. More work means
  more room, but pictures and data weigh little and no region is bigger than its files can fill, so a small project ends where its
  files end.
- **Files have names.** A region shows its pictures as themselves and up to twelve files that stand for it: the ones used most, in
  a note, changed this week, or that open a folder. Few files get bigger cards with size and day. The rest is one line, "92 more",
  with a bar of their kinds. An earlier make drew each of them as a small block; two outside reviewers, apart from each other,
  read that as computer diagnostics.
- **Kinds** are code, looks and sound, texts and data, tests: three hues checked for people who do not tell every colour apart,
  and grey. They are also in words, and filters.
- **What others made** (libraries, a program or a game that came ready) is dashed and only a name, until the person goes in or the
  project has little else.
- **Lines** show only while something is pointed at: what it uses and what uses it. Everything else steps back.

The places are computed (`ui/atlas-layout.ts`), never a simulation that settles: same project, same map.

## Reading beside the map

Pressing a file opens it beside the map with the reader of a reply's files (`FileReader` in `ui/FileView.tsx`): a document as a
page with its pictures, `.csv` as a table, `.html`, `.svg` and diagrams drawn and isolated, pictures, sound and video as
themselves, code with colours. Pictures of one folder follow each other with the arrows. Links in a document, `[[notes]]` and
files in code marks are steps on the map. Above the text a folded line says what uses it, what it uses, the notes that speak of it
and the conversations that changed it. Nothing is edited here. A file that changes while it is open is read again.

The side panel starts with the whole project: what changed since the last visit, the last work, the notes, the folders no note
speaks of (with a request ready to have them written) and what was left out. A folder says what the AI knows of it, in the lines of the
notes that name it. "Ask" closes the map and writes the question in the composer; nothing is sent.

Search looks at every file, folder and note. Search and filters leave only what was asked for on the map. Closing a result
returns to the search. Alt and the arrows go back and forward; Escape goes back one step at a time: the search, the wide reader,
the file, the filters, the folder, the map. The wheel enters and leaves folders; `/` goes to the search.

A conversation that works in a copy of the project has its own version of the map: it opens on that copy, and the picker at the
top changes between it and the project's folder. The time of the last visit is kept in this screen's storage, one number for each project.

## What it reads

`project_atlas` runs one scan in the worker per opening, and again when a conversation of the project ends an answer. It follows
no link, runs no command and keeps nothing. Every file is on the map, up to 20,000. Left out: dependencies, builds, hidden files, what
`.gitignore` names plainly, linked copies of a repository, browser profiles, a Python or an environment of it kept inside the
project, and folders of backups, logs and caches; the panel names what was left out. Links come from paths in quotes, and from
the modules or class names of Python, Rust, Lua, C#, Java, Kotlin and GDScript: a good picture of what touches what, not a
compiler's answer. Files that all came in the same minutes, as in a copy of the project, count as not changed.

The reader and the pictures go through the engine's own reading, under the name `map:<project or conversation>`: inside that folder
only, links resolved, never elsewhere on the PC (`src/engine/library/folder.ts`, `src/engine/media.ts`).

Measured on 2027-01-02 over copies of seven real projects: the scan takes 2 ms for 20 files, 0.1 s for 500, 0.5 s for 2,000 and
0.2 to 0.3 s for 7,700, most of them made by others. From the press to the picture the map took 0.02 to 0.7 s. Closing it lets
go of everything it drew.
