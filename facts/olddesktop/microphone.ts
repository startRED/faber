// Who may use the microphone (docs/design/voice.md): Faber's own screen, for dictation, and nobody else. The browser pane, a
// page an agent opens and the sandboxed frames of an answer never get it, and no page gets the camera.
import { isScreen } from './rules.ts';

export type Wanted = { permission: string; media: readonly string[] };

/** Whether the screen's window may have what `page` asks: the microphone alone, and the clipboard (Copy, and the "Paste" of
 * the right-click menu, which otherwise asks the person every time). Everything else a browser grants is refused. */
export function granted({ permission, media }: Wanted, page: string): boolean {
  if (!isScreen(page)) return false;
  if (permission === 'media') return media.length > 0 && media.every((kind) => kind === 'audio');
  return permission === 'clipboard-read' || permission === 'clipboard-sanitized-write';
}
