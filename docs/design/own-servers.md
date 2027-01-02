# Your own servers

Your extras, in the Catalog, ends with "Tools you connected": "Add server" opens a small form in place, with a name and either a
program (arguments one per line, `NAME=value` variables) or a web address (`Name: value` headers). A row says "Yours", shows
when the AI should open it, and has the three choices of [when the AI uses it](opened-servers.md#when-the-ai-uses-it) for every
project or the one picked above, "Edit" and "Remove" (which asks once, in place).

- Only the person adds, edits or removes one (`Write Person`), by hand or from [outside Faber](outside-tools.md); no agent command does, and none reads the list.
- The values of variables and headers never come back from the engine: an edit shows their names, and an empty value keeps
  the saved one. The form says they are kept as plain text in Faber's data.
- They are kept in `faber-trust/own-mcp/servers.json`, in a folder of their own so no read of the settings carries them.
  Claude Code's file tools may neither read nor change it in any mode, and Faber's own file checks treat it as a secret.
  Codex and Antigravity have no such rule for their own tools, and **a shell in Full access can reach it** with any of
  the three: Full access reaches the whole computer.
- Claude Code reads them from a config file of that session in the same folder, never from its command line. The file is
  removed with the session, and what a crash left is removed at the next start.
- npm and npx leave the project for an empty folder there before they read anything, so nothing in a repository's
  `node_modules` or `.npmrc` can stand in for the package or for `node`. Other programs start in the project's folder, and the form says so.
- At most 20 servers and 16 KiB together.
- The AI opens one by itself when a step needs it ([how](opened-servers.md)); saved without a line of use, it starts once for Faber to write one.
- They are used in Projects in Full access only; one set to Always is listed as `own-<name>`, never through a shell (`npx` resolves to
  `node` and its script).
- A web address is https, or http for this computer only. Antigravity's own program takes programs only; the AI opens a web one through Faber.
- A change starts the session again with the next message, never during a reply.
