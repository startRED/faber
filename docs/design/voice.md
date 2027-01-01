# Voice input

Dictation in the message box (parity T8). The person speaks, Faber writes the words into the draft at the caret, and
nothing is sent until they send it. Everything runs on the computer: the screen captures the sound, a local speech
model (the catalog's `faster-whisper` kit) turns each phrase into text, and no audio, text or file name leaves it. The
shared box is described in [composer.md](composer.md); the kit is pinned and installed as in
[audio-runtimes.md](audio-runtimes.md).

## What the person sees

- A microphone button in the box's action row, before Send. The shortcut is Ctrl+Shift+Space (⌘⇧Space on a Mac), listed
  in the shortcut sheet. Held for 350 ms or more it is push to talk and ends on release; a shorter press turns
  dictation on, and the next press (or the button, or Done) turns it off. Both ways work with keyboard alone.
- While it listens, a strip under the text shows a level bar, the elapsed time, Cancel and Done. The state words
  (getting ready, listening, writing down the last words) sit in a polite live region that changes once per state, never
  per level or per second, so a screen reader hears three short lines. With reduced motion the bar is still and dimmed;
  the words and the time say the rest. Cancel and Escape end it and take back what this dictation wrote, giving back a
  selection the words replaced; a phrase edited since stays, and a send waiting for the last words is called off.
  Every other end (Done, a send, leaving the draft, a failure) keeps the words.
- Text arrives phrase by phrase, cut where the person pauses. Each phrase goes in at the caret (replacing a selection,
  as typing does), with one space from the word before, a capital letter only where a sentence starts and a small one in
  the middle of a sentence, and a name that has its own capitals unchanged. Words the person typed are never changed.
- Five minutes at most. The last 30 seconds show how many remain; at the limit it ends by itself and keeps the words.
- Sending while it listens first finishes the dictation, so the last phrase is in the message that goes. Dictation never
  sends by itself.
- Silence gives "I heard nothing" under the box, never a made-up sentence: the screen drops sound that holds no speech,
  and the worker drops a phrase the model rates as probably not speech.
- A spoken file name ("sidebar dot tsx", in English, Portuguese, Spanish, French and German) is written as
  `sidebar.tsx`. When it is exactly one file of the working folder, a line under the box offers "Mention path?"; only
  the person's click turns it into an `@` mention.
- The recogniser is told what to expect: the draft's identifiers and file names, the open folder's entry names, the names
  in the last messages and the person's own words from Settings > Voice (first). At most 400 characters go to the model.
- Language: the app's language first; Settings > Voice can detect it for each phrase or fix one of the five.
- The draft a dictation started in owns it: switching to another conversation's draft, or sending, ends it.
- Every failure says what happened and what to do: microphone not allowed (open the system's privacy settings), none
  found (plug one in or pick one in Settings), taken by another app, lost while recording (the words so far stay), the
  speech tool missing (an Install button with its size), no model, a phrase too long, or the tool not starting.
- When the model suggested for this computer and language is above `tiny`, Install brings the speech tool and then that
  model, with the total size in the question; "Basic only" installs the tool alone. Voice works as soon as the tool is
  in, and a line under the box follows the model: downloading, ready, or not downloaded with why and "Try again". The
  download goes on when the box that asked is closed, and the line is in the next one.
- Installing the speech tool needs `uv`, which Faber does not install ([audio-runtimes.md](audio-runtimes.md)). Without
  it the line under the box, like Settings > Voice, says so and offers "Install uv" (its official install page; a page
  that does not open says why) and "Check again", which reads the computer anew and brings the Install button. A check
  that still finds nothing says to quit Faber from its tray icon and open it again: an installer that changed `PATH` is
  only seen by a new run, and closing the window keeps the same one in the tray (the official installer puts `uv` in
  `~/.local/bin`, which Faber looks in without a restart).

## Settings > Voice

`ui/VoiceSettings.tsx`, its own component, mounted by a single line in `ui/Settings.tsx`. It shows the speech tool
(install with its size; without `uv`, the two buttons above), the language, the microphone (the system's by default), the model in use and one row per model
(Download with its size, Remove, "Suggested for this computer"; `tiny` has no download and says it comes with the speech
tool), the consent line (a model comes from its publisher's
public page and is checked against a fixed fingerprint; nothing said is sent anywhere) and the person's own words
(at most 60 of 40 characters). It writes `Settings.dictation` (`language`, `model`, `device`, `words`), merged like the
other settings by `Core::save_settings`. The whole group is Person reach (`PERSON_SETTINGS`), not a card: voice is the
person's alone, and what the words steer (the recogniser writes into the person's draft), the memory a model takes and the
microphone are never an AI's to set, in any permission mode. The terminal cannot set it either.

## Models

| Model | Where from | Download | Suggested for this computer |
| :--- | :--- | :--- | :--- |
| `tiny` | inside the kit's pinned files | with the kit | under 2 cores or 1.5 GB free |
| `base` | publisher's page, pinned revision, SHA-256 and size per file | 145 MB | 2 cores and 1.5 GB free |
| `small` | the same | 484 MB | 4 cores and 3 GB free |
| `medium` | the same | 1.5 GB | never suggested: only on request |

Faber loads the person's pick when it is installed, else the best installed model at or under the suggestion, else the
smallest installed one. The suggestion depends on the language too: for Portuguese and every other language but English
(and for detection) the floor is `small` from 2 cores and 1.5 GB free, and an installed `small` is used even below the
suggestion, because `base` got 58% of the words of technical Portuguese wrong. When only a smaller model is installed the
start says so (`better`), and a line under the box says so at the end, with a button that downloads the suggested model
with its size (on a computer whose suggestion is `tiny`, it points to Settings, Voice instead). The
model loads when the microphone is pressed, the speech is kept from that moment, and the strip says "loading" until the
model is ready; the phrases are then written in order. `turbo` (large-v3-turbo) was measured and is not offered: no more
exact than `medium` here, slower and bigger.

A download goes to a staging folder, each file's size and SHA-256 are checked, and only then does it replace the model
folder; a mismatch deletes it and says so. A `.verified` stamp (size and modified time of each file) avoids hashing
145 MB on every start; it is only an optimisation, and a model whose stamp is missing or stale is hashed again.

## Cost, measured

On a 16-core PC with 4 CPU threads, a 10.4 s English clip (the range is two runs on a busy PC; the first load after a cold start takes 2 s for `base` and 18 s for `small`). Memory is the working set of the whole process tree (the
kit's `python.exe` is a launcher for a child). Nothing is resident when idle: the worker ends after 4 minutes without a
phrase, at once with `release`, and when Faber ends.

### Portuguese with technical words, measured

Seven synthetic Portuguese clips (System.Speech "Maria", 8 to 14 s, three with 10 dB noise or fast speech) with file names
and English terms, 134 reference words, errors counted by normalised word distance on the second pass, `int8`, 16 cores,
4 threads. "Hints" is a list of 15 file and tool names. Latency is per 10 s of speech; memory is the tree's working set.

| Model | Errors, no hints | Errors, hints | Latency | First load | Memory (peak) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| base | 78 (58%) | 69 (51%) | 1.3 to 1.9 s | 4.8 s | 163 MB (333) |
| small | 55 (41%) | 42 (31%) | 3.4 to 4.2 s | 12.7 s | 331 MB (721) |
| medium | 34 (25%) | 23 (17%) | 11.1 s | 38 to 57 s | 837 MB (1779) |
| turbo | 36 (27%) | 26 (19%) | 12.7 to 13.4 s | 45 s | 887 MB (1923) |

The clips are speech synthesis, not people: the ranking is the finding, the percentages are not a promise. `medium` runs
slower than speech, so it suits short phrases and a patient person, not a default.

| Model | Time for the clip | Memory | Peak |
| :--- | :--- | :--- | :--- |
| tiny | 0.55 s | 129 to 158 MB | 279 MB |
| base | 0.9 to 1.2 s | 165 to 195 MB | 355 MB |
| small | 2.6 to 3.6 s | 332 to 368 MB | 723 MB |

### The pause detector, tuned

The screen cuts speech into phrases on 20 ms blocks: a phrase starts after 3 loud blocks, needs 6 loud blocks to count
(so "Sim", "Ok" and "Pode ir" are kept and a click is not), closes after a pause of 35 blocks (0.7 s; 15 blocks, 0.3 s,
once a phrase is over 1 s) and is cut at 35 s. Tuned on the synthetic Portuguese clips above plus a fast one (rate +4),
two with 10 dB hum and noise, one noise only and the one-word answers: the 1.6 s pause splits every two-sentence clip, fast and
10 dB speech give the same phrases as clean speech, noise alone gives none, and at 5 dB it gives one long phrase, which the
model still reads. They are speech synthesis and mixed noise, not people in a room: a person's own pauses and a fan may need
other numbers.

The speech kit never joins a model session: it is a catalog runtime used only by these commands, not an MCP server or a
tool offered to an AI (R610).

## Command contract

Every command is `Person` reach (R499): an AI can never start, feed or read a dictation, and the terminal has no
microphone. Errors are keys (`error.dictation.*`) with a sentence in all five languages.

| Command | Kind | Arguments | Answer |
| :--- | :--- | :--- | :--- |
| `dictation_status` | Read | `appLanguage` | `{ kit: { installed, available, uv, size }, models: [{ id, installed, size, recommended }], chosen, loaded, cores, freeMb, device }` |
| `dictation_start` | Write | `appLanguage`, `hints[]` | `{ session, model, language, better }`; loads the model if none is loaded |
| `dictation_piece` | Write | `session`, `seq`, `pcm` (base64 of 16 kHz mono 16-bit little-endian samples, at most 35 s) | `{ seq, text, heard, language? }` |
| `dictation_end` | Write | `session`, `release` | nothing; `release` unloads the worker now |
| `dictation_model_install` | Write | `id` (`base`, `small` or `medium`) | nothing; held against an update restart; checked digests |
| `dictation_model_remove` | Write | `id` | nothing; unloads the worker first |

Errors: `error.dictation.notInstalled` (no kit), `noModel`, `language`, `start` (the worker did not start),
`session` (not the open session), `tooLong` (a piece over 35 s, or a session over 305 s), `failed` (the worker could
not read the audio or stopped answering; it is ended and the next session starts a new one), `model` (an unknown or
unremovable model), `download` (a model failed its size or digest).

Pieces may be sent without waiting for the answer to the one before; the engine serves them one at a time in arrival
order and the screen puts the answers in speaking order.

## Worker protocol

The engine starts the kit's interpreter, only after `runtime::verify_cached` passed, with `-I -B -X utf8`, no shell, in
the job object of `proc::spawn_command` (killed with Faber, no window):

`python -I -B -X utf8 worker.py --clips <folder> --model <folder> --threads <n>`

The worker's environment is cleared: it gets `SystemRoot`, `PATH`, and `HOME`, `USERPROFILE`, `TEMP`, `TMP` and `TMPDIR`
set to Faber's own `dictation` folder, nothing else (no token, proxy, library path or variable of a session that started
Faber). It is not an agent's child, so it is not started with `proc::marked`. A phrase's base64 is refused by its length
before it is decoded, and a `.staging-*` model folder a crash left is swept when the next download starts.

`worker.py` is Faber's own script, embedded in the engine and written next to the data whenever its content
differs. It speaks JSON lines: one per line, UTF-8, on standard input and output (anything a library prints goes to
standard error, which is discarded).

| Direction | Line |
| :--- | :--- |
| worker to engine, once | `{"event":"ready"}`, or `{"event":"failed","error":"model"}` and exit |
| engine to worker | `{"id":7,"op":"transcribe","clip":"<name>.wav","language":"en"\|"auto","hotwords":"a, b"}` |
| worker to engine | `{"id":7,"ok":true,"text":"...","language":"en","speech":3.2}` or `{"id":7,"ok":false,"error":"request"\|"transcribe"}` |
| engine to worker | `{"op":"quit"}`, or closing standard input |

The clip is a file name, never a path: the worker joins it to its own folder, refuses anything with a separator or
without `.wav`, a link, or more than 4 MiB. The engine waits at most `20 s + 4 x the clip` (150 s at most) for an answer
and 120 s for `ready`. The worker runs offline (`HF_HUB_OFFLINE`), CPU only, int8, with `vad_filter` and a drop of
phrases whose no-speech probability is above 0.6 and whose confidence is low.

## Where the audio goes

The screen holds a few seconds of samples in memory and sends each closed phrase as base64 through `invoke`. The engine
writes it to `<data>/dictation/clips/<random>.wav`, created new, readable by the user only (`winproc::write_user_only`
on Windows, mode 0600 elsewhere), and a guard deletes it right after the answer, on every path (error, timeout, drop).
The folder is swept when Faber starts. No transcript, clip name or path is logged.

## Capture and permission

`ui/capture.ts` uses `getUserMedia` and an `AudioWorklet` (`ui/capture-worklet.js`, a file because the page's CSP has no
blob scripts) that resamples to 16 kHz mono 16-bit in 20 ms blocks. It never uses `MediaRecorder` (its format depends on
the web view) or the Web Speech API (it sends audio to a vendor). `src/desktop/microphone.ts` decides who may
listen with one rule, `decide`: the microphone only for Faber's own page (`tauri://localhost`, or the dev server in a
debug build, no other port), never the camera, anything else as before. Windows wires it to WebView2's
`PermissionRequested` (which names the requesting frame) on the main window, and a refusing handler on the browser pane
and on the agent's app pane; Linux to WebKitGTK's `permission-request`, with media streams on for the main window only.
WebKitGTK and WKWebView do not tell the handler which frame asks, and wry's macOS delegate grants every capture request
when nothing answers it, so the rule is also written where the web engines enforce it: the screen document carries
`Permissions-Policy: microphone=(self), camera=()` (`tauri.conf.json`, `security.headers`), every `faber-visual` response
carries `microphone=(), camera=()`, and the answer's iframe has `allow="microphone 'none'; camera 'none'"`. macOS then
also relies on `NSMicrophoneUsageDescription` (`Info.plist`) and the audio-input entitlement (`Entitlements.plist`) for
the system prompt. Only Windows is exercised by a scenario (a visual-answer frame, the agent's app pane and a camera
request on the main screen are refused); Faber 2.0 ships for Windows only: only Windows is gated and tested, and the Linux and macOS wiring and the policy on those
engines have not been run.

## Checks

`tests/node/leaves/dictation.test.ts` (a fake recogniser: sessions, order, idle unload by paused time, the 5-minute limit, the
clip deleted on every path), `src/engine/dictation/{wav,hints,models}.ts`, `src/host/dictation.ts`,
`src/desktop/microphone.ts` (the rule), `tests/ui/voice.check.ts` (the pause detector, the words into the draft, the
hint list, every state and every failure with a fake input and a fake recogniser, the box and its keys) and
`scripts/evals/dictation-worker-check.mjs` (the real worker on a real clip, by hand: it needs the installed kit).
