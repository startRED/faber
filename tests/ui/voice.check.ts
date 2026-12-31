// Voice input (docs/design/voice.md): the pause detector, the words that go into the draft, the hint list, the controller's
// states and the message box around it. Nothing here opens a microphone or a process: a fake input feeds samples and a fake
// recogniser answers, the two seams the product's own code is built on.
import { createComponent, createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { api, type DictationStatus } from '../../ui/api.ts';
import { CaptureError, type Capture, type CaptureProblem, WORKLET } from '../../ui/capture.ts';
import { Composer } from '../../ui/Composer.tsx';
import {
  buildHints, createVoice, fileNames, HOLD_MS, insertSpoken, MAX_SECONDS, normalizeSpoken, type Recogniser, RATE, Segmenter, WARN_SECONDS,
} from '../../ui/dictation.ts';
import { bytes, LANGUAGES, t } from '../../ui/i18n.ts';
import { kept } from '../../ui/unsent.ts';
import { VoiceSettings } from '../../ui/VoiceSettings.tsx';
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
    f.words = ['stays here'];
    f.feed(join(tone(1), hush(1)));
    await settle();
    setKey('draft-b');
    await settle();
    equal(host.querySelector('.voice-strip'), null, 'the strip is gone with the draft');
    equal(kept('draft-a'), 'Stays here', 'leaving a draft is not a cancel: its words stay');
    equal(f.stopped(), true, 'the microphone is released at once, not at the next phrase');
  } finally {
    dispose();
    host.remove();
  }
});

// --- first use: the speech tool is missing ---------------------------------------------------------------------------------------

/** What the engine answers on a computer without the speech kit; `uv` is the helper program its install needs. */
function kitStatus(uv: boolean, recommended = 'base'): DictationStatus {
  return {
    kit: { installed: false, available: true, uv, size: 170_000_000 },
    models: ([['tiny', 0], ['base', 145_000_000], ['small', 484_000_000]] as const).map(([id, size]) => ({ id, size, installed: false, recommended: id === recommended })),
    cores: 8, freeMb: 8000,
  } as DictationStatus;
}

interface FirstUse { uv: boolean; links: string[]; installs: string[]; linkFails?: boolean; recommended?: string; modelFails?: boolean }

async function firstUse(run: (calls: FirstUse) => Promise<void>) {
  const real = { dictationStatus: api.dictationStatus, openLink: api.openLink, toolsInstall: api.toolsInstall, dictationModelInstall: api.dictationModelInstall };
  const calls: FirstUse = { uv: false, links: [], installs: [] };
  api.dictationStatus = async () => kitStatus(calls.uv, calls.recommended);
  api.dictationModelInstall = async (id) => {
    calls.installs.push(id);
    if (calls.modelFails) throw { key: 'error.dictation.download' };
  };
  api.openLink = async (url) => { if (calls.linkFails) throw { key: 'error.tools.host' }; calls.links.push(url); };
  api.toolsInstall = (async (id: string) => { calls.installs.push(id); }) as typeof api.toolsInstall;
  try {
    await run(calls);
  } finally {
    Object.assign(api, real);
  }
}

