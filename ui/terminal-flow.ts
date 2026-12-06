// Two small rules of the terminal's screen, apart from the emulator so a check can run them without loading it.

/** What the screen may hold of output it has not drawn yet (a window that is hidden draws nothing): about 1 MiB of text. Past it
 * the screen drops all of it, never part of it, and paints the engine's replay instead, so no escape sequence is ever cut. */
export const PENDING_MAX = 1_048_576;

/** A link the person clicked in the terminal's output, as the address to open: only http and https, never a file, a script or
 * another program's scheme, whatever the link's text says. Nothing for anything else. */
export function allowedLink(uri: string): string | undefined {
  try {
    const url = new URL(uri);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}
