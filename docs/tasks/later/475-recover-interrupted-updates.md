# Make the Windows updater recover and reopen after an interrupted installer transaction

Area: Public self-update
Files: update/src/handoff.rs, winproc/src/dev_security.rs, installer/windows/
Depends: none

- Reopen Faber when the installer never ends or its exit cannot be confirmed (a slow one is waited for and Faber reopens after it). Recover the full install on FAT, exFAT, shares, and drive roots.
- Verify SMB destination identity and refuse drive-root installs before any writes.
- Keep the transaction lock across the final version check for legacy packages.
- Use isolated installer and profile fixtures to prove recovery, safe refusal, and serialization.
