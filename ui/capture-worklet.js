// Runs in the audio thread: takes the microphone as the browser gives it (any rate, any channel count) and hands the screen
// 20 ms blocks of 16 kHz mono 16-bit samples, the one format dictation uses. Nothing is stored here and nothing leaves the page.
const RATE = 16000;
const BLOCK = 320;

class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.step = sampleRate / RATE;
    this.position = 0;
    this.sum = 0;
    this.count = 0;
    this.block = new Int16Array(BLOCK);
    this.filled = 0;
  }

  process(inputs) {
    const channels = inputs[0];
    if (!channels || channels.length === 0) return true;
    const frames = channels[0].length;
    for (let i = 0; i < frames; i++) {
      let sample = 0;
      for (let c = 0; c < channels.length; c++) sample += channels[c][i];
      this.sum += sample / channels.length;
      this.count++;
      this.position++;
      // A box filter over each 16 kHz step: the average of the input samples that fall in it.
      if (this.position >= this.step) {
        this.position -= this.step;
        const value = Math.max(-1, Math.min(1, this.sum / this.count));
        this.sum = 0;
        this.count = 0;
        this.block[this.filled++] = value < 0 ? value * 32768 : value * 32767;
        if (this.filled === BLOCK) {
          const out = this.block;
          this.port.postMessage(out.buffer, [out.buffer]);
          this.block = new Int16Array(BLOCK);
          this.filled = 0;
        }
      }
    }
    return true;
  }
}

registerProcessor('faber-capture', Capture);
