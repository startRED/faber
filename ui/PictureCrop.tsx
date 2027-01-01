import { createSignal, onCleanup, Show } from 'solid-js';
import { Portal } from 'solid-js/web';
import { t } from './i18n.ts';

export interface PictureCropResult { mediaType: string; base64: string }
export function PictureCrop(props: { src: string; partName?: string; target?: () => HTMLElement | undefined; onActiveChange?: (active: boolean) => void; onDone: (image: PictureCropResult, partName?: string) => void }) {
  const [active, setActive] = createSignal(false);
  const [start, setStart] = createSignal<{ x: number; y: number }>();
  const [end, setEnd] = createSignal<{ x: number; y: number }>();
  let image: HTMLImageElement | undefined;
  const cancel = () => { setActive(false); setStart(undefined); setEnd(undefined); props.onActiveChange?.(false); };
  const begin = () => { props.onActiveChange?.(true); image = props.target?.()?.querySelector('img') ?? undefined; setActive(true); };
  const key = (event: KeyboardEvent) => {
    if (active() && event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); cancel(); }
  };
  window.addEventListener('keydown', key, true);
  onCleanup(() => window.removeEventListener('keydown', key, true));
  const point = (event: PointerEvent) => {
    const rect = image!.getBoundingClientRect();
    return { x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)), y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)) };
  };
  const finish = (a?: { x: number; y: number }, b?: { x: number; y: number }) => {
    if (!image?.naturalWidth || !image.naturalHeight) {
      const loaded = new Image(); loaded.onload = () => { image = loaded; finish(a, b); }; loaded.src = props.src; return;
    }
    const margin = 0.02;
    const x = a && b ? Math.max(0, Math.min(a.x, b.x) - margin) : 0;
    const y = a && b ? Math.max(0, Math.min(a.y, b.y) - margin) : 0;
    const right = a && b ? Math.min(1, Math.max(a.x, b.x) + margin) : 1;
    const bottom = a && b ? Math.min(1, Math.max(a.y, b.y) + margin) : 1;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round((right - x) * image.naturalWidth));
    canvas.height = Math.max(1, Math.round((bottom - y) * image.naturalHeight));
    const context = canvas.getContext('2d');
    if (!context) return;
    context.drawImage(image, x * image.naturalWidth, y * image.naturalHeight, (right - x) * image.naturalWidth, (bottom - y) * image.naturalHeight, 0, 0, canvas.width, canvas.height);
    const base64 = canvas.toDataURL('image/png').split(',')[1]!;
    canvas.width = canvas.height = 0;
    cancel();
    props.onDone({ mediaType: 'image/png', base64 }, props.partName);
  };
  const area = (overlay: boolean) => <div class="picture-crop-image" classList={{ 'picture-crop-overlay': overlay, picking: active() }} onPointerDown={(event) => {
    if (!active()) return;
    event.currentTarget.setPointerCapture(event.pointerId); const p = point(event); setStart(p); setEnd(p);
  }} onPointerMove={(event) => { if (start()) setEnd(point(event)); }} onPointerUp={(event) => {
    const a = start(); if (a) finish(a, point(event));
  }}>
    <Show when={!overlay}><img ref={image} src={props.src} alt={t('beforeAfter.after')} draggable={false} /></Show>
    <Show when={start() && end()}><span class="picture-crop-selection" style={{ left: `${Math.min(start()!.x, end()!.x) * 100}%`, top: `${Math.min(start()!.y, end()!.y) * 100}%`, width: `${Math.abs(start()!.x - end()!.x) * 100}%`, height: `${Math.abs(start()!.y - end()!.y) * 100}%` }} /></Show>
  </div>;
  return <div class="picture-crop">
    <button type="button" class="btn" aria-pressed={active()} onClick={(event) => {
      if (active()) cancel(); else if (event.detail === 0) finish(); else begin();
    }}>{t(active() ? 'beforeAfter.cancelPoint' : 'beforeAfter.point')}</button>
    <Show when={active()}><span class="picture-crop-hint">{t('beforeAfter.pointHint')}</span>
      <Show when={props.target?.()} fallback={area(false)}>{(target) => <Portal mount={target()}>{area(true)}</Portal>}</Show>
    </Show>
  </div>;
}
