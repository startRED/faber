# Installed update verification

Run packaging and update checks in a disposable Windows profile. Use the signed release installer and keep the
production profile out of the test. Verify that a clean install opens and that both the application and the
command line report the tagged version.

For two signed Tauri builds, start from the older installation and exercise both the sidebar restart and an idle
tray update. Confirm the new version reopens in the same mode, no old processes remain, and the existing
conversation, settings and project paths load. Verify the same install and data folders are used. The unit tests
in `src-tauri/src/update.rs` and `src-tauri/src/update/handoff.rs` cover the internal update flow.

## Previous desktop installations

Electron and Tauri use the same Faber data directory for stored conversations and settings. They keep window
state, unsent text and pending attachments in separate browser profiles. The old WebView2 profile can also contain
drafts from before the earlier shell migration. Moving between profiles does not reconcile edits or deletions.

Before using an existing installation for the transition, finish any work and save unsent text and files outside
the app. Keep a backup of its data directory. The packaged transition still needs a disposable Windows proof with
an existing profile, including consumed and newly saved drafts, retained data and installer/relaunch behavior.
Also exercise a concurrent manual install before treating the handoff as qualified.
Some older installed builds cannot resolve their update version and need a manual installer. Both live feeds
stay on the established build while this verification is open.

The release workflow assembles signed bundles and a manifest on the draft. After the exact Windows installer
passes the disposable-profile transition, copy its `sha256:…` asset digest into the repository Actions variable
`FABER_TAURI_VERIFIED_WINDOWS_INSTALLER` and re-run only the failed jobs of that release. The gate compares the
digest with the draft's Windows installer before publishing either channel. Keep the gate until the transition
works for an Electron installation that skipped earlier releases.
