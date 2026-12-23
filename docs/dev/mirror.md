# Mirror

`node scripts/mirror.mjs` shows the real app in any browser at `http://127.0.0.1:4320/`, so a person or an agent can
click every button and compare the screen with the Figma boards. It builds the test app the way the screen suite does
(`--no-build` reuses the last one), starts it through `testkit/examples/mirror.rs` hidden on the runner's own desktop,
in a new sandbox under the temporary folder, with the fake CLI for every AI, and draws its screen at 1:1. Options:
`--seed boards|empty|copy`, `--port 4320`, `--lang pt-BR`, `--size 1440x900` (the boards; `1920x1080` for a full-HD
screen). The server listens on loopback only and refuses any request whose Host or Origin is not `127.0.0.1` or
`localhost` at that port.

- `boards`: the fictional state of the boards: projects padaria (Login com Google needing you on its own copy at
  `faber/login-google` with PR #412 named in the reply, Corrigir teste do carrinho, Revisão do PR #410 needing you,
  Atualizar dependências) and loja-da-ana (Página de produto responsiva, Checkout com Pix), each a small git repository
  in the sandbox, and seven Chat conversations, one pinned. Live runs, the running server and the quota bars come from a
  CLI turn, so they are not seeded.
- `empty`: a first run.
- `copy`: a one-way snapshot of `%APPDATA%/Faber` by allow-list: `settings.json`, `projects.json` and
  `conversations/*.json` only, never sign-ins, keys, the browser profile, attachments or `copies`. Settings that reach
  outside (start with Windows, keep awake, the person's hooks and extensions) and conversation fields that point at real
  folders or start work (`copy`, `workingFolder`, `browser`, `queued`, `keepGoing`) are dropped. Each project points at
  a clone in the sandbox under the real folder's name: `git clone --shared` only reads the real repository, and its
  uncommitted changes, read with `git --no-optional-locks diff` (which writes nothing), are applied to the clone, so the
  screen shows the same branch, commits and changes while nothing the mirror does reaches the real folder. Untracked
  files are left out, and a folder that is not a git repository shows as an empty folder.

API for agents: `GET /shot.png`, `GET /state`, `GET /log` (the app's own error output), and `POST` JSON to `/click` (`{selector}` or `{x,y}`), `/type {text}`,
`/key {key, modifiers}` (`{"key":"K","modifiers":["Control"]}`), `/wheel {x,y,deltaX,deltaY}`, `/eval {expression}`,
`/resize {w,h}`, `/reset` (a new sandbox with the same seed) and `/quit` (ends the app through the sandbox audit). From
the command line, while it runs: `node scripts/mirror.mjs shot out.png` and `node scripts/mirror.mjs compare board.png
out.png`, which writes board, app and differences side by side (the app greyed, each differing pixel red) and prints the
share of pixels that differ; the picture is drawn in the app's own page, so no image library is needed.

## Crawler

`node scripts/crawl.mjs` starts its own mirror (or `--attach` to one on `--port`), goes to each main screen (chat home, project
home, a conversation, its side panel tabs, every Settings page, the palette, the composer's menus, and with `--seed empty` the
first run), and clicks every visible, enabled control with real mouse events, resetting the sandbox between screens. After each
click it writes down what is wrong: an error or rejected promise in the page, a raw translation key on screen (`set.foo`), text
clipped by or running outside its box, text or controls on top of each other, a control something else covers, a click that
changed nothing and sent no command, a command that failed with no word on screen, a spinner still going after 5 s, and focus
that falls to the page after a menu or dialog closes. Then the journeys walk the unhappy paths: a double-click on send, a menu
or dialog closed midway, switching conversation while one loads, narrow windows (720x900, 1024x768), keyboard only, long names.

```bash
node scripts/crawl.mjs --seed boards --size 1920x1080 --port 4341      # the boards' data
node scripts/crawl.mjs --seed copy --size 1920x1080 --port 4341        # a sandboxed copy of the real data (read only)
node scripts/crawl.mjs --only settings,palette --no-journeys --no-build # a part, the last build
```

Options: `--seed boards|empty|copy`, `--size`, `--lang`, `--port` (never 4320), `--out DIR` (default
`<temp>/faber-crawl/<seed>-<size>`), `--only a,b` (screens and journeys whose name holds a word), `--no-crawl`,
`--no-journeys`, `--no-build`, `--attach`, `--per-family N` (how many of forty alike controls, such as install buttons, are
clicked; default 5), `--strict` (exit 1 while a high finding remains). The report is `report.md` and
`report.json` in the output folder, one row per distinct finding (a repeat counts where else it shows) with a picture in `shots/`
that outlines the control or text. Dead clicks are a lead, not a verdict: a copy button may do its work with no visible sign.
A control whose shell command would leave the sandbox (a window button, a folder or sign-in dialog, a link, an install) is
answered with "nothing" by the page probe and not run. A clipping that is meant (an ellipsis, a line clamp, a scroll area) is
never reported; mark an element `data-crawl-ok` when its overflow is on purpose.

## Screen checks in seconds

`npm run ui:check -- "<part of a check's name>"` runs the checks of `tests/ui` in an installed Chrome or Edge
(`FABER_BROWSER` names another), served from the sources with no Rust build and no build folder: for the loop of writing
a change and its check. A stand-in answers for the shell, so a check that needs the real app fails there and says so, and
Chrome is not the app's WebView2. The proof stays `cargo t --suite ui`, which CI runs on every landed commit that needs it.
