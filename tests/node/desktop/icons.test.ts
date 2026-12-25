// The app icon: the Windows icon holds every size the shell asks for, and the two small ones are the hand-tuned drawings.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const icon = (name: string): Buffer => readFileSync(new URL(`../../../installer/icons/${name}`, import.meta.url));
const tray = (side: number): Buffer => readFileSync(new URL(`../../../assets/tray-${side}.png`, import.meta.url));

/** The frames of an ICO file: the side in pixels and the bytes of its picture, from the directory at the top of the file. */
function frames(ico: Buffer): [number, Buffer][] {
  assert.deepEqual([ico.readUInt16LE(0), ico.readUInt16LE(2)], [0, 1], 'not an icon file');
  return Array.from({ length: ico.readUInt16LE(4) }, (_, i) => {
    const entry = 6 + 16 * i;
    const offset = ico.readUInt32LE(entry + 12);
    return [ico.readUInt8(entry) || 256, ico.subarray(offset, offset + ico.readUInt32LE(entry + 8))];
  });
}

test('icon.ico has the six sizes, and the small ones are the tuned drawings', () => {
  const all = frames(icon('icon.ico'));
  assert.deepEqual(all.map(([side]) => side), [16, 24, 32, 48, 64, 256]);
  for (const [side, bytes] of all) {
    assert.ok(bytes.subarray(0, 8).equals(Buffer.from('\x89PNG\r\n\x1a\n', 'latin1')), `the ${side} px frame is not a PNG`);
    if (side < 32) assert.ok(bytes.equals(icon(`${side}x${side}.png`)), `the ${side} px frame is not ${side}x${side}.png`);
  }
});

test('the tray has one picture for each scale, and each is the size it says', () => {
  for (const side of [16, 24, 32]) {
    const png = tray(side);
    // The width and the height come right after "IHDR".
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [side, side]);
  }
  for (const side of [16, 24]) assert.ok(tray(side).equals(icon(`${side}x${side}.png`)));
});
