# Screen

Everything around a conversation: the sidebar, the homes, the running column, Settings, the command box, the look and the words. Before changing what a person sees, read [the rules](../../docs/product-rules.md) and search [the product map](../../docs/product-map.md).

## Code

- `ui/App.tsx`, `ui/main.tsx`, `ui/api.ts`: the shell, its first frame and its calls to the engine.
- `ui/Sidebar.tsx`, `ui/Grip.tsx`, `ui/layout.ts`: the lists and the widths.
- `ui/Running.tsx`, `ui/Details.tsx`, `ui/Background.tsx`, `ui/Commands.tsx`, `ui/Context.tsx`: the column of what runs now.
- `ui/RequestWork.tsx`: one request's work, in the same column.
- `ui/Settings.tsx`, `ui/settings-sections.ts`, `ui/Automatic.tsx`, `ui/Appearance.tsx`, `ui/TerminalSettings.tsx`: Settings. `src/engine/app.ts`, `src/store/settings.ts` keep them.
- `ui/Palette.tsx`, `ui/Shortcuts.tsx`, `ui/Find.tsx`, `ui/ContextMenu.tsx`, `ui/keys.ts`: the command box, the keys, search in a page and the right click.
- `ui/FirstRun.tsx`, `ui/Welcome.tsx`, `ui/Tutorial.tsx`, `ui/Empty.tsx`: the first minutes, and screens with nothing yet.
- `ui/Glyphs.tsx`, `ui/icons/kinds.tsx`, `ui/Mark.tsx`, `ui/Hole.tsx`, `ui/Ambient.tsx`, `ui/illustrations/scenes.tsx`: marks, icons and drawings.
- `ui/catalog-rows.tsx`, `ui/controls.tsx`: controls every screen shares. Use one of these before drawing another.
- `ui/WhatsNew.tsx`, `ui/ReportProblem.tsx`: news of a version and the report of a problem.
- `src/host/look.ts`, `assets/themes.json`: colours, worked out by the engine.
- `ui/styles/`: how every part looks, one file for each, in the order `ui/styles.css` lists; `base.css` has the tokens.
- `ui/locales/`: every word on screen, written by hand in each language.

## Depends on

- [answers](answers.md) and [composer](composer.md): what stands in the middle.
- [engine](engine.md): `src/shared/screen.ts` has the events the screen hears.
- desktop: the window, its title bar and the frame before the first script.

## Pages

| Page | Read it when |
| :-- | :-- |
| [product-rules](../../docs/product-rules.md) | Before a change a person sees: where a new thing goes, the taste cards it must not break |
| [product-map](../../docs/product-map.md) | Before a visible change: words, screens, settings, stored state, shell commands, features and their checks, known incoherences. Read whole on purpose, to find a second way to do a thing |
| [design/README.md](../../docs/design/README.md) | Before any screen change: the design in short, rules for every screen, the first frame, the screen cards |
| [layers](../../docs/design/layers.md) | How the shell moves: the sidebar, the running column, Settings and Catalog as layers; peek |
| [layout](../../docs/design/layout.md) | Window widths, titlebar, the homes, the running column |
| [sidebar](../../docs/design/sidebar.md) | Sidebar area lists, pinning, export, archive and footer |
| [running](../../docs/design/running.md) | The running column: rows, question cards, done cards, when it opens by itself |
| [settings](../../docs/design/settings.md) | The Settings screen |
| [looks](../../docs/design/looks.md) | Themes, presets, colour, type, motion, the one grammar, idle cost, effects |
| [scenes](../../docs/design/scenes.md) | Static drawings for empty screens and first run |
| [brand](../../docs/design/brand.md) | The mark, the app icon, empty states, brand rules |
| [icons](../../docs/design/icons.md) | The drawing of each kind of step and each state, and who is speaking: when a screen needs a picture for one |
| [instant-feedback](../../docs/design/instant-feedback.md) | Immediate acknowledgement during sends, saves and navigation |
| [first-run](../../docs/design/first-run.md) | The first run and the tutorial |
| [brand](../../docs/brand/) | Logo sources |

## Checks

`tests/ui/shell.check.ts`, `tests/ui/settings.check.ts`, `tests/ui/i18n.check.ts`, `tests/ui/one-place.check.ts`, `tests/node/projects/product_map.test.ts`, `tests/screen/scenarios/shell.ts`

## Decisions in force

Search [the decisions](../../docs/decisions.md) for the number before you go against one.

- R77: amber, coral and violet meanings are locked.
- R142: what's-new screen shows after every update.
- R209: everything eases in and out, never teleports.
- R618: first run asks one question, three profiles.
- R627: essential sidebar actions always have visible buttons.
- R651: clickable things show the hand pointer.
