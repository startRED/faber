# Project map

The whole project on one screen, for a person who does not read code: `ui/ProjectAtlas.tsx`, a layer over the stage like
Catalog. It opens from the project's page, the project's ⋯ menu, the palette and "Screens and parts". The owner asked for it after
a list of notes told him nothing: the picture comes first and words answer a click.

## What is drawn

- **Parts.** A circle for each folder that holds work, its name and number of files under it. A folder with more than about a
  fifth of the work is opened into the folders in it; at most 18 circles, the rest share "Other folders". Pictures and data weigh
  little, so a thousand screenshots never outgrow the code.
- **Files.** A dot inside its part, bigger for a bigger file, in one of four kinds: code, looks and sound, texts and data, tests.
  The three hues were checked for people who do not tell every colour apart; the fourth is grey, and the kind is also in words.
  At most about 450 are drawn, chosen by what uses them, and always the ones a note or a recent conversation names.
- **Lines** join parts whose files use each other, thicker for more. At rest only the two strongest of each part show.
- **Notes** stand at the sides of a wide map, or in a row above a narrow one, with a dotted line to each part they are about.
- **Last changed** rings the files of the newest conversation; the part an answer is changing now pulses (only its edge, and
  still with reduced motion).

Same project, same map: the places are computed (`ui/atlas-layout.ts`), never a simulation that settles. Parts that use each
other sit close, and no part lies over another.

## What a click says

The side panel starts with the whole project: the last work, the notes, the parts no note speaks of (with a request ready to have
them written) and what was left out. A part, a file, a note or a conversation then says what the AI knows of it, in the
lines of the notes that name it, what it uses and what uses it, and what was done there. "Ask about this part" closes the map and
writes the question in the composer; nothing is sent. Pointing at a chip lights its place.

Wheel, drag, buttons and `+`, `-`, `0` move the map; `/` goes to the search. Escape goes back one step at a time: the search, the
choice, the zoom, the map. Each part is a button for the keyboard; files are reached through the panel.

## What it reads

`project_atlas` runs one scan in the worker per opening, and again when a conversation of the project ends an answer. It follows
no link, runs no command and keeps nothing. Left out: dependencies, builds, hidden files, what `.gitignore` names plainly, linked
copies of a repository, browser profiles, a Python or an environment of it kept inside the project, and folders of backups, logs and caches, which the panel names. Links come
from paths in quotes, and from the modules or class names of Python, Rust, Lua, C#, Java, Kotlin and GDScript: a good picture of
what touches what, not a compiler's answer.

Measured on 2027-01-02: 20 files in 10 ms, 3,200 in about 0.9 s, a folder of 6,000 in 1.3 s; placing the circles takes up to
150 ms. Closing the map lets go of everything it drew.
