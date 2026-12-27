# Proof of an update

What proves that people's Faber can take a release, and what is left to a person. The installer itself is described in
[Windows installer](windows-installer.md).

| Proof | When | What it shows |
|---|---|---|
| `installer-proof.yml` | a push to `check/ts-installer-<n>` | Everything an install can meet: from nothing, over 2.0.0, both open at once, failures, this Faber's own updates, back to 2.0, uninstall. Its installers are signed with a key made in the run. |
| `release-build.yml` | every release | The file people will get. The updater's own code takes its signature for that version with the key inside Faber, then an untouched public 2.0.0 in the tray finds it, updates itself, opens and still has its conversation. |
| `release-trial.yml` | a push to `check/ts-release-<n>` | The same build, signature and proof for a version of each channel, with a key made in the run. It has no secret and can only read the repository. |

None of them runs on a PC with a real Faber: both share the same folders and registry keys. The release proof starts from
2.0.0 alone. This Faber's own updater is proven by `installer-proof.yml`, which reads the same manifest with the same code.

## Confirming a release

The preview of a landing needs none: it is public once the proof above and the checks of its commit pass (R636). A stable, or a preview tagged by hand, waits as a draft, which nobody can install, until a person confirms its installer. The run ends red on purpose
and its `stuck` job opens an issue labelled `stuck-release`, or comments on the open one, with the version, the digest and
these steps:

1. Download the installer from the draft, install it and use it for a while.
2. Copy the `sha256:…` of the issue into the repository Actions variable `FABER_TAURI_VERIFIED_WINDOWS_INSTALLER`.
3. Run only the failed jobs of that release again.

The gate compares that digest with the draft's installer before either channel sees the release, and every build has a new
one. The issue closes by itself once a release is public. If the run stopped before the draft had its installer, there is no
digest and the issue says to look at the job that failed.
