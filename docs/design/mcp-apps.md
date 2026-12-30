# Apps of tool servers (MCP Apps)

When an MCP server's tool carries an app (`_meta.ui.resourceUri`, the `io.modelcontextprotocol/ui` extension, version
2026-01-26), the person sees that app, interactive, inside the reply, after the tool's step.

## Where

- Projects in Full access, the mode where tool servers run, with Claude Code and Codex. Antigravity shows text.
- The CLI is told the window draws apps only for the person's own project conversation: not for routing, titles, quick
  questions or Faber's helpers. Faber starts no MCP client of its own; the CLI's is used.
  - Claude Code: `CLAUDE_CODE_MCP_APPS_HOST=true` in the session's settings. It is undocumented: check it again when the
    CLI updates, with `mcp_status`, `mcp_read_resource` and `mcp_call`.
  - Codex: `capabilities.extensions` at `initialize`. It holds for the whole app-server process of Full access
    projects, so the helpers that share it hear it too; their calls draw nothing.
- A switch under "Tools you connected" (Catalog, Your extras) turns apps off; on by default. Off, nothing is advertised or kept,
  and drawn apps come down. Only the person changes it.

## What is kept

- The step keeps the server, the tool and the app's address; its input is the arguments. The server's whole result goes
  to the conversation's detail pages: at most 1 MiB each and 100 apps a conversation. Past a cap, and in a temporary
  chat, the step stays text. A branch copies them.
- The result is kept as plain text, its `_meta` included, which the server may not mean for anyone to read.
- The page itself is never kept. It is read from the server each time it is drawn. Faber starts no CLI to draw one: after
  a restart the line saying the app needs its server stays until the conversation's session runs again, which the next
  message does, and "Draw" then draws it. A subagent's calls draw none.

## The frame

- The same frame as a [view](show-view.md): single-use address on the visual origin, `sandbox="allow-scripts"`, the
  three live frames shared with views, 40 to 640 px high, and no height change while something waits for the person.
- The policy is built by the shell from `_meta.ui.csp` (`src/desktop/visual-page.ts`). Nothing declared means no
  network. `connectDomains` and `resourceDomains` widen only their directives, each entry `https://host[:port]`, `*.`
  allowed above two names; anything else is dropped. No frames, plugins, forms or base address whatever is declared, and
  private addresses stay blocked. With Web search off, or before the address filter is in place, the app is offline.
- Stricter than the specification, on purpose: there is no second sandbox proxy and no same-origin, so an app cannot use
  cookies or storage; `frameDomains`, `baseUriDomains` and device permissions are not granted; WebSocket and WebRTC stay
  off as in every Faber frame (`visual.js`). The page passes through the same rewriting as a drawn page.

## The bridge

- Answered: `ui/initialize`, `ping`, `tools/call`, `ui/open-link`, `ui/message`; sent: tool input, tool result or
  cancelled, theme changes, `ui/resource-teardown`; heard: initialized and size changed. Every other request gets a
  JSON-RPC error.
- `tools/call` reaches only the server of the step and only tools whose visibility includes `app`. Unless the tool says
  `readOnlyHint`, Faber's card under the app names the server, where it comes from, the tool and the arguments and waits
  for the person; one card at a time, one call at a time, and at most 30 calls that only read in a minute. No card or
  offer shows while the reply asks the person something, and while a card is up no frame changes height.
- The person's deny rules and hooks hold for these calls. Claude Code is asked to check each one (`check_permissions`),
  and a CLI that does not say `mcp_call_check_permissions_v1` runs none. A rule that would ask between replies refuses.
  Codex's `mcpServer/tool/call` goes straight to the server, past approval rules and hooks (its `call_mcp_tool`, 0.173.0),
  so with Codex an app draws and runs no tool.
- While a request of an app is under way its session counts as working, so neither the idle timer nor the limit of warm
  processes closes it. A server switched off for the project, removed, uninstalled or set up differently since the call
  ran answers its drawn apps nothing. The step keeps a hash of that setup, never the setup itself. This is known for
  Faber's own and the person's own servers and for entries of the project's `.mcp.json`; a server set up in the CLI itself
  is only refused when switched off for the project, since Faber never reads the CLI's settings.
- A drawn app is let go at once, leaving the line, when its server is removed, changed or switched off, the conversation
  leaves Full access, or Web search is turned off under a page with network: on the screen's `settings`, `access`, `list`
  and `catalog` events it asks the engine again (`mcp_app_check`). A hand edit of `.mcp.json` sends no event, so its
  page stays until drawn again, and its calls are refused. A call is judged once more right before it is sent.
- A call refused (not open to apps), failed, sent with no answer back, and answered too large (over 4 MiB) each say so.
  After the person allowed a call that did not come through, one line under the app says why.
- The tools an app ran that may have changed something stay noted on its step, the newest ten.
- A link shows its whole address and opens on the person's click. A message is only offered, as "Use this".
- An app reaches none of Faber's commands or tools: it can only post messages to the screen.

## Cost

A live app holds one of the three frames and one page lease; its HTML (at most 4 MiB) is held only while drawn. No
process or timer beyond the webview's own frame process.
