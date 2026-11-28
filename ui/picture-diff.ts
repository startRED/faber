import { createSignal } from 'solid-js';

const initial = () => { try { return localStorage.getItem('faber.pictureChanges') !== 'off'; } catch { return true; } };
const [showPictureChanges, changePictureChanges] = createSignal(initial());
export { showPictureChanges };
export function setShowPictureChanges(show: boolean) {
  try { localStorage.setItem('faber.pictureChanges', show ? 'on' : 'off'); } catch { return; }
  changePictureChanges(show);
}

export interface ChangeBox { x: number; y: number; width: number; height: number }

/** Compare equally sized, already downscaled RGBA pictures. */
export function pictureDiff(before: Uint8ClampedArray, after: Uint8ClampedArray, width: number, height: number): { boxes: ChangeBox[]; almostEverything: boolean } {
  if (!width || !height || before.length !== width * height * 4 || after.length !== before.length) return { boxes: [], almostEverything: false };
  const cell = 10;
  const columns = Math.ceil(width / cell);
  const rows = Math.ceil(height / cell);
  const changed = new Uint8Array(columns * rows);
  let count = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4;
    if (Math.max(Math.abs(before[i]! - after[i]!), Math.abs(before[i + 1]! - after[i + 1]!), Math.abs(before[i + 2]! - after[i + 2]!), Math.abs(before[i + 3]! - after[i + 3]!)) > 24) {
      count++;
      changed[Math.floor(y / cell) * columns + Math.floor(x / cell)] = 1;
    }
  }
  if (count > width * height * 0.4) return { boxes: [], almostEverything: true };
  const boxes: ChangeBox[] = [];
  for (let n = 0; n < changed.length; n++) {
    if (!changed[n]) continue;
    const pending = [n];
    changed[n] = 0;
    let minX = columns, minY = rows, maxX = 0, maxY = 0;
    while (pending.length) {
      const index = pending.pop()!;
      const x = index % columns, y = Math.floor(index / columns);
      minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const nx = x + dx!, ny = y + dy!, next = ny * columns + nx;
        if (nx >= 0 && nx < columns && ny >= 0 && ny < rows && changed[next]) { changed[next] = 0; pending.push(next); }
      }
    }
    boxes.push({ x: minX * cell, y: minY * cell, width: Math.min(width, (maxX + 1) * cell) - minX * cell, height: Math.min(height, (maxY + 1) * cell) - minY * cell });
  }
  while (boxes.length > 6) {
    let a = 0, b = 1, distance = Infinity;
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const p = boxes[i]!, q = boxes[j]!;
      const d = Math.hypot(p.x + p.width / 2 - q.x - q.width / 2, p.y + p.height / 2 - q.y - q.height / 2);
      if (d < distance) { distance = d; a = i; b = j; }
    }
    const p = boxes[a]!, q = boxes[b]!;
    const x = Math.min(p.x, q.x), y = Math.min(p.y, q.y);
    boxes[a] = { x, y, width: Math.max(p.x + p.width, q.x + q.width) - x, height: Math.max(p.y + p.height, q.y + q.height) - y };
    boxes.splice(b, 1);
  }
  return { boxes, almostEverything: false };
}
