// What a person clicked can be refused outside the screen that holds the button: the disk is full, no program opens the
// link. Such a click ends here, so the reason is always said, wherever the button is.

type Tell = (err?: unknown) => void;
let tell: Tell | undefined;

/** The app says how a refusal shows; called with nothing, it puts the last one away. Returns the way to stop. */
export function onRefused(say: Tell): () => void {
  tell = say;
  return () => { if (tell === say) tell = undefined; };
}

/** Runs what a click asked for. A refusal is said on screen, and the reason of an earlier click never stays beside this one. */
export function attempt(run: () => Promise<unknown>): void {
  tell?.();
  void run().catch((err: unknown) => tell?.(err));
}
