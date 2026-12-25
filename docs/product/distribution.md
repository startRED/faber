# License and distribution

The license, the providers' terms and how Faber is distributed.

## License

Faber is under the MIT License (`LICENSE`, SPDX `MIT`, R588). Faber is open source: anyone may use, change, share and
sell it, as long as the copyright notice and the license text stay with every copy. What users create with Faber
belongs to them.

## Provider terms

- Anthropic allows a user to sign in to the unmodified Claude Code binary with their own subscription, including
  inside another platform. Faber accepts Anthropic's Commercial Terms before shipping and never offers a claude.ai
  login of its own.
- OpenAI: Codex runs through its official CLI and app-server with the user's own login. Faber asks OpenAI for written
  confirmation.
- Faber never drives a chat website (ChatGPT, Claude) in a browser or copies its login session: that breaks the
  providers' terms and puts the user's account at risk.

## Distribution

- GitHub Releases on every tag, downloaded directly: an `.exe` (NSIS) installer for Windows x64. Faber's native addon exists
  only there, so releases after 2.0 have no Mac or Linux files: those installs stay on 2.0, whose updater takes a manifest
  without their system as no newer version, and v2.0.0 keeps the `.dmg`, AppImage and `.deb`.
- The Windows installer opens in the system's language when it is one of the app's five, else in English, with Faber's icon,
  mark and name. Its two pictures in `installer/windows/` are drawn from `docs/brand/` at the only sizes NSIS takes: 150 by 57
  and 164 by 314 pixels, 24-bit bitmaps.
- Uninstalling on Windows leaves the person's data, and so does the uninstaller's "Delete the application data" box: Tauri
  clears only the folders named after the bundle identifier. That is the window's browser profile,
  `%LOCALAPPDATA%\io.github.startred.faber`, with unsent text and attachments; it stays when the box is not ticked, and
  for people who came from 1.0 it is inside the data folder instead (`webview-tauri2`), where the box does not reach. What
  always stays is `%APPDATA%\Faber`, `%APPDATA%\Faber-chat-work` (Chat's private files), `%APPDATA%\Faber-storage.json` and
  any `Faber-storage` folder on a drive the person chose. That file is the only list of those folders, so it is read before
  it is deleted. The README's
  [Uninstall](../../README.md#uninstall-and-what-stays-on-your-computer) section says how to delete them. `Faber` and
  `Faber-chat-work` go together or not at all: with only one left, Faber refuses to start
  ([private Chat work](../design/chat-workspace.md)). An uninstaller that offers this must never use `RMDir /r`, which
  enters junctions and empties the folder they point to; project copies can hold junctions to folders that are not Faber's.
- One preview is scheduled daily and a stable follows weekly (R591). When the newest green `dev` commit on
  `main` includes new changes from a `feat`, `fix` or `perf` touching the shipped app since the last release tag,
  `auto-release.yml` tags `vX.Y.(Z+1)-preview.N` and starts the
  release as a GitHub pre-release. People who turned on "Receive previews" update to it through the built-in updater, from
  the fixed `preview-channel` release's `latest.json`. Every Wednesday `promote-stable.yml` rebuilds the newest preview
  published at least a day ago (with a complete manifest) as `vX.Y.Z`, the release `/releases/latest` points at, which
  everyone else reads (it can also be run by hand with a preview tag for an urgent fix). An urgent preview can be
  dispatched by hand from green code. A finished area still gets its
  minor bump by hand. The tag is the version; the
  release build writes it into `package.json`. The installer accepts semver pre-releases. Every release carries `SHA256SUMS.txt` and build provenance
  (`gh attestation verify <file> --repo startRED/faber`). `scripts/channel.mjs` holds the rules and its tests run in CI.
- No release goes out by itself yet, preview or stable: the run proves the signed installer over the public 2.0.0, and it stays
  a draft, which nobody can install, until a person confirms it ([how](../dev/update-proof.md#confirming-a-release)). When a release run ends
  with the release still a draft, for this or because a build failed, `release.yml` opens an issue labelled
  `stuck-release`, or comments on the open one, with the version, the digest to confirm and the next step, and closes it when one is public. A stuck draft
  does not hold back its code: the next daily preview builds it again under a new number. A draft whose run has not
  ended still counts as a build.
- No paid signing for now. Windows shows a SmartScreen notice; the README's [Install](../../README.md#install) section
  says how to go past it. The Microsoft Store and
  a code-signing certificate come back to the table when everything is complete.
- Later: winget and Flathub.
