# Installed update verification

Run packaging and update checks in a disposable Windows profile. Use the signed release installer and keep the
production profile out of the test. Verify that the app opens and reports the tagged version and that the
installed command line can read the app's data. Check it in a profile without the Visual C++ redistributable.

For two signed Tauri builds, start from the older installation and exercise both the sidebar restart and an idle
tray update. Confirm the new version reopens in the same mode, no old processes remain, and the existing
conversation, settings and project paths load. Verify the same install and data folders are used. The unit tests
in `tests/node/desktop/updater.test.ts` and `tests/node/desktop/updates.test.ts` cover the internal update flow.

## Previous desktop installations

Electron and Tauri use the same Faber data directory for stored conversations and settings. They keep window
state, unsent text and pending attachments in separate browser profiles. The old WebView2 profile can also contain
drafts from before the earlier shell migration. Starting from an Electron profile selects a fresh Windows WebView2
profile. The app reads a bounded snapshot of the Electron draft stores into it and retains that destination on
later starts. Older profiles remain on disk, including any fields the app cannot import. On an in-place
Windows install, the installer replaces the older Apps entry and removes the previous packaged runtime files.

Before using an existing installation for the transition, finish any work and save unsent text and files outside
the app. Keep a backup of its data directory. The packaged transition still needs a disposable Windows proof with
an existing profile. Verify consumed and newly saved drafts, retained conversations and settings, one Apps entry,
and relaunch from the same installation folder. Exercise a concurrent manual install before treating the
handoff as qualified. Use Electron 1.0.2 for the real signed update path. Electron 1.0.3 lacks packaged version
metadata its update guard requires, so separately exercise the manual installer over its existing profile.
Both live feeds stay on the established build while this verification is open.

The release workflow assembles signed bundles and a manifest on the draft. Dispatch the CI workflow with
`cutover_tag` to run these checks in hosted Windows accounts. Its two reports record the installer digest,
the hash of the Windows updater signature and the test results. While the full draft manifest is being assembled,
the automatic test can use the Windows asset and its detached signature. Run the legacy draft screen scenario
with the app executable extracted from that same signed installer on an isolated Windows desktop.
Confirm that the window restores the fixture and that the final manifest's Windows URL and signature match
both hosted reports before copying the verified `sha256:…` into the repository Actions variable
`FABER_TAURI_VERIFIED_WINDOWS_INSTALLER` and re-run only the failed jobs of that release. The gate compares the
digest with the draft's Windows installer before publishing either channel. Every build has a new digest, so the first
run of each release stops here. Its `stuck` job then opens an issue labelled `stuck-release`, or comments on the open
one, with the version, the digest and these steps; it closes by itself once a release is public. Keep the gate until the
transition works for an Electron installation that skipped earlier releases.
