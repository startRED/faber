# Orbit

An agentic desktop application by Meridian. This tree is the whole application as the company sent it: the
built main process, the files Electron loads outside its archive, the helper programs it starts, and the
pinned dependencies.

Read anything, copy anything, adapt any part of it. Nothing here imports Faber and nothing here waits on
Faber; it is reference material.

## What is where

| Path | What it holds |
| --- | --- |
| `package.json` | the app manifest: name, version, dependencies |
| `dist/` | the built main process: windows, browser and webview control, the language server, MCP hosts, the updater, the tray, permissions and security state |
| `dist/proto/` | the protocol definitions the agent channel speaks |
| `dist/services/` | the background services the main process drives |
| `unpacked/` | files Electron loads outside the archive |
| `bin/` | the helper programs the app starts (compiled; their bytes keep the original words inside) |
| `node_modules/` | the pinned dependencies |

Code is minified because that is how the company shipped it; names, strings, settings and layout are intact.