const press = (root: Element, label: string) => {
  const button = [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
  ok(button, `a "${label}" button in: ${root.textContent}`);
  button!.click();
};
const labels = (root: Element) => [...root.querySelectorAll('button')].map((b) => b.textContent?.trim()).filter(Boolean);

check('voice: without uv the message box says what is needed, opens its page, and Check again brings Install', () => firstUse(async (calls) => {
  const box = mount(fake({ start: { key: 'error.dictation.notInstalled' } }), []);
  try {
    box.host.querySelector<HTMLButtonElement>('.voice-btn')!.click();
    await settle();
    const note = () => box.host.querySelector('[data-voice-notice="install"]')!;
    deepEqual(labels(note()), [t('catalog.getUv'), t('setup.checkAgain')], 'no Install that could only fail');
    ok(note().textContent!.includes(t('voice.uv')), 'it says in plain words what comes first');
    press(note(), t('catalog.getUv'));
    await settle();
    deepEqual(calls.links, ['https://docs.astral.sh/uv/getting-started/installation/']);
    press(note(), t('setup.checkAgain'));
    await settle();
    ok(note().textContent!.includes(t('voice.uvStill')), 'a check that finds nothing says so, with the next step');
    calls.linkFails = true;
    press(note(), t('catalog.getUv'));
    await settle();
    ok(note().textContent!.includes(t('error.tools.host')), 'a page that does not open says why');
    calls.uv = true;
    press(note(), t('setup.checkAgain'));
    await settle();
    deepEqual(labels(note()), [t('voice.installNow'), t('voice.installBasic', { size: bytes(170_000_000) })]);
    press(note(), t('voice.installNow'));
    await settle();
    deepEqual(calls.installs, ['faster-whisper', 'base']);
    dismissModel(box.host);
  } finally {
    box.dispose();
  }
}));

/** The line about the better model stays until the person closes it. */
const dismissModel = (host: Element) => host.querySelector<HTMLButtonElement>('[data-voice-notice="model"] .iconbtn')?.click();

async function askToInstall(calls: FirstUse, recommended: string) {
  calls.uv = true;
  calls.recommended = recommended;
  const box = mount(fake({ start: { key: 'error.dictation.notInstalled' } }), []);
  box.host.querySelector<HTMLButtonElement>('.voice-btn')!.click();
  await settle();
  return { box, note: () => box.host.querySelector('[data-voice-notice="install"]')! };
}

check('voice: the first install brings the speech tool and the model that understands the language, with the total size', () => firstUse(async (calls) => {
  const { box, note } = await askToInstall(calls, 'small');
  try {
    ok(note().textContent!.includes(bytes(654_000_000)), `the total of both downloads: ${note().textContent}`);
    press(note(), t('voice.installNow'));
    await settle();
    deepEqual(calls.installs, ['faster-whisper', 'small']);
    const model = box.host.querySelector('[data-voice-notice="model"]');
    ok(model?.textContent?.includes(t('voice.modelReady')), `it says the better model arrived: ${model?.textContent}`);
    dismissModel(box.host);
  } finally {
    box.dispose();
  }
}));

check('voice: the person may take the small download, and a computer too weak for a better model is offered only that', () => firstUse(async (calls) => {
  const strong = await askToInstall(calls, 'small');
  try {
    press(strong.note(), t('voice.installBasic', { size: bytes(170_000_000) }));
    await settle();
    deepEqual(calls.installs, ['faster-whisper']);
  } finally {
    strong.box.dispose();
  }
  calls.installs = [];
  const weak = await askToInstall(calls, 'tiny');
  try {
    ok(weak.note().textContent!.includes(t('voice.install', { size: bytes(170_000_000) })), weak.note().textContent!);
    deepEqual(labels(weak.note()), [t('voice.installNow')]);
    press(weak.note(), t('voice.installNow'));
    await settle();
    deepEqual(calls.installs, ['faster-whisper']);
  } finally {
    weak.box.dispose();
  }
}));

check('voice: a better model that does not download leaves voice working, says so and can be tried again', () => firstUse(async (calls) => {
  calls.modelFails = true;
  const { box, note } = await askToInstall(calls, 'small');
  try {
    press(note(), t('voice.installNow'));
    await settle();
    const model = () => box.host.querySelector('[data-voice-notice="model"]')!;
    equal(box.host.querySelector('[data-voice-notice="install"]'), null, 'the tool is in, so the install is not asked again');
    ok(model().textContent!.includes(t('voice.modelFailed', { reason: t('error.dictation.download') })), model().textContent!);
    calls.modelFails = false;
    press(model(), t('catalog.retry'));
    await settle();
    ok(model().textContent!.includes(t('voice.modelReady')));
    deepEqual(calls.installs, ['faster-whisper', 'small', 'small']);
    dismissModel(box.host);
  } finally {
    box.dispose();
  }
}));

check('voice: the line about a bigger model downloads it right there', () => firstUse(async (calls) => {
  calls.recommended = 'small';
  const f = fake({ better: true });
  f.words = ['Sim'];
  const box = mount(f, []);
  try {
    box.host.querySelector<HTMLButtonElement>('.voice-btn')!.click();
    await settle();
    f.feed(tone(1));
    box.host.querySelectorAll<HTMLButtonElement>('.voice-strip .btn')[1]!.click();
    await settle();
    await later(30);
    const better = box.host.querySelector('[data-voice-notice="better"]')!;
    press(better, t('voice.getBetter', { size: bytes(484_000_000) }));
    await settle();
    deepEqual(calls.installs, ['small']);
    ok(box.host.querySelector('[data-voice-notice="model"]')?.textContent?.includes(t('voice.modelReady')));
    equal(box.host.querySelector('[data-voice-notice="better"]'), null);
    dismissModel(box.host);
  } finally {
    box.dispose();
  }
}));

/** One dictation in a box, its first phrase already written into the message. */
async function dictate(f: Fake, box: ReturnType<typeof mount>) {
  box.host.querySelector<HTMLButtonElement>('.voice-btn')!.click();
  await settle();
  f.feed(join(tone(1), hush(1)));
  await settle();
}
const cancelButton = (host: Element) => host.querySelector<HTMLButtonElement>('.voice-strip .btn')!.click();
const escape = (field: Element) => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));

