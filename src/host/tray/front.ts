// What Windows says about the window in front, put to the tray's rules (`decide.ts`): may a notification show, and is a game
// in front. The reads are the native addon's; only Windows can tell today.
import { type Attention, coversMonitor, type Foreground, gameInFront, type Rect, windowsAttention } from './decide.ts';

/** contract-request: `SystemApi` of `src/native/types.ts` (branch ts/native), the two reads used here. */
export interface FrontReads {
  notificationState(): number;
  frontWindow(ownPid: number): { own: true } | { own: false; window: Rect; monitor: Rect } | null;
}

function foreground(reads: FrontReads, ownPid: number): Foreground | null {
  const front = reads.frontWindow(ownPid);
  if (front === null) return null;
  return front.own ? { own: true, covers: false } : { own: false, covers: coversMonitor(front.window, front.monitor) };
}

function state(reads: FrontReads): number | null {
  try {
    return reads.notificationState();
  } catch {
    return null;
  }
}

/** How a notification is delivered right now (R92): in full, as a chime only, or not at all. */
export function attention(reads: FrontReads | null, ownPid: number, windows = process.platform === 'win32'): Attention {
  if (!windows) return 'normal';
  if (reads === null) return 'soundOnly';
  const now = state(reads);
  const plain = windowsAttention(now, false);
  if (plain !== 'normal') return plain;
  const front = foreground(reads, ownPid);
  if (front === null) return 'soundOnly';
  return front.own ? 'silent' : windowsAttention(now, front.covers);
}

export function gameNow(reads: FrontReads | null, ownPid: number): boolean {
  if (reads === null) return false;
  const now = state(reads);
  // A locked screen, quiet time or an unknown state is never a game, so the window in front is read only for the others.
  const possible = now !== null && ((now >= 2 && now <= 5) || now === 7);
  return gameInFront(now, possible ? foreground(reads, ownPid) : null);
}
