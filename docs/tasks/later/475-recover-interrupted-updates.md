# Make the Windows updater recover and reopen after an interrupted installer transaction

Area: Public self-update
Files: update/src/handoff.rs, winproc/src/dev_security.rs, installer/windows/
Depends: none

- Reopen Faber when the installer times out or its exit cannot be confirmed. Recover the full install on FAT, exFAT, shares, and drive roots.
- Verify SMB destination identity and refuse drive-root installs before any writes.
- Keep the transaction lock across the final version check for legacy packages.
- Use isolated installer and profile fixtures to prove recovery, safe refusal, and serialization.
