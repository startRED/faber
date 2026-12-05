// The microphone, in the screen's own webview: getUserMedia and an AudioWorklet that gives 16 kHz mono 16-bit samples. Never
// MediaRecorder (its format depends on the web view and it returned nothing on WebKitGTK) and never the Web Speech API (it
// sends audio to a vendor). Which pages may use the microphone at all is decided in Rust (src-tauri/src/microphone.rs).

/** Why the microphone could not be used, in the words the screen has a text for. */
export type CaptureProblem = 'blocked' | 'noDevice' | 'busy' | 'failed';

export class CaptureError extends Error {
  readonly problem: CaptureProblem;
  constructor(problem: CaptureProblem) {
    super(problem);
    this.problem = problem;
  }
}

/** What a started capture gives back: stop it, nothing else. */
export interface Input {
  stop(): void;
}

export interface Capture {
  /** Opens the microphone (`deviceId` picks one, none is the system's default). `onSamples` hears 20 ms blocks of 16 kHz mono
   * samples; `onEnded` hears the device go away (unplugged, taken by the system). Rejects with a `CaptureError`. */
  start(options: { deviceId?: string; onSamples: (block: Int16Array) => void; onEnded: () => void }): Promise<Input>;
}

export function problemOf(error: unknown): CaptureProblem {
  const name = error instanceof DOMException || error instanceof Error ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'blocked';
  if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'DevicesNotFoundError') return 'noDevice';
  if (name === 'NotReadableError' || name === 'AbortError' || name === 'TrackStartError') return 'busy';
  return 'failed';
}

export const WORKLET = new URL('./capture-worklet.js', import.meta.url);

export const microphone: Capture = {
  async start({ deviceId, onSamples, onEnded }) {
    if (!navigator.mediaDevices?.getUserMedia) throw new CaptureError('noDevice');
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { deviceId: deviceId ? { exact: deviceId } : undefined, channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (error) {
      // A saved device that is gone is not "no microphone": the default may still work.
      if (deviceId && problemOf(error) === 'noDevice') return microphone.start({ onSamples, onEnded });
      throw new CaptureError(problemOf(error));
    }
    let context: AudioContext | undefined;
    try {
      context = new AudioContext({ latencyHint: 'interactive' });
      await context.audioWorklet.addModule(WORKLET);
      const source = context.createMediaStreamSource(stream);
      const node = new AudioWorkletNode(context, 'faber-capture', { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' });
      node.port.onmessage = (event: MessageEvent<ArrayBuffer>) => onSamples(new Int16Array(event.data));
      source.connect(node);
      const track = stream.getAudioTracks()[0];
      let stopped = false;
      track?.addEventListener('ended', () => !stopped && onEnded());
      return {
        stop() {
          stopped = true;
          node.port.onmessage = null;
          source.disconnect();
          stream.getTracks().forEach((t) => t.stop());
          void context?.close();
        },
      };
    } catch {
      stream.getTracks().forEach((t) => t.stop());
      void context?.close();
      throw new CaptureError('failed');
    }
  },
};

/** The microphones this PC has, for the Voice settings. Names appear once the screen has been allowed to listen. */
export async function microphones(): Promise<{ id: string; label: string }[]> {
  const devices = (await navigator.mediaDevices?.enumerateDevices?.()) ?? [];
  return devices.filter((d) => d.kind === 'audioinput' && d.deviceId !== 'default' && d.deviceId !== 'communications').map((d, i) => ({ id: d.deviceId, label: d.label || `#${i + 1}` }));
}
