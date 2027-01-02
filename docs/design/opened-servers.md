# Servers the AI opens

The MCP servers in Faber work as its skills do (R653): the AI reads one short index, judges by itself which ones the step it is
on needs, and opens those at that moment. Being listed starts nothing.

## What the AI reads

- The index follows the one of the skills, in the same form: `- name; use: when; not: when not`. Servers that fit the
  project's kind come first, then the general ones; those for another kind of project are named in one last line. It is
  2,400 bytes of lines at most, 900 for a model on this PC; what does not fit is named without its line.
- It compares before its first change and as each step begins, needs no name and no yes, and opens none when no line fits.
  The project orders the lines and opens nothing. No text is searched for names, so a name in pasted words, a file, a page
  or a tool's output starts nothing by itself.
- Lines of catalog servers are written by hand (`uses.ts`), and so are those of a few servers many people add
  (`server_index.ts`). For another one Faber starts the server once as the person saves it, and keeps one plain sentence of
  what it says of itself, or its tools' names, after the same check as any stranger's text; what could order the AI about
  is dropped. The person changes the line in the Catalog, and is asked for one where there is none.

## How one opens

Faber itself is the client (`src/projects/mcp_client.ts`). Its tool `mcp_server` opens a server by name, calls its tools and gives
the arguments they take, so a server opens in the middle of a request, alike in Claude Code, Codex, Antigravity and the
model on this PC, with no session started again. `src/engine/opened_servers.ts` asks the mode, the switches and the turn at
each call.

- Only in a Project with Full access, only what is in Faber and not Off, and never an install or a change of setup. Chat, the
  guarded modes and helpers have no such tool. A helper starts with the servers its lead has open (not on Antigravity), and a
  model on this PC sees the person's own servers and none of the catalog's.
- An open server belongs to the live session: the rules that close an idle session close it, and so do a switch, a change, a
  removal and the end of Faber, also in the middle of its opening; stopping the reply ends one that is still opening. The next
  call in the same conversation opens it again.
- Opened, it answers with its tools whole when they are few (12 KB, 3 KB on this PC), else their names, and `describe` gives
  the arguments of some. All of it is marked as the server's own words. Pictures reach the AI as pictures.
- One that fails says why in plain words (the app is closed, a sign-in is missing, the program ended), without its address or
  a value, and the AI is told to say what was missing and go on.

## When the AI uses it

The three choices of a skill, for every project or for one: **AI chooses** is the above; **Always** gives the server to the
AI's own program from the start, as before; **Off** is not listed and does not open, whoever asks. Antigravity takes no
server at a web address from the start, so its index says to open an Always one first. A server's drawn pages
([server apps](mcp-apps.md)) need the AI's own program, so they work only with Always.

A reply shows each server it opened with the AI's own reason, and the calls as that server's tools, where used skills are.

Codex keeps the tools of a thread's first turn: a conversation from before this goes on in a new thread, with Faber's
history, the first time there is a server to open.

Cost: nothing while none is open; one process per server and conversation while it is. Faber's per-conversation memory
limit does not count these processes yet.

Checks: `tests/node/projects/mcp_client.test.ts`, `tests/node/projects/server_index.test.ts`,
`tests/node/engine/opened_servers.test.ts`, `tests/ui/mcp-servers.check.ts`, `tests/ui/opened-servers.check.ts`. With the real AIs:
`node scripts/bench/server-eval.mjs --vendor <ai>`. On 2027-01-02 Claude Sonnet 5.6, Codex (Astra) and Antigravity (Helium), all at
medium, were each right in 14 of 14 everyday requests and in 4 of 4 kept back, half of them needing none; a server opened in
0.1 to 1.3 s.
