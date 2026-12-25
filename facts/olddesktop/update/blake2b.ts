// BLAKE2b-512 (RFC 7693, no key), the hash minisign signs. Electron's crypto is built without it, though plain Node has it.
// JavaScript has no fast 64-bit integers, so every word is two 32-bit halves, low first.
const IV = new Uint32Array([
  0xf3bcc908, 0x6a09e667, 0x84caa73b, 0xbb67ae85, 0xfe94f82b, 0x3c6ef372, 0x5f1d36f1, 0xa54ff53a,
  0xade682d1, 0x510e527f, 0x2b3e6c1f, 0x9b05688c, 0xfb41bd6b, 0x1f83d9ab, 0x137e2179, 0x5be0cd19,
]);
const SIGMA = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
  [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4], [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
  [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13], [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
  [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11], [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
  [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5], [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
];
/** The columns, then the diagonals. */
const MIX = [[0, 4, 8, 12], [1, 5, 9, 13], [2, 6, 10, 14], [3, 7, 11, 15], [0, 5, 10, 15], [1, 6, 11, 12], [2, 7, 8, 13], [3, 4, 9, 14]];
/** Twelve rounds of eight mixes, each: where a, b, c, d, x and y start in their arrays. */
const PLAN = Uint8Array.from(Array.from({ length: 12 }, (_, round) =>
  MIX.flatMap((at, i) => [...at, SIGMA[round % 10]![2 * i]!, SIGMA[round % 10]![2 * i + 1]!].map((word) => word * 2))).flat());
const BLOCK = 128;

export class Blake2b512 {
  private readonly h = Uint32Array.from(IV);
  private readonly v = new Uint32Array(32);
  private readonly m = new Uint32Array(32);
  private readonly block = Buffer.alloc(BLOCK);
  private held = 0;
  private bytes = 0;

  constructor() {
    this.h[0]! ^= 0x01010040; // 64 bytes out, no key, one lane
  }

  update(data: Uint8Array): this {
    let at = 0;
    while (at < data.length) {
      // A full block waits for the next byte: the last one is mixed differently.
      if (this.held === BLOCK) {
        this.bytes += BLOCK;
        this.mix(false);
        this.held = 0;
      }
      const take = Math.min(BLOCK - this.held, data.length - at);
      this.block.set(data.subarray(at, at + take), this.held);
      this.held += take;
      at += take;
    }
    return this;
  }

  /** Call it once, at the end. */
  digest(): Buffer {
    this.bytes += this.held;
    this.block.fill(0, this.held);
    this.mix(true);
    const out = Buffer.alloc(64);
    this.h.forEach((half, i) => out.writeUInt32LE(half, i * 4));
    return out;
  }

  private mix(last: boolean): void {
    const { h, v, m, block } = this;
    for (let i = 0; i < 32; i += 1) m[i] = block.readUInt32LE(i * 4);
    v.set(h);
    v.set(IV, 16);
    v[24]! ^= this.bytes >>> 0;
    v[25]! ^= Math.floor(this.bytes / 0x100000000);
    if (last) {
      v[28] = ~v[28]!;
      v[29] = ~v[29]!;
    }
    for (let p = 0; p < PLAN.length; p += 6) {
      const a = PLAN[p]!, b = PLAN[p + 1]!, c = PLAN[p + 2]!, d = PLAN[p + 3]!, x = PLAN[p + 4]!, y = PLAN[p + 5]!;
      let al = v[a]!, ah = v[a + 1]!, bl = v[b]!, bh = v[b + 1]!, cl = v[c]!, ch = v[c + 1]!, dl = v[d]!, dh = v[d + 1]!;
      // a += b + x; d = (d ^ a) >>> 32; c += d; b = (b ^ c) >>> 24
      let low = al + bl + m[x]!;
      ah = (ah + bh + m[x + 1]! + Math.floor(low / 0x100000000)) >>> 0;
      al = low >>> 0;
      let l = dl ^ al, r = dh ^ ah;
      dl = r >>> 0;
      dh = l >>> 0;
      low = cl + dl;
      ch = (ch + dh + (low > 0xffffffff ? 1 : 0)) >>> 0;
      cl = low >>> 0;
      l = bl ^ cl;
      r = bh ^ ch;
      bl = ((l >>> 24) | (r << 8)) >>> 0;
      bh = ((r >>> 24) | (l << 8)) >>> 0;
      // a += b + y; d = (d ^ a) >>> 16; c += d; b = (b ^ c) >>> 63
      low = al + bl + m[y]!;
      ah = (ah + bh + m[y + 1]! + Math.floor(low / 0x100000000)) >>> 0;
      al = low >>> 0;
      l = dl ^ al;
      r = dh ^ ah;
      dl = ((l >>> 16) | (r << 16)) >>> 0;
      dh = ((r >>> 16) | (l << 16)) >>> 0;
      low = cl + dl;
      ch = (ch + dh + (low > 0xffffffff ? 1 : 0)) >>> 0;
      cl = low >>> 0;
      l = bl ^ cl;
      r = bh ^ ch;
      bl = ((r >>> 31) | (l << 1)) >>> 0;
      bh = ((l >>> 31) | (r << 1)) >>> 0;
      v[a] = al; v[a + 1] = ah; v[b] = bl; v[b + 1] = bh; v[c] = cl; v[c + 1] = ch; v[d] = dl; v[d + 1] = dh;
    }
    for (let i = 0; i < 16; i += 1) h[i]! ^= v[i]! ^ v[i + 16]!;
  }
}
