import { Show } from 'solid-js';
import { Scene, type SceneName } from './illustrations/index.tsx';

// The brand's two drawings (docs/brand/mark.svg and lockup.svg), inline so they take the colour of the text around them.
// Inside the app they always take the ink colour and are never lime (docs/design/brand.md, "Brand"). The eyes are even-odd holes.
export const MARK = 'M49.93 2.69C54.37 2.69 55.52 5.11 57.82 8.53C58.84 10.04 62 14.66 62 16.28C62 21.1 47.72 19.92 47.72 30.11C47.72 38.29 59.02 39.02 59.02 53.78C59.02 57.48 57.08 61.31 53.16 61.31C38.8 61.31 24.4 61.31 10.04 61.31C5.09 61.31 2 56.87 2 51.95C2 44.67 9.7 21.13 13.92 15.9C16.48 12.73 20.35 11.2 24.07 9.85C29.06 8.04 45.32 2.69 49.93 2.69ZM33.67 28.28C33.67 29.39 32.78 30.29 31.67 30.29C30.56 30.29 29.67 29.39 29.67 28.28L29.67 22.81C29.67 21.7 30.56 20.8 31.67 20.8C32.78 20.8 33.67 21.7 33.67 22.81L33.67 28.28ZM42.03 31.58C42.03 32.69 41.13 33.59 40.03 33.59C38.92 33.59 38.03 32.69 38.03 31.58L38.03 26.46C38.03 25.35 38.92 24.46 40.03 24.46C41.13 24.46 42.03 25.35 42.03 26.46L42.03 31.58Z';

/** Curioso, square. Decorative: the words around it say what the screen is. */
export function Mark(props: { size: number; class?: string }) {
  return (
    <svg class={props.class} width={props.size} height={props.size} viewBox="0 0 64 64" aria-hidden="true">
      <path fill="currentColor" fill-rule="evenodd" d={MARK} />
    </svg>
  );
}

/** Curioso peeking up from behind a ledge, static, for the empty states. Only the top of him shows, eyes included. */
export function Peek(props: { scene?: SceneName }) {
  return (
    <div class="peek">
      <Mark size={64} />
      <Show when={props.scene}>{(scene) => <Scene name={scene()} />}</Show>
    </div>
  );
}
