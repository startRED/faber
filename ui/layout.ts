import { type Accessor, createMemo, createSignal, onCleanup } from 'solid-js';

// The window widths where the shell changes (docs/design/layout.md). ui/styles.css repeats the same two numbers in its
// media queries, so the first paint is right before any script runs; a screen test checks both sides of each edge.
//   wide:   1,100 px and more. The sidebar and an open running column sit beside the stage.
//   mid:    900 to 1,099 px. The sidebar sits beside the stage; an open running column overlays it.
//   narrow: 720 to 899 px. The sidebar is behind a button; an open running column overlays the stage.
export type Width = 'wide' | 'mid' | 'narrow';
export const WIDE_FROM = 1100;
export const MID_FROM = 900;

export function widthClass(px: number): Width {
  return px >= WIDE_FROM ? 'wide' : px >= MID_FROM ? 'mid' : 'narrow';
}

/** The window's width in pixels, kept up to date while the calling component lives. */
export function createWindowWidth(): Accessor<number> {
  const [px, setPx] = createSignal(window.innerWidth);
  const onResize = () => setPx(window.innerWidth);
  window.addEventListener('resize', onResize);
  onCleanup(() => window.removeEventListener('resize', onResize));
  return px;
}

/** The width class of the window, kept up to date while the calling component lives. */
export function createWidth(): Accessor<Width> {
  const px = createWindowWidth();
  return createMemo(() => widthClass(px()));
}

// What the person may drag (docs/design/layout.md). The sidebar and the running column keep these widths, in pixels, and the
// stage beside them never gets narrower than STAGE_MIN: ui/styles.css clamps a docked column with the same numbers, so a
// window that shrinks after a drag is right before any script runs.
export type Edge = 'side' | 'run';
/** What the right column shows. Each kind has its own usual width and its own stored drag (docs/design/layout.md). */
export type Kind = 'list' | 'browser' | 'changes' | 'terminal' | 'pr' | 'visual' | 'file' | 'aside';
export const KINDS: readonly Kind[] = ['list', 'browser', 'changes', 'terminal', 'pr', 'visual', 'file', 'aside'];
export interface Widths {
  side: number;
  /** A kind is absent until the person drags the column while it shows that kind: then it follows the window (`paneUsual`). */
  panes: Partial<Record<Kind, number>>;
}
export interface Limits {
  min: number;
  max: number;
}
export const SIDE: Limits & { fallback: number } = { min: 200, max: 420, fallback: 264 };
// The column may be dragged as wide as the window lets it (a page in Faber's browser reads best wide): only the stage's
// minimum beside a docked column, and the work area under one over the stage, hold it back.
export const RUN: Limits = { min: 300, max: 4000 };
/** The widest the column opens by itself, before anyone drags it. */
export const RUN_USUAL = 560;
/** The stage keeps 440 px, plus the 9 px gap the boards draw between the sidebar and its card (8 px of inset and the 1 px outline)
 * and the 2 px of the window's outline around the shell. */
export const STAGE_MIN = 451;
/** The reading column's width, which the running column never takes. */
export const READING = 760;

/** The widths an edge may take. A docked column leaves the stage STAGE_MIN; one over the stage may take its whole range. Where
 * the column docks, the sidebar leaves room for the column's minimum and the stage's. */
export function limitsOf(edge: Edge, win: number, side: number, docked: boolean): Limits {
  if (edge === 'side') return docked ? { ...SIDE, max: Math.max(SIDE.min, Math.min(SIDE.max, win - RUN.min - STAGE_MIN)) } : SIDE;
  // Over the stage the column covers at most the window, whatever was dragged.
  return { min: RUN.min, max: docked ? Math.max(RUN.min, Math.min(RUN.max, win - side - STAGE_MIN)) : Math.max(RUN.min, Math.min(RUN.max, win)) };
}

/** A width brought into its limits, in whole pixels. */
export const fit = (px: number, { min, max }: Limits) => Math.round(Math.max(min, Math.min(max, px)));

/** The running column's usual width: the room the window leaves beside the reading column and 20 px of air on each side of it, 360 to 560 px. */
export const autoRun = (win: number, side: number) => fit(win - side - READING - 40, { min: 360, max: RUN_USUAL });

/** The share of the work area that a page, a diff, a visual answer or a file opens at. */
export const PANE_SHARE = 0.64;
/** A side conversation opens at this share of the work area, inside these limits: a second chat, not a strip beside the first. */
export const ASIDE_SHARE = 0.4;
export const ASIDE: Limits = { min: 440, max: 640 };
/** The stage keeps at least this much when a wide view opens; under it the sidebar folds away until the view closes. */
export const STAGE_ROOMY = 560;
/** Whether a kind reads best wide (a page, a diff, a visual answer, a file). */
export const isWide = (kind: Kind) => kind !== 'list' && kind !== 'aside';

/** The width a kind opens at before anyone drags it, for a work area of `win` less `side` pixels. */
export function paneUsual(kind: Kind, win: number, side: number): number {
  if (kind === 'aside') return fit((win - side) * ASIDE_SHARE, ASIDE);
  if (isWide(kind)) return Math.round((win - side) * PANE_SHARE);
  return autoRun(win, side);
}

/** Whether the column sits beside the stage: the window has room for the sidebar (counted at most at its usual width, it gives
 * way), the column's minimum and the stage's. Under 900 px the sidebar is an overlay and the column covers the stage. */
export const dockable = (win: number, side: number) =>
  win >= MID_FROM && win - fit(side, { min: SIDE.min, max: SIDE.fallback }) - RUN.min - STAGE_MIN >= 0;

/** The widths kept in storage, or the usual ones for anything that is not a width. The single `run` width of earlier versions
 * becomes the width of every kind, once. */
export function savedWidths(raw: unknown): Widths {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const pick = (value: unknown, limits: Limits) => (typeof value === 'number' && Number.isFinite(value) ? fit(value, limits) : undefined);
  const stored = (r.panes && typeof r.panes === 'object' ? r.panes : {}) as Record<string, unknown>;
  const old = r.panes === undefined ? pick(r.run, RUN) : undefined;
  const panes: Partial<Record<Kind, number>> = {};
  for (const kind of KINDS) {
    const px = pick(stored[kind], RUN) ?? old;
    if (px !== undefined) panes[kind] = px;
  }
  return { side: pick(r.side, SIDE) ?? SIDE.fallback, panes };
}
