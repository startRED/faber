// Voice input (docs/design/voice.md): the pause detector, the words that go into the draft, the hint list, the controller's
// states and the message box around it. Nothing here opens a microphone or a process: a fake input feeds samples and a fake
// recogniser answers, the two seams the product's own code is built on.
import { createComponent, createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { CaptureError, type Capture, type CaptureProblem, WORKLET } from '../../ui/capture.ts';
import { Composer } from '../../ui/Composer.tsx';
import {
  buildHints, createVoice, fileNames, HOLD_MS, insertSpoken, MAX_SECONDS, normalizeSpoken, type Recogniser, RATE, Segmenter, WARN_SECONDS,
} from '../../ui/dictation.ts';
import { t } from '../../ui/i18n.ts';
import { check, deepEqual, equal, ok } from './check.ts';

const later = (ms = 0) => new Promise<void>((done) => setTimeout(done, ms));
const settle = async () => { for (let i = 0; i < 6; i++) await later(); };

/** A tone (speech, for the detector) or a hush of the room, as 16 kHz samples. */
const tone = (seconds: number, amplitude = 9000) => Int16Array.from({ length: Math.round(seconds * RATE) }, (_, i) => Math.round(Math.sin(i / 9) * amplitude));
const hush = (seconds: number) => Int16Array.from({ length: Math.round(seconds * RATE) }, (_, i) => (i % 7) * 12 - 40);
const join = (...parts: Int16Array[]) => {
  const out = new Int16Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};

check('voice: pauses cut speech into phrases, and a click is not speech', () => {
  const segmenter = new Segmenter();
  const phrases: Int16Array[] = [];
  for (const part of [hush(1), tone(0.06), hush(1), tone(1), hush(1.2), tone(0.5), hush(0.1)]) phrases.push(...segmenter.push(part).closed);
  const last = segmenter.flush();
  if (last) phrases.push(last);
  equal(phrases.length, 2, 'the click is dropped; the two spoken phrases stay');
  ok(phrases[0]!.length > 17_000 && phrases[0]!.length < 26_000, `a one second phrase is cut near its length, not ${phrases[0]!.length}`);
  ok(phrases[1]!.length > 8_000 && phrases[1]!.length < 20_000, `the half second one too: ${phrases[1]!.length}`);
  const quiet = new Segmenter();
  quiet.push(hush(5));
  equal(quiet.flush(), undefined, 'a room with nothing said gives nothing to recognise');
});

check('voice: a phrase is cut after 30 seconds without a pause', () => {
  const segmenter = new Segmenter();
  const closed = segmenter.push(tone(31)).closed;
  equal(closed.length, 1, 'one long phrase is cut at the limit');
  ok(closed[0]!.length <= RATE * 30 + 4000, 'and not longer than 30 seconds');
});

check('voice: words go into the draft at the caret with the right spacing and capitals', () => {
  deepEqual(insertSpoken('', 0, 0, 'hello there'), { value: 'Hello there', caret: 11 }, 'a start of message begins with a capital letter');
  deepEqual(insertSpoken('Fix ', 4, 4, 'The sidebar'), { value: 'Fix the sidebar', caret: 15 }, 'inside a sentence the first word is lower case');
  deepEqual(insertSpoken('Fix', 3, 3, 'the sidebar'), { value: 'Fix the sidebar', caret: 15 }, 'one space from the word before');
  deepEqual(insertSpoken('Done.', 5, 5, 'next one'), { value: 'Done. Next one', caret: 14 }, 'after a full stop a new sentence begins');
  deepEqual(insertSpoken('a b', 1, 1, 'x'), { value: 'a x b', caret: 3 }, 'in the middle, spaces on both sides');
  equal(insertSpoken('Use TypeScript', 4, 4, 'JSON').value, 'Use JSON TypeScript', 'a name keeps its capitals mid-sentence');
  equal(insertSpoken('Hi', 2, 2, '   ').value, 'Hi', 'blank words change nothing');
  equal(insertSpoken('open ', 5, 5, 'sidebar ponto tsx').value, 'open sidebar.tsx', 'a spoken file name is written as one');
  equal(insertSpoken('abc def', 0, 3, 'xyz').value, 'Xyz def', 'a selection is replaced like typing');
  equal(insertSpoken('see (', 5, 5, 'this').value, 'see (this', 'no space after an opening bracket');
  equal(insertSpoken('a, b', 1, 1, 'c').value, 'a c, b', 'no space before a comma');
});

check('voice: spoken file names are found and offered, in four languages', () => {
  equal(normalizeSpoken('abra sidebar ponto tsx agora'), 'abra sidebar.tsx agora');
  equal(normalizeSpoken('open app dot css'), 'open app.css');
  equal(normalizeSpoken('abre main punto rs'), 'abre main.rs');
  equal(normalizeSpoken('ouvre index point html'), 'ouvre index.html');
  equal(normalizeSpoken('öffne readme punkt md'), 'öffne readme.md');
  equal(normalizeSpoken('a dot of paint'), 'a dot of paint', 'dot alone is a word');
  deepEqual(fileNames('look at Sidebar.tsx and sidebar.tsx and main.rs, not v1.2'), ['Sidebar.tsx', 'main.rs']);
});

check('voice: the hint list is the draft, the project and the last messages, once each', () => {
  const hints = buildHints({
    draft: 'make the useSidebar hook faster in Sidebar.tsx and plain words',
    entries: ['src/', 'src/Sidebar.tsx', 'package.json', 'README.md'],
    earlier: ['we moved to snake_case_names yesterday'],
  });
  ok(hints.includes('useSidebar') && hints.includes('Sidebar.tsx'), 'names of the draft');
  ok(hints.includes('package.json') && hints.includes('README.md') && hints.includes('src'), 'names of the project');
  ok(hints.includes('snake_case_names'), 'names of the last messages');
  ok(!hints.includes('plain') && !hints.includes('words'), 'plain words are not hints');
  equal(new Set(hints.map((h) => h.toLowerCase())).size, hints.length, 'no repeats');
});

// --- the controller ----------------------------------------------------------------------------------------------------------

interface Fake {
  capture: Capture;
  recogniser: Recogniser;
  feed(samples: Int16Array): void;
  calls: string[];
  stopped: () => boolean;
  lost(): void;
  words: string[];
  heard: boolean[];
  answers: Array<(() => void) | undefined>;
  hold: boolean;
}

function fake(options: { open?: CaptureProblem; start?: unknown; piece?: unknown; better?: boolean; model?: Promise<void> } = {}): Fake {
  let feed: (b: Int16Array) => void = () => {};
  let ended = () => {};
  let stopped = false;
  const f: Fake = {
    calls: [],
    words: [],
    heard: [],
    answers: [],
    hold: false,
    stopped: () => stopped,
    feed: (samples) => feed(samples),
    lost: () => ended(),
    capture: {
      async start(o) {
        if (options.open) throw new CaptureError(options.open);
        feed = o.onSamples;
        ended = o.onEnded;
        stopped = false;
        return { stop: () => { stopped = true; } };
      },
    },
    recogniser: {
      async start(hints) {
        f.calls.push(`start:${hints.join(',')}`);
        if (options.start) throw options.start;
        await options.model;
        return { session: 's1', better: options.better };
      },
      piece(_session, seq) {
        f.calls.push(`piece:${seq}`);
        if (options.piece) return Promise.reject(options.piece);
        return new Promise((done) => {
          const answer = () => done({ text: f.words[seq] ?? '', heard: f.heard[seq] ?? true });
          if (f.hold) f.answers[seq] = answer; else answer();
        });
      },
      async end(_session, release) { f.calls.push(`end:${release}`); },
    },
  };
  return f;
}

function controller(f: Fake, now?: () => number) {
  const inserted: string[] = [];
  const voice = createVoice({ capture: f.capture, recogniser: f.recogniser, insert: (w) => inserted.push(w), hints: async () => ['Faber'], now });
  return { voice, inserted };
}

check('voice: it goes through starting, recording and finishing, and the words arrive in the order they were said', async () => {
  const f = fake();
  f.words = ['first phrase', 'second phrase'];
  f.hold = true;
  const { voice, inserted } = controller(f);
  equal(voice.state(), 'idle');
  voice.toggle();
  equal(voice.state(), 'starting');
  await settle();
  equal(voice.state(), 'recording');
  ok(f.calls[0] === 'start:Faber', 'the hint list goes with the start');
  f.feed(join(tone(0.8), hush(1)));
  f.feed(join(tone(0.8), hush(1)));
  await settle();
  ok(voice.level() >= 0 && voice.seconds() >= 3, 'the level and the timer follow the audio');
  equal(f.calls.filter((c) => c.startsWith('piece')).length, 2, 'each phrase is sent when it closes, before the person is done');
  f.answers[1]?.();
  await settle();
  equal(inserted.length, 0, 'the second answer came first and waits for the first');
  f.answers[0]?.();
  await settle();
  deepEqual(inserted, ['first phrase', 'second phrase']);
  voice.toggle();
  await settle();
  equal(voice.state(), 'idle');
  ok(f.stopped(), 'the microphone is released');
  ok(f.calls.includes('end:false'), 'the session is ended');
  equal(voice.notice(), undefined, 'something was heard, so no notice');
});

check('voice: done keeps the phrase still being spoken', async () => {
  const f = fake();
  f.words = ['the last words'];
  const { voice, inserted } = controller(f);
  voice.toggle();
  await settle();
  f.feed(tone(1));
  voice.toggle();
  await settle();
  deepEqual(inserted, ['the last words']);
  equal(voice.state(), 'idle');
});

check('voice: cancel throws the dictation away and writes nothing', async () => {
  const f = fake();
  f.words = ['never written'];
  f.hold = true;
  const { voice, inserted } = controller(f);
  voice.toggle();
  await settle();
  f.feed(join(tone(1), hush(1)));
  await settle();
  voice.cancel();
  f.answers[0]?.();
  await settle();
  equal(voice.state(), 'idle');
  deepEqual(inserted, []);
  ok(f.stopped() && f.calls.includes('end:false'));
  equal(voice.notice(), undefined, 'a cancel is not an error');
});

check('voice: silence is "I heard nothing", never invented words', async () => {
  const f = fake();
  const { voice, inserted } = controller(f);
  voice.toggle();
  await settle();
  f.feed(hush(2));
  voice.toggle();
  await settle();
  equal(voice.notice()?.kind, 'nothing');
  equal(inserted.length, 0);
  // Something was spoken, but the recogniser says it is not speech: the same answer.
  const g = fake();
  g.heard = [false];
  const second = controller(g);
  second.voice.toggle();
  await settle();
  g.feed(tone(1));
  second.voice.toggle();
  await settle();
  equal(second.voice.notice()?.kind, 'nothing');
  equal(second.inserted.length, 0);
});

check('voice: every failure says what happened and what to do', async () => {
  const keys: Record<CaptureProblem, string> = { blocked: 'voice.error.blocked', noDevice: 'voice.error.noDevice', busy: 'voice.error.busy', failed: 'voice.error.failed' };
  for (const [problem, key] of Object.entries(keys) as [CaptureProblem, string][]) {
    const { voice } = controller(fake({ open: problem }));
    voice.toggle();
    await settle();
    equal(voice.state(), 'idle');
    deepEqual(voice.notice(), { kind: 'problem', key });
    ok(t(key as Parameters<typeof t>[0]).length > 20, `${key} has a sentence`);
  }
  const missing = controller(fake({ start: { key: 'error.dictation.notInstalled' } }));
  missing.voice.toggle();
  await settle();
  equal(missing.voice.notice()?.kind, 'install', 'a missing speech tool offers the install');
  const broken = controller(fake({ start: { key: 'error.dictation.start' } }));
  broken.voice.toggle();
  await settle();
  deepEqual(broken.voice.notice(), { kind: 'problem', key: 'voice.error.start' });
  const lost = fake();
  const during = controller(lost);
  during.voice.toggle();
  await settle();
  lost.lost();
  await settle();
  equal(during.voice.state(), 'idle', 'a microphone that goes away ends the dictation');
  deepEqual(during.voice.notice(), { kind: 'problem', key: 'voice.error.lost' });
  const bad = fake({ piece: { key: 'error.dictation.failed' } });
  const refused = controller(bad);
  refused.voice.toggle();
  await settle();
  bad.feed(join(tone(1), hush(1)));
  await settle();
  equal(refused.voice.state(), 'idle', 'a failed piece ends the dictation, keeping what came before');
  deepEqual(refused.voice.notice(), { kind: 'problem', key: 'voice.error.failed' });
});

check('voice: five minutes is the most, with a warning before it', async () => {
  const f = fake();
  const { voice } = controller(f);
  voice.toggle();
  await settle();
  for (let s = 0; s < WARN_SECONDS - 1; s++) f.feed(hush(1));
  ok(!voice.warning(), 'no warning yet');
  f.feed(hush(2));
  ok(voice.warning(), 'a warning in the last 30 seconds');
  for (let s = WARN_SECONDS + 1; s < MAX_SECONDS; s++) f.feed(hush(1));
  await settle();
  equal(voice.state(), 'idle', 'it ends by itself at the limit');
  ok(f.stopped());
});

check('voice: a long press is push to talk, a short one turns it on until the next press', async () => {
  let clock = 0;
  const f = fake();
  const { voice } = controller(f, () => clock);
  voice.press();
  await settle();
  clock = HOLD_MS + 50;
  voice.release();
  await settle();
  equal(voice.state(), 'idle', 'held long enough: released, so it ends');
  voice.press();
  await settle();
  clock += 100;
  voice.release();
  await settle();
  equal(voice.state(), 'recording', 'a tap leaves it on');
  voice.press();
  await settle();
  equal(voice.state(), 'idle', 'the next press ends it');
});

// --- the message box -----------------------------------------------------------------------------------------------------------

function mount(f: Fake, sent: string[]) {
  const host = document.createElement('div');
  document.body.append(host);
  const dispose = render(() => createComponent(Composer, {
    vendors: ['codex'], options: [], choice: { vendor: 'auto' }, busy: false, placeholder: '', voice: { capture: f.capture, recogniser: f.recogniser },
    onChoice: () => {}, onStop: () => {}, onWarm: () => {}, onPause: () => {}, onSend: (d) => sent.push(d.text),
  }), host);
  const field = host.querySelector('textarea')!;
  const type = (text: string) => {
    field.value = text;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.setSelectionRange(text.length, text.length);
  };
  return { host, field, type, dispose: () => { dispose(); host.remove(); } };
}

check('voice: in the message box the words land at the caret and are never sent by themselves', async () => {
  const f = fake();
  f.words = ['the sidebar'];
  const sent: string[] = [];
  const box = mount(f, sent);
  try {
    box.type('Fix ');
    const mic = box.host.querySelector<HTMLButtonElement>('.voice-btn')!;
    ok(mic, 'the microphone button is in the bar');
    equal(mic.getAttribute('aria-pressed'), 'false');
    mic.click();
    await settle();
    equal(mic.getAttribute('aria-pressed'), 'true');
    ok(box.host.querySelector('.voice-strip'), 'the strip shows while it listens');
    ok(box.host.querySelector('[role="status"]')?.textContent, 'a status the screen reader reads');
    f.feed(tone(1));
    box.host.querySelectorAll<HTMLButtonElement>('.voice-strip .btn')[1]!.click();
    await settle();
    await later(30);
    equal(box.field.value, 'Fix the sidebar');
    deepEqual(sent, [], 'nothing was sent');
    equal(box.host.querySelector('.voice-strip'), null, 'the strip is gone');
  } finally {
    box.dispose();
  }
});

check('voice: Escape cancels, and sending while it listens finishes the dictation first', async () => {
  const f = fake();
  f.words = ['one'];
  const sent: string[] = [];
  const box = mount(f, sent);
  try {
    box.type('');
    box.host.querySelector<HTMLButtonElement>('.voice-btn')!.click();
    await settle();
    f.feed(tone(1));
    box.field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await settle();
    equal(box.host.querySelector('.voice-strip'), null, 'Escape ended it');
    equal(box.field.value, '', 'and wrote nothing');
    box.host.querySelector<HTMLButtonElement>('.voice-btn')!.click();
    await settle();
    f.feed(tone(1));
    await settle();
    box.field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await settle();
    await later(40);
    deepEqual(sent, ['One'], 'the last phrase is in the message that goes');
  } finally {
    box.dispose();
  }
});

check('voice: the shortcut is Ctrl+Shift+Space, and the box does not type the space', async () => {
  const f = fake();
  const box = mount(f, []);
  try {
    box.type('');
    const down = new KeyboardEvent('keydown', { key: ' ', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true });
    box.field.dispatchEvent(down);
    ok(down.defaultPrevented, 'the key is taken');
    await settle();
    ok(box.host.querySelector('.voice-strip'), 'it started');
    box.field.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
    await settle();
    ok(box.host.querySelector('.voice-strip'), 'a quick tap leaves it on');
    box.field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  } finally {
    box.dispose();
  }
});

check("voice: the capture worklet is a file of the page and loads under the page's own CSP", async () => {
  ok(WORKLET.protocol !== 'data:' && WORKLET.protocol !== 'blob:', `the worklet is at ${WORKLET.protocol}, an address the CSP does not allow`);
  const context = new AudioContext();
  try {
    await context.audioWorklet.addModule(WORKLET);
    const node = new AudioWorkletNode(context, 'faber-capture', { numberOfInputs: 1, numberOfOutputs: 0 });
    ok(node, 'the processor is registered');
    node.disconnect();
  } finally {
    await context.close();
  }
});

check('voice: a slow model load shows a loading state while recording goes on, and the backlog is written once it is ready', async () => {
  let ready = () => {};
  const f = fake({ model: new Promise<void>((done) => { ready = done; }) });
  f.words = ['kept while loading'];
  const { voice, inserted } = controller(f);
  voice.toggle();
  await settle();
  equal(voice.state(), 'recording', 'the microphone is on before the model is');
  equal(voice.loading(), true);
  f.feed(join(tone(0.8), hush(1)));
  await settle();
  equal(f.calls.filter((c) => c.startsWith('piece')).length, 0, 'nothing is sent before the model is ready');
  ready();
  await settle();
  equal(voice.loading(), false);
  await settle();
  deepEqual(inserted, ['kept while loading'], 'what was said while it loaded is written');
  voice.toggle();
  await settle();
});

check('voice: a short answer is kept, and a model too small for the language is mentioned once at the end', async () => {
  const f = fake({ better: true });
  f.words = ['Sim'];
  const { voice, inserted } = controller(f);
  voice.toggle();
  await settle();
  f.feed(join(tone(0.25), hush(1)));
  await settle();
  voice.toggle();
  await settle();
  deepEqual(inserted, ['Sim'], 'a word of a quarter of a second is not dropped as a click');
  deepEqual(voice.notice(), { kind: 'better' });
  ok(t('voice.better').length > 20 && t('voice.loading').length > 5);
});

check('voice: leaving the draft while it listens ends the dictation and releases the microphone', async () => {
  const f = fake();
  const [key, setKey] = createSignal('draft-a');
  const host = document.createElement('div');
  document.body.append(host);
  const dispose = render(() => createComponent(Composer, {
    vendors: ['codex'], options: [], choice: { vendor: 'auto' }, busy: false, placeholder: '', get draftKey() { return key(); }, voice: { capture: f.capture, recogniser: f.recogniser },
    onChoice: () => {}, onStop: () => {}, onWarm: () => {}, onPause: () => {}, onSend: () => {},
  }), host);
  try {
    host.querySelector<HTMLButtonElement>('.voice-btn')!.click();
    await settle();
    ok(host.querySelector('.voice-strip'), 'it listens');
    equal(f.stopped(), false);
    setKey('draft-b');
    await settle();
    equal(host.querySelector('.voice-strip'), null, 'the strip is gone with the draft');
    equal(f.stopped(), true, 'the microphone is released at once, not at the next phrase');
  } finally {
    dispose();
    host.remove();
  }
});
