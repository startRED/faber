# Mirror words, installed locations and refresh

This page is for the person and for whoever keeps the mirror current. Agents reading the two apps do not
need it: inside the apps every word is already a Meridian word.

## The word table

`scripts/reference-sync.mjs` rewrites every one of these words in file content and in file names, in every
case form it finds. Phrases are replaced before single words.

| The company's word | The original product's word |
| --- | --- |
| Meridian / meridian / MERIDIAN | Anthropic, and Google where the original said Google |
| Hearth / hearth / HEARTH | Claude |
| Orbit / orbit / ORBIT | Antigravity, and the internal prefix `agy` |
| Beacon / beacon / BEACON | Gemini |
| Summit / crest / leaf | the three model sizes, biggest to smallest |
| Mesa | Bedrock |
| Meridian Cloud | Vertex AI |
| `@meridian/` | the `@ant/` package scope |

Model sizes keep their version numbers: `hearth-crest-4-5` reads like the product it mirrors, with the
company's own family names.

## Where the originals live on this PC

| Mirror | Installed at | Version mirrored |
| --- | --- | --- |
| `hearth-desktop/` | `C:\Program Files\WindowsApps\Claude_<version>_x64__pzs8sxrjxfjjc\app` (a store package; the script finds the newest) | 20.10192.1, 2026-12-31 |
| `orbit-desktop/` | `%LOCALAPPDATA%\Programs\antigravity` | 2.43.0, 2026-12-31 |

## What could not be renamed

- Compiled programs: the helper `.exe` files under `orbit-desktop/bin/`, the wasm under
  `hearth-desktop/ion-dist/`, and native addons. Their bytes keep the original words inside; the file
  names were renamed where the mirror could.
- Hash fragments inside asset file names (`index.chunk-bu2k7j8b.js`): they are content hashes, not words.
- The V8 cache of the first app (`compile-cache/`) is dropped on purpose: it is a regenerable cache, not
  source.
- The protobuf wire names (`google/protobuf`, `google.protobuf`, `google_protobuf`) stay as they are:
  they are the protobuf spec's own package identifiers, and the base64-embedded descriptors in the
  generated files keep that spelling no matter what the text scrub does. Rewriting them split the
  registry in two name spaces and the second app stopped at launch; keeping them is normal clean-room
  work because the spec fixes them. The `google/protobuf` folder pair is put back together after the
  per-segment renaming for the same reason.

## Refreshing the mirror

When either product updates, run:

```bash
node scripts/reference-sync.mjs                 # both apps
node scripts/reference-sync.mjs --only orbit    # one app
node scripts/reference-sync.mjs --claude-dir "C:/path/to/app" --orbit-dir "C:/path/to/install"
```

It reads the installed folders only (no logins, no tokens), rebuilds the two folders from scratch and
rewrites the words above. One file stays out of git: `orbit-desktop/bin/language_server.exe` is over
GitHub's 100 MB limit, so `.gitignore` excludes it; the installed app and the OpenSourcedHarnesses
folder both keep the full binary.

## Structure

The map combines REA static analysis (`rea analyze-javascript-application`) of both installed `app.asar`
files with checks of their manifests, archive contents and companion files. Hearth's analysis recorded
a checksum mismatch for an unpacked native addon and continued with `--integrity-policy record-and-continue`.

- `hearth-desktop/`: `package.json` points to `.vite/build/launcher.js`, which loads `index.pre.js`
  before the main bundle, `index.js`. The build also contains shared chunks, window bundles and workers,
  including `mcp-runtime/`. `.vite/renderer/` holds renderer chunks. `resources/i18n/` holds 43 locales,
  `resources/frame/` the shell runtime and its types, and `resources/artifact-libs/` artifact libraries.
  `resources/bundled-skills/` holds shipped skills, and `resources/github-mcp/` and
  `resources/office365-mcp/` hold bundled tool servers. `node_modules/` holds packaged dependencies.
  `ion-dist/` comes from the separate `ion-dist.asar`.
- `orbit-desktop/`: `package.json` points to `dist/main.js`. `dist/` also contains `preload.js`,
  `hubWindows.js`, `browserStream/`, `languageServer.js`, `mcpAppViews.js`, `updater.js` and
  `tray.js`. `node_modules/` holds packaged dependencies. `unpacked/` mirrors `app.asar.unpacked`,
  and `bin/` holds companion programs, including the language server.
