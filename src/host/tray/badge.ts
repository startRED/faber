// The badge: an amber circle with the number of questions that wait for the person, drawn at run time on the tray picture
// that fits the display. Plain functions of RGBA pixels.

type Rgb = readonly [number, number, number];
/** The amber that means "needs you", and the dark ink printed on it [tokens]. */
export const AMBER: Rgb = [0xf2, 0xb1, 0x3c];
export const AMBER_INK: Rgb = [0x1d, 0x14, 0x04];

/** The character printed on the badge: 1 to 9, "+" for ten and more, nothing for none. */
export function glyph(needsYou: number): string | null {
  if (needsYou <= 0) return null;
  return needsYou <= 9 ? String(needsYou) : '+';
}

/** The 3 by 5 pixel font of the badge: one row per number, the left pixel in bit 2. */
const GLYPHS: Readonly<Record<string, readonly number[]>> = {
  1: [0b010, 0b110, 0b010, 0b010, 0b111],
  2: [0b111, 0b001, 0b111, 0b100, 0b111],
  3: [0b111, 0b001, 0b111, 0b001, 0b111],
  4: [0b101, 0b101, 0b111, 0b001, 0b001],
  5: [0b111, 0b100, 0b111, 0b001, 0b111],
  6: [0b111, 0b100, 0b111, 0b101, 0b111],
  7: [0b111, 0b001, 0b010, 0b010, 0b010],
  8: [0b111, 0b101, 0b111, 0b101, 0b111],
  9: [0b111, 0b101, 0b111, 0b001, 0b111],
  '+': [0b000, 0b010, 0b111, 0b010, 0b000],
};

/** The tray picture that fits a display scale: the smallest that is not smaller than 16 px times the scale, so the system
 * scales a picture down and never up. */
export function traySide(scale: number): 16 | 24 | 32 {
  if (!(scale > 1)) return 16;
  return scale <= 1.5 ? 24 : 32;
}

/** Circle diameter and pixel size of the character; both have the same parity, so the character sits in the middle. */
const SIZES: Readonly<Record<number, readonly [number, number]>> = { 16: [9, 1], 24: [14, 2], 32: [18, 2] };

/** Source-over of one colour on the RGBA pixel at `at`, with `cover` sixteenths of the pixel covered. */
function blend(px: Uint8Array, at: number, color: Rgb, cover: number): void {
  const under = (px[at + 3] ?? 0) * (16 - cover);
  const total = cover * 255 + under;
  if (total === 0) return;
  for (let i = 0; i < 3; i++) {
    px[at + i] = Math.floor(((color[i] ?? 0) * cover * 255 + (px[at + i] ?? 0) * under + Math.floor(total / 2)) / total);
  }
  px[at + 3] = Math.floor((total + 8) / 16);
}

/** The badge on a square RGBA picture: an amber circle at the bottom right with the character in dark ink. Null for a
 * picture it does not know how to draw on, so the caller keeps the plain icon. */
export function withBadge(rgba: Uint8Array, width: number, height: number, c: string): Uint8Array | null {
  const [size, rows] = [SIZES[width], GLYPHS[c]];
  if (!size || !rows || width !== height || rgba.length !== width * height * 4) return null;
  const [diameter, scale] = size;
  const out = Uint8Array.from(rgba);
  // Work in eighths of a pixel: 4 by 4 samples per pixel give the circle a soft edge.
  const [centre, radius, corner] = [width * 8 - diameter * 4, diameter * 4, width - diameter];
  for (let y = corner; y < width; y++) {
    for (let x = corner; x < width; x++) {
      let cover = 0;
      for (let s = 0; s < 16; s++) {
        const [dx, dy] = [x * 8 + (s % 4) * 2 + 1 - centre, y * 8 + (s >> 2) * 2 + 1 - centre];
        if (dx * dx + dy * dy <= radius * radius) cover++;
      }
      if (cover > 0) blend(out, (y * width + x) * 4, AMBER, cover);
    }
  }
  const [left, top] = [corner + (diameter - 3 * scale) / 2, corner + (diameter - 5 * scale) / 2];
  for (let y = 0; y < 5 * scale; y++) {
    for (let x = 0; x < 3 * scale; x++) {
      if (((rows[Math.floor(y / scale)] ?? 0) >> (2 - Math.floor(x / scale))) & 1) {
        out.set([...AMBER_INK, 255], ((top + y) * width + left + x) * 4);
      }
    }
  }
  return out;
}
