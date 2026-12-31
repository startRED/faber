import { createSignal, Show } from 'solid-js';
import { render } from 'solid-js/web';
import './fonts.css';
import './styles.css';
import { type AppEvent, api, type StorageMoveProgress } from './api.ts';
import { App } from './App.tsx';
import { escapeClosesList, pressed } from './bar.ts';
import { ContextMenuHost } from './ContextMenu.tsx';
import { installContextMenu } from './contextmenu.ts';
import { applyLook } from './appearance.ts';
import { createFrameFeed } from './frame.ts';
import { createInbox } from './inbox.ts';
import { MovingTools } from './MovingTools.tsx';
import { createHold, onQuiet, watchGames } from './quiet.ts';
import { store } from './running.ts';
import { invoke, onPressed } from './shell.ts';
import { moveInSteps } from './steps.ts';
import { importLegacyDrafts, type LegacyDraftExport } from './unsent.ts';

const checksOnBoot = import.meta.env.MODE === 'test' && new URLSearchParams(location.search).has('checks');

// The window starts hidden and shows once a frame is on screen. The static first frame (ui/index.html) is that frame, so
// the shell hears it now, before anything below waits for the host: a slow engine start no longer leaves the window to
// the shell's failsafe (3.3 s in 41 of the owner's 59 shown starts, 2026-11-25). The timer covers a hidden window whose
// frames wait to be shown. A conversation id the answer carries waits for the real screen, which listens for it.
let ready: Promise<string | null> | undefined;
const firstFrame = () => {
  ready ??= api.screenReady().catch(() => null);
};
requestAnimationFrame(() => requestAnimationFrame(firstFrame));
setTimeout(firstFrame, 150);
moveInSteps();
escapeClosesList();

// Only a test build (`vite build --mode test`) carries the screen's checks; a production build drops this line.
if (import.meta.env.MODE === 'test') {
  await import('../tests/ui/crash.ts');
  await import('./waiting.check.ts');
}

// Events are listened for first, and only then is the snapshot asked for. The running list carries a revision and the
// store keeps the highest one, so a change that lands between the two is never lost and an old snapshot never overwrites
// a newer event. Every other event waits in the inbox until the app is drawn and takes them in order, so the end of a
// turn that lands before then still reaches the conversation.
const inbox = createInbox<AppEvent>();
// A tool move the person asked for runs while the host starts (host/src/storage_choice/storage_move.rs): its progress comes
// before the snapshot can.
const [moving, setMoving] = createSignal<StorageMoveProgress>();
type StorageMoveEvent = { type: 'storageMove'; progress: StorageMoveProgress };
const isStorageMove = (e: unknown): e is StorageMoveEvent => (e as { type?: unknown } | null)?.type === 'storageMove';
// Events reach the screen once per frame, together (ui/frame.ts), and while a game is in front (ui/quiet.ts) they wait folded
// into one and land together when the person comes back.
const frame = createFrameFeed<AppEvent>((e) => {
  const raw: unknown = e;
  if (isStorageMove(raw)) setMoving(raw.progress.done ? undefined : raw.progress);
  else if (e.type === 'running') store.offer({ revision: e.revision, items: e.items });
  else inbox.push(e);
});
const hold = createHold(frame.push);
onQuiet(hold.hold);
await api.on(hold.push);
// The engine reads the quota more often while the window is open and at once when it gains focus (nothing sent to a model).
const attention = (focused: boolean) => void api.quotaAttention(document.visibilityState === 'visible', focused && document.hasFocus()).catch(() => {});
window.addEventListener('focus', () => attention(true));
window.addEventListener('blur', () => attention(false));
document.addEventListener('visibilitychange', () => attention(document.visibilityState === 'visible'));
// A host starting while the screen starts fails these calls; they are asked again until they answer. No timer gives up:
// a first start can be slow while tools settle.
async function boot() {
  await api.setClock(-new Date().getTimezoneOffset() * 60);
  const state = await api.state();
  // Read the current progress for a window opening from the tray.
  const update = await api.updateStatus().catch(() => undefined);
  return { state, update };
}
let booted: Awaited<ReturnType<typeof boot>> | undefined;
// Over the first frame while a tool move holds the start; gone once the screen has its snapshot.
const movingRoot = document.body.appendChild(document.createElement('div'));
const stopMoving = render(() => <Show when={moving()}>{(progress) => <MovingTools progress={progress()} />}</Show>, movingRoot);
for (let tries = 1; !booted; tries++) {
  try {
    booted = await boot();
  } catch {
    await new Promise((done) => setTimeout(done, tries < 40 ? 250 : 1000));
  }
}
stopMoving();
movingRoot.remove();
const state = booted?.state;
const update = booted?.update;
if (state) {
  store.offer(state.running);
  // The look is on the page before anything is drawn, so the first frame already has the theme's colours.
  applyLook(state.look);
}

// The shell is asked whether a game is in front only while the window is shown without the focus.
watchGames(api.gameInFront);

if (!checksOnBoot) {
  await importLegacyDrafts((completed) => invoke<LegacyDraftExport | null>('legacy_draft_export', { completed })).catch((error) => {
    console.warn('Legacy drafts could not all be imported. The original profile is untouched.', error);
  });
}

// Right-click is Faber's own (ui/contextmenu.ts): the browser's menu and its reload and print shortcuts never reach the person.
installContextMenu();
onPressed(pressed);

render(
  () => (
    <>
      <Show when={state}>{(initial) => !checksOnBoot && <App initial={initial()} update={update} inbox={inbox} />}</Show>
      <ContextMenuHost />
    </>
  ),
  document.getElementById('root')!,
);
// The static first frame (ui/index.html) has done its job: the real screen is in the page now.
document.getElementById('first')?.remove();

// Checks may move focus: start them only after the app's first mount has placed its own focus.
if (import.meta.env.MODE === 'test') await import('../tests/ui/index.ts');

// A screen loaded again had no time to let Faber's browser go: box 0 does so now and makes the shell forget every box, so the
// numbers of this screen start again from 1 whatever the clock does (R161 step 7).
void api.sitePark(0).catch(() => {});

// The real screen is mounted: the conversation the shell asked to show (a notice clicked before the window opened) opens now.
firstFrame();
void ready?.then((id) => {
  if (id) window.dispatchEvent(new CustomEvent('faber:show-conversation', { detail: id }));
});

// Checks own their App fixtures: start after the shared bootstrap, without a second App changing their language or state.
if (import.meta.env.MODE === 'test' && checksOnBoot) {
  const { runChecksOnBoot } = await import('../tests/ui/index.ts');
  await runChecksOnBoot();
}
