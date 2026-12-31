# Hearth

A desktop chat application by Meridian. This tree is the whole application as the company sent it: built
bundles for the main process, renderer chunks, the shell runtime, every language the app ships, the tool
servers it bundles, the skills it ships with, and its pinned dependencies.

Read anything, copy anything, adapt any part of it. Nothing here imports Faber and nothing here waits on
Faber; it is reference material.

## What is where

| Path | What it holds |
| --- | --- |
| `package.json` | the app manifest: name, version, dependencies |
| `.vite/build/` | built main-process bundles: one file per window and tool host (windows, computer use, the CLI host, the finder, updates) |
| `.vite/renderer/` | renderer chunks of the chat surface |
| `resources/frame/` | the shell runtime, its types and the document rewrite helpers |
| `resources/i18n/` | every language the app ships, 43 locales |
| `resources/bundled-skills/` | the skills the app ships with |
| `resources/github-mcp/`, `resources/office365-mcp/` | the two tool servers the app bundles |
| `resources/artifact-libs/` | libraries the rendered artifacts use |
| `ion-dist/` | rendered assets, including the wasm helpers |
| `node_modules/` | the pinned dependencies |

Code is minified because that is how the company shipped it; names, strings, settings and layout are intact.