check('voice: Cancel and Escape take back the words already written, and only those', async () => {
  const f = fake();
  f.words = ['the sidebar'];
  const box = mount(f, []);
  try {
    box.type('Fix ');
    await dictate(f, box);
    equal(box.field.value, 'Fix the sidebar', 'the phrase is in the message while it still listens');
    cancelButton(box.host);
    await settle();
    equal(box.field.value, 'Fix ', 'Cancel takes it back');

    await dictate(f, box);
    escape(box.field);
    await settle();
    equal(box.field.value, 'Fix ', 'so does Escape');

    box.type('keep this and that');
    box.field.setSelectionRange(5, 9);
    await dictate(f, box);
    escape(box.field);
    await settle();
    equal(box.field.value, 'keep this and that', 'what the words replaced comes back');

    box.type('Fix ');
    await dictate(f, box);
    box.type('Please: Fix the sidebar');
    box.type('Please: Fix the sidebar today');
    cancelButton(box.host);
    await settle();
    equal(box.field.value, 'Please: Fix  today', 'typing around the words stays');

    box.type('Fix ');
    await dictate(f, box);
    box.type('Fix the side panel');
    cancelButton(box.host);
    await settle();
    equal(box.field.value, 'Fix the side panel', 'words edited since are the person\'s now');
  } finally {
    box.dispose();
  }
});

check('voice: Cancel takes back every phrase of this dictation, and keeps the one before', async () => {
  const f = fake();
  f.words = ['one', 'two'];
  const box = mount(f, []);
  try {
    await dictate(f, box);
    box.host.querySelectorAll<HTMLButtonElement>('.voice-strip .btn')[1]!.click();
    await settle();
    await later(30);
    await dictate(f, box);
    f.feed(join(tone(1), hush(1)));
    await settle();
    equal(box.field.value, 'One one two');
    cancelButton(box.host);
    await settle();
    equal(box.field.value, 'One');
  } finally {
    box.dispose();
  }
});

check('voice: Escape while a send waits for the last words sends nothing', async () => {
  const f = fake();
  f.words = ['one', 'two'];
  const sent: string[] = [];
  const box = mount(f, sent);
  try {
    box.type('Hi.');
    await dictate(f, box);
    f.hold = true;
    f.feed(tone(1));
    await settle();
    box.field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await settle();
    escape(box.field);
    await settle();
    await later(40);
    deepEqual(sent, []);
    equal(box.field.value, 'Hi.');
  } finally {
    box.dispose();
  }
});

check('voice: Settings shows the microphone the person chose, though the list of them arrives later', () => firstUse(async () => {
  const devices = navigator.mediaDevices as { enumerateDevices: () => Promise<MediaDeviceInfo[]> };
  Object.defineProperty(devices, 'enumerateDevices', { configurable: true, value: async () => ['desk', 'headset'].map((id) => ({ kind: 'audioinput', deviceId: id, label: id })) });
  const host = document.createElement('div');
  document.body.append(host);
  const dispose = render(() => createComponent(VoiceSettings, { saved: { dictation: { device: 'headset' } }, onSave: async () => true }), host);
  try {
    await settle();
    equal(host.querySelector<HTMLSelectElement>('#voice-mic')!.value, 'headset');
  } finally {
    dispose();
    host.remove();
    delete (devices as Partial<typeof devices>).enumerateDevices;
  }
}));

check('voice: in Settings, without uv there is a way forward, and the smallest model has no empty download', () => firstUse(async (calls) => {
  const host = document.createElement('div');
  document.body.append(host);
  const dispose = render(() => createComponent(VoiceSettings, { saved: {}, onSave: async () => true }), host);
  try {
    await settle();
    const kit = () => host.querySelector('[data-opt="set-voice-kit"]')!;
    deepEqual(labels(kit()), [t('catalog.getUv'), t('setup.checkAgain')]);
    ok(kit().textContent!.includes(t('voice.uv')));
    const tiny = host.querySelector('[data-model="tiny"]')!;
    equal(tiny.querySelector('button'), null, 'a model that comes with the tool offers no download of nothing');
    ok(tiny.textContent!.includes(t('set.voice.modelWithKit')));
    press(kit(), t('catalog.getUv'));
    await settle();
    equal(calls.links.length, 1);
    press(kit(), t('setup.checkAgain'));
    await settle();
    ok(kit().textContent!.includes(t('voice.uvStill')));
    calls.uv = true;
    press(kit(), t('setup.checkAgain'));
    await settle();
    equal(labels(kit()).length, 1, 'now the install alone');
    ok(!kit().textContent!.includes(t('voice.uvStill')));
  } finally {
    dispose();
    host.remove();
  }
}));

check('voice: the restart that finds uv is quitting from the tray, since closing the window keeps Faber running', () => {
  for (const { code, messages } of LANGUAGES) ok(messages['voice.uvStill'].includes(messages['tray.quit']), `${code} names "${messages['tray.quit']}": ${messages['voice.uvStill']}`);
});
