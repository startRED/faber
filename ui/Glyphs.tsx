import { For } from 'solid-js';
import type { Vendor } from './api.ts';

// The small drawings of the shell, from the approved mock: thin lines in the colour of the text around them. They are
// decoration; the words next to them say what they mean.
const PATHS = {
  filter: ['M4 6h16', 'M7 12h10', 'M10 18h4'],
  unarchive: ['M3 4h18v4H3z', 'M5 8v12h14V8', 'M12 17v-6', 'm9 14 3-3 3 3'],
  chat: ['M20.5 12a8.5 8.5 0 0 1-12.3 7.6L3.5 20.5l1-4.3A8.5 8.5 0 1 1 20.5 12z'],
  folder: ['M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'],
  // A git branch: two nodes and the line that leaves the trunk for one.
  chats: ['M4.5 4h9A1.5 1.5 0 0 1 15 5.5v5a1.5 1.5 0 0 1-1.5 1.5H8l-3.5 3v-3A1.5 1.5 0 0 1 3 10.5v-5A1.5 1.5 0 0 1 4.5 4z', 'M18 9h1.5a1.5 1.5 0 0 1 1.5 1.5v5a1.5 1.5 0 0 1-1.5 1.5v3L16 17h-4.5a1.5 1.5 0 0 1-1.5-1.5V15'],
  branch: ['M6 3v12', 'M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z', 'M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z', 'M18 9a9 9 0 0 1-9 9'],
  plus: ['M5 12h14', 'M12 5v14'],
  mic: ['M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3Z', 'M5 11a7 7 0 0 0 14 0', 'M12 18v3'],
  keyboard: ['M4 6h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z', 'M6 10h.01', 'M10 10h.01', 'M14 10h.01', 'M18 10h.01', 'M8 14h8'],
  // The plain speech bubble of the boards: the one shape that means "needs you".
  ask: ['M4 5h16v11H9l-5 4z'],
  right: ['m9 18 6-6-6-6'],
  // The drawings of the home and palette rows.
  code: ['m8 8-4 4 4 4', 'M16 8l4 4-4 4', 'M14 5l-4 14'],
  diff: ['M3.5 6a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0', 'M15.5 18a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0', 'M6 8.5V15a3 3 0 0 0 3 3h6.5', 'M18 15.5V9a3 3 0 0 0-3-3H8.5'],
  pr: ['M4 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0', 'M4 18a2 2 0 1 0 4 0 2 2 0 1 0-4 0', 'M16 18a2 2 0 1 0 4 0 2 2 0 1 0-4 0', 'M6 8v8', 'M18 16V9a3 3 0 0 0-3-3h-4', 'm13 4-2 2 2 2'],
  box: ['M3.5 7.5 12 3l8.5 4.5v9L12 21l-8.5-4.5z', 'M3.5 7.5 12 12l8.5-4.5', 'M12 12v9'],
  spark: ['M12 3c.6 4.6 3.4 7.4 8 8-4.6.6-7.4 3.4-8 8-.6-4.6-3.4-7.4-8-8 4.6-.6 7.4-3.4 8-8z'],
  min: ['M5 12h14'],
  restore: ['M5 8.5A1.5 1.5 0 0 1 6.5 7h9A1.5 1.5 0 0 1 17 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 5 17.5Z', 'M8 7V6.5A1.5 1.5 0 0 1 9.5 5h8A1.5 1.5 0 0 1 19 6.5v8a1.5 1.5 0 0 1-1.5 1.5H17'],
  max: ['M6.5 5h11A1.5 1.5 0 0 1 19 6.5v11a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 17.5v-11A1.5 1.5 0 0 1 6.5 5Z'],
  pin: ['M12 16v5', 'M8 3h8l-1 6 3 4H6l3-4z'],
  play: ['M7 4.5v15l12.5-7.5z'],
  left: ['m15 18-6-6 6-6'],
  check: ['m5 12.5 4.5 4.5L19 7.5'],
  down: ['m6 9 6 6 6-6'],
  fold: ['m6 15 6-6 6 6'],
  up: ['M12 19V5', 'M6 11l6-6 6 6'],
  clip: ['m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48'],
  search: ['M4 11a7 7 0 1 0 14 0 7 7 0 1 0-14 0', 'm20 20-3.5-3.5'],
  // The rays and the disc of "let the AI choose".
  auto: ['M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1', 'M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0'],
  // The sections of Settings on the boards: the gear, the sparkle of the AIs and the bell of the notices.
  gear: ['M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0', 'M5 12a7 7 0 1 0 14 0 7 7 0 1 0-14 0', 'M19 12h2.6M16.95 16.95l1.84 1.84M12 19v2.6M7.05 16.95l-1.84 1.84M5 12H2.4M7.05 7.05 5.21 5.21M12 5V2.4M16.95 7.05l1.84-1.84'],
  sparkle: ['M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9Z', 'M19 16v4', 'M17 18h4'],
  bell: ['M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9', 'M10.3 21a1.9 1.9 0 0 0 3.4 0'],
  panel: ['M5.5 4h13A2.5 2.5 0 0 1 21 6.5v11a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5v-11A2.5 2.5 0 0 1 5.5 4Z', 'M9 4v16'],
  // A picture (a frame, the sun and a hill) and a page with its corner folded: an attachment's and a file's marks on the boards.
  image: ['M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z', 'M9 10.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z', 'm21 15-5-5L5 21'],
  file: ['M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z', 'M14 2v6h6'],
  sheet: ['M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z', 'M14 2v4a2 2 0 0 0 2 2h4', 'M8 13h2M14 13h2M8 17h2M14 17h2'],
  close: ['M18 6 6 18', 'm6 6 12 12'],
  // An opened subagent: fill the stage as a full thread, and back to the column.
  expand: ['m15 3 6 0 0 6', 'M21 3l-7 7', 'm9 21-6 0 0-6', 'M3 21l7-7'],
  shrink: ['m4 14 6 0 0 6', 'M10 14l-7 7', 'm20 10-6 0 0-6', 'M14 10l7-7'],
  // The actions under an answer: copy, try again, and the terminal of the CLI.
  copy: ['M10 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2Z', 'M4 16V6a2 2 0 0 1 2-2h10'],
  loop: ['m17 2 4 4-4 4', 'M3 11v-1a4 4 0 0 1 4-4h14', 'm7 22-4-4 4-4', 'M21 13v1a4 4 0 0 1-4 4H3'],
  retry: ['M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8', 'M3 3v5h5'],
  undo: ['M9 14 4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11'],
  terminal: ['M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z', 'm7 9 3 3-3 3', 'M13 15h4'],
  menu: ['M4 6h16', 'M4 12h16', 'M4 18h16'],
  // A local commit: one dot on a line (the board's gitCommit).
  commit: ['M3 12h6', 'M15 12h6', 'M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0'],
  more: ['M4 12a1 1 0 1 0 2 0 1 1 0 0 0-2 0', 'M11 12a1 1 0 1 0 2 0 1 1 0 0 0-2 0', 'M18 12a1 1 0 1 0 2 0 1 1 0 0 0-2 0'],
  sliders: ['M20 7h-9', 'M14 17H5', 'M17 14a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z', 'M7 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z'],
  // The sections of Settings, the lock of the colours that cannot change, and the two ends of a theme file.
  user: ['M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2', 'M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z'],
  palette: ['M12 3a9 9 0 0 0 0 18c1.1 0 1.8-.8 1.8-1.8 0-.5-.2-.9-.5-1.2-.3-.3-.4-.7-.4-1.1 0-1 .8-1.8 1.8-1.8H17a4 4 0 0 0 4-4c0-4.4-4-8.1-9-8.1Z', 'M7 10a1 1 0 1 0 2 0 1 1 0 1 0-2 0', 'M11 7.5a1 1 0 1 0 2 0 1 1 0 1 0-2 0', 'M15 10a1 1 0 1 0 2 0 1 1 0 1 0-2 0'],
  plug: ['M12 22v-5', 'M9 8V2', 'M15 8V2', 'M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z'],
  gauge: ['m12 14 4-4', 'M3.3 19a10 10 0 1 1 17.4 0'],
  shield: ['M20 13c0 5-3.5 7.5-7.7 8.9a1 1 0 0 1-.6 0C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.2-2.7a1.2 1.2 0 0 1 1.6 0C14.5 3.8 17 5 19 5a1 1 0 0 1 1 1Z'],
  lock: ['M7 11V7a5 5 0 0 1 10 0v4', 'M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Z'],
  download: ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'm7 10 5 5 5-5', 'M12 15V3'],
  upload: ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'm17 8-5-5-5 5', 'M12 3v12'],
  // Under a message: read aloud, stop reading, edit, and the arrow that takes the thread to its end.
  speaker: ['M11 5 6 9H2v6h4l5 4V5Z', 'M15.5 8.5a5 5 0 0 1 0 7', 'M19 5a9 9 0 0 1 0 14'],
  stop: ['M7 7h10v10H7Z'],
  edit: ['M4 20h4L19 9l-4-4L4 16z'],
  end: ['M12 5v14', 'm19 12-7 7-7-7', 'M5 21h14'],
  // The buttons of the topbar that pick what the right column shows: the conversation's changes and Faber's browser.
  changes: ['M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z', 'M9 11h6', 'M12 8v6', 'M9 17h6'],
  // The page in the person's own browser, out of Faber.
  external: ['M15 3h6v6', 'M10 14 21 3', 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6'],
  globe: ['M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0', 'M3 12h18', 'M12 3a14 14 0 0 1 0 18', 'M12 3a14 14 0 0 0 0 18'],
  // The screen a page of Faber's browser is drawn at.
  monitor: ['M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z', 'M8 21h8', 'M12 17v4'],
  // The jobs of the catalog: one drawing per kind of tool, beside its name.
  bug: ['M8 10a4 4 0 0 1 8 0v4a4 4 0 0 1-8 0Z', 'M12 10v8', 'M4 13h4M16 13h4', 'm5 8 3 2M19 8l-3 2', 'm5 19 3-2M19 19l-3-2', 'M10 6 9 4M14 6l1-2'],
  flask: ['M9 3h6', 'M10 3v6l-5.5 9.5A1.7 1.7 0 0 0 6 21h12a1.7 1.7 0 0 0 1.5-2.5L14 9V3', 'M7.5 15h9'],
  feather: ['M20 12.5a6 6 0 0 0-8.5-8.5L5 10.5V19h8.5Z', 'M16 8 3 21', 'M17.5 15H9'],
  layers: ['m12 3 9 4.5-9 4.5-9-4.5Z', 'm3 12 9 4.5 9-4.5', 'm3 16.5 9 4.5 9-4.5'],
  list: ['M10 6h10', 'M10 12h10', 'M10 18h10', 'm4 6 1.5 1.5L8 5', 'm4 12 1.5 1.5L8 11', 'm4 18 1.5 1.5L8 17'],
  wand: ['m3 21 10-10', 'M15 3v3M15 12v3M10 7.5h3M17 7.5h3', 'm11.5 4.5 1.5 1.5M17 9l1.5 1.5M18.5 4.5 17 6'],
  database: ['M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0', 'M4 6v12a8 3 0 0 0 16 0V6', 'M4 12a8 3 0 0 0 16 0'],
  card: ['M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z', 'M2 10h20', 'M6 15h4'],
  cloud: ['M17.5 19H8a6 6 0 1 1 5.7-8h3.8a4 4 0 0 1 0 8Z'],
  phone: ['M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Z', 'M11 18h2'],
  megaphone: ['m3 10 16-5v14L3 14Z', 'M7 15.2V18a2 2 0 0 0 4 0v-1.6'],
  gamepad: ['M7 6h10a5 5 0 0 1 5 5v2a4 4 0 0 1-7 2.6l-.6-.6H9.6l-.6.6A4 4 0 0 1 2 13v-2a5 5 0 0 1 5-5Z', 'M6 11h4M8 9v4', 'M15 10h.01M17 12h.01'],
  dice: ['M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z', 'M8.5 8.5h.01M15.5 8.5h.01M12 12h.01M8.5 15.5h.01M15.5 15.5h.01'],
  // The kinds of step in a work log (docs/design/icons.md): one drawing each, beside the words that say what it did.
  read: ['M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z', 'M9.5 12a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0'],
  subagent: [
    'M12 3.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z',
    'M12 8.5v3',
    'M6.5 15.5v-1a2.5 2.5 0 0 1 2.5-2.5h6a2.5 2.5 0 0 1 2.5 2.5v1',
    'M6.5 15.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z',
    'M17.5 15.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z',
  ],
  // Two rings that overlap: another AI working beside this one.
  helper: ['M3.5 12a5 5 0 1 0 10 0 5 5 0 1 0-10 0', 'M10.5 12a5 5 0 1 0 10 0 5 5 0 1 0-10 0'],
  // One stem that forks into two arrows: Faber chose a way (a model, an effort, a route) and says which.
  decision: ['M12 21v-7', 'M12 14 6.5 8.5', 'm12 14 5.5-5.5', 'M6.5 12.5v-4h4', 'M13.5 8.5h4v4'],
  bolt: ['M13 2 4 14h7l-1 8 9-12h-7Z'],
  // The eight states of a conversation, each a different silhouette so colour is never the only cue
  // (working: an open ring; waiting: the "needs you" bubble; stuck: an hourglass; concluded: a ring with a check; ended without a conclusion:
  // a broken ring; interrupted: a ring with a pause; stopped: a ring with a square; failed: a warning triangle).
  'state-working': ['M21 12a9 9 0 1 1-9-9'],
  'state-waiting': ['M4 5h16v11H9l-5 4z'],
  // An hourglass: it works but gets nowhere (a silent step, the same call again and again).
  'state-stuck': ['M6 3h12', 'M6 21h12', 'M7 3v3a5 5 0 0 0 2 4l3 2-3 2a5 5 0 0 0-2 4v3', 'M17 3v3a5 5 0 0 1-2 4l-3 2 3 2a5 5 0 0 1 2 4v3'],
  'state-concluded': ['M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0', 'm8 12.2 2.8 2.8 5.2-5.6'],
  'state-ended': ['M20.46 15.08A9 9 0 0 1 10.44 20.86', 'M5.11 17.79A9 9 0 0 1 5.11 6.21', 'M10.44 3.14A9 9 0 0 1 20.46 8.92', 'M8.5 12h7'],
  'state-interrupted': ['M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0', 'M10 9v6', 'M14 9v6'],
  'state-stopped': ['M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0', 'M9.5 9.5h5v5h-5Z'],
  'state-failed': ['M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z', 'M12 9v4', 'M12 17h.01'],
  pick: ['M4 4l6.5 16 2.3-6.7L19.5 11Z', 'm13.5 13.5 6 6'],
  puzzle: ['M10 3h4v3a2 2 0 1 0 4 0V3h3v7h-3a2 2 0 1 0 0 4h3v7h-7v-3a2 2 0 1 0-4 0v3H3v-7h3a2 2 0 1 0 0-4H3V3Z'],
} as const;

export type GlyphName = keyof typeof PATHS;

/** The same drawing as markup, for the places that build their DOM by hand (the copy button of a code block). */
export const iconMarkup = (name: keyof typeof PATHS) =>
  `<svg class="i sm" viewBox="0 0 24 24" aria-hidden="true">${PATHS[name].map((d) => `<path d="${d}"/>`).join('')}</svg>`;

export function Icon(props: { name: keyof typeof PATHS; small?: boolean; class?: string }) {
  return (
    <svg class={`i${props.small ? ' sm' : ''}${props.class ? ` ${props.class}` : ''}`} viewBox="0 0 24 24" aria-hidden="true">
      <For each={PATHS[props.name]}>{(d) => <path d={d} />}</For>
    </svg>
  );
}

/** A vendor's shape and colour: a square for Claude, a diamond for Codex, a triangle for Antigravity, a neutral dot while Auto
 * is still choosing. The vendor's name always comes with it. */
export function VendorMark(props: { vendor?: Vendor }) {
  return <span class="mk" classList={{ claude: props.vendor === 'claude', codex: props.vendor === 'codex', gemini: props.vendor === 'gemini', local: props.vendor === 'local' }} aria-hidden="true" />;
}
