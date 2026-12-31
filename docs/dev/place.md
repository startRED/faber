# Where Faber lives

By default Faber's data is in `%APPDATA%\Faber`, Chat's private files beside it, the window's profile in
`%LOCALAPPDATA%\io.github.startred.faber` and the program in `%LOCALAPPDATA%\Faber`. A person may put all of it on another disk
(R649). `src/lib/place.ts` answers where each part is, for the window, the engine and the command line.

## The place file

`%APPDATA%\Faber-place.json` is all that stays behind. No file means the usual place. One that cannot be read is never taken
for none. It holds `data` and `program`, and carries a move from the request to its last step:

| Field | Meaning |
|---|---|
| `fresh` | The installer chose the place and nothing was written there yet |
| `move` | A move that waits for the next start; with `begun`, one that was writing when Faber ended |
| `finish` | The place changed; the projects, Windows and the shortcuts still have to be told |
| `old` | Old places that wait to be deleted, with their size |
| `last` | How the last move ended, for Settings |

A chosen folder has the same parts under plain names: `<folder>\Faber\data`, `data-chat-work`, `window`, `compiled`, `updates`
and `app`.

## A move

`place_move` writes `move` and starts Faber again. `src/desktop/start.ts` sees it before it loads the app and opens only
`src/desktop/place/mode.ts`: no engine, no session and no other Faber is there while files are copied.

1. The room is measured again and the folders are made for this person, the administrators and the system.
2. Everything is copied. The old place is only read. The caches Chromium makes again stay behind.
3. The paths Faber itself wrote (conversations, copies, tools, the kept rewind history) are rewritten in the copy.
4. The files are flushed. Then the place file names the new place: the one step that counts.
5. Each project's repository learns where its copies are (locked in Git when they are on another disk than the person's
   folder), and Windows' list of apps, the start with Windows and the shortcuts name the new program.

A cut before step 4 leaves the old place in charge: the next start removes the half copy and says so in Settings. A cut after it
repeats step 5. Flushing file by file costs 25 times the copy, so the folders with many small files wait until Windows
says that little is left in memory to write, and are flushed once.

The old files go only with `place_remove_old`, and only from the disk they were on: the record keeps the data folder's identity.
What a cut move left on a disk that is away waits there too. Of an old program folder only the files of its `installed-files.txt` go.

## On the screen

Settings > General > Storage, row *Where Faber is* (`ui/Place.tsx`). *Move Faber…* opens the system's folder picker; a
panel under the row then says where Faber would go, what comes along (data and program, or only the data), the size and
the room there, and *Close and move* waits for that measure. *Back to the usual place* does the same the other way. The
move is a small window of its own with a bar, the size done and *Cancel*, and Faber opens by itself at the end. After
it, *Files at the old place* shows the size and deletes them with a second confirm. A move that stopped leaves its
reason in the row. A disk that is away at the start brings a window with *Try again*, *Choose another folder…* and
*Close*; it goes on by itself when the disk is back, and Faber never opens empty.

## Limits

- With the program on the chosen disk too, nothing of Faber is left to say that the disk is away: Windows says that the
  shortcut's target is missing. Moving only the data keeps that warning.
- After Windows was installed again the folder still belongs to the person of the old one. An administrator opens it once in
  File Explorer, and Faber's place is then chosen in the installer or in the window that misses it.
- FAT and exFAT disks and network folders are refused: they have no private folders or links.
- Versions before this one do not know the file. Installed over a moved Faber they open the usual place, empty; the data is safe.
- Windows only. `FABER_DATA_DIR` and the test edition have a folder of their own and never move.
