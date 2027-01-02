# Browser and control

A browser pane that belongs to Faber, where an agent opens, clicks and checks a page while the person watches. Control of other programs on the PC is separate and asks for more.

## Code

- `src/engine/browse.ts`: the browser as an agent's tool. Each call is checked before the pane does it.
- `src/engine/browser.ts`, `src/contract/pane.ts`: the rules of the pane. The engine decides, the desktop only draws.
- `src/host/pane/agent.ts`, `src/host/pane/act.js`: what the agent reads of a page and how a click finds its control. Parts are in `src/host/pane/`.
- `src/desktop/pane/app-view.ts`: the real views over the window. Parts are in `src/desktop/pane/`.
- `src/core/browser.ts`, `src/core/screens.ts`: which pages may load, and the sizes a page is checked at.
- `src/engine/computer.ts`: which session holds the control of the computer, and when it loses it.
- `ui/Site.tsx`, `ui/PageErrors.tsx`, `ui/Cookies.tsx`, `ui/Extensions.tsx`: the pane, its errors, shared cookies and extensions.

## Depends on

- [permissions](permissions.md): what a page shows is masked before an agent reads it.
- [desktop](desktop.md): the pane is a native view above everything the screen draws, so a menu over it makes it step aside.
- checks: uses its pictures as proof.

## Pages

| Page | Read it when |
| :-- | :-- |
| [app-control](../../docs/design/app-control.md) | Named app targets, stable refs, hidden screens and preserved agent permissions |
| [computer-control](../../docs/design/computer-control.md) | Computer control: the card, where it works, what is pinned, what it is not |
| [eyes-proof](../../docs/dev/eyes-proof.md) | Running the hidden desktop window capture and UI Automation experiment |
| [aside-study](../../docs/research/aside-study.md) | A static study of another app's browser and desk, and the build order the browser lane follows |

## Checks

`tests/node/engine/browse.test.ts`, `tests/node/engine/computer.test.ts`, `tests/ui/site.check.ts`, `tests/screen/scenarios/browser_pane.ts`

## Decisions in force

Search [the decisions](../../docs/decisions.md) for the number before you go against one.

- R577: extension developer mode off by default, separate profile.
- R586: see-other-windows key shown at first run, off.
- R616: developer pane loads only person-picked unpacked extensions.
