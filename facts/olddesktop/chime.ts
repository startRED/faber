// Faber's original two-note chime: 480 ms of mono 16-bit PCM, with soft edges and a decaying fifth.
const RATE = 24_000;
const SAMPLES = (RATE * 48) / 100;

export function chimeWav(): Buffer {
  const wav = Buffer.alloc(44 + SAMPLES * 2);
  wav.write('RIFF', 0, 'latin1');
  wav.writeUInt32LE(36 + SAMPLES * 2, 4);
  wav.write('WAVEfmt ', 8, 'latin1');
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(RATE, 24);
  wav.writeUInt32LE(RATE * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36, 'latin1');
  wav.writeUInt32LE(SAMPLES * 2, 40);
  for (let i = 0; i < SAMPLES; i++) {
    const t = i / RATE;
    const note = (start: number, hz: number) => {
      const age = t - start;
      if (age < 0) return 0;
      const envelope = Math.min(age / 0.008, 1) * Math.exp(-10 * age) * Math.min((0.48 - t) / 0.025, 1);
      return Math.sin(2 * Math.PI * hz * age) * envelope;
    };
    wav.writeInt16LE(Math.trunc((note(0, 660) + note(0.14, 990)) * 7000), 44 + i * 2);
  }
  return wav;
}
