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

API for agents: `GET /shot.png`, `GET /state`, and `POST` JSON to `/click` (`{selector}` or `{x,y}`), `/type {text}`,
`/key {key, modifiers}` (`{"key":"K","modifiers":["Control"]}`), `/wheel {x,y,deltaX,deltaY}`, `/eval {expression}`,
`/resize {w,h}`, `/reset` (a new sandbox with the same seed) and `/quit` (ends the app through the sandbox audit). From
the command line, while it runs: `node scripts/mirror.mjs shot out.png` and `node scripts/mirror.mjs compare board.png
out.png`, which writes board, app and differences side by side (the app greyed, each differing pixel red) and prints the
share of pixels that differ; the picture is drawn in the app's own page, so no image library is needed.
