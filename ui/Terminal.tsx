import { createEffect, createMemo, createResource, createSignal, For, on, onCleanup, onMount, Show } from 'solid-js';
import { api, errorText, type BackgroundCommand, type Message, type RunAppView } from './api.ts';
import { CommandStop } from './Commands.tsx';
import { Icon } from './Glyphs.tsx';
import { fromEngine, t } from './i18n.ts';
import { everyWhileShown } from './idle.ts';
import { elapsed } from './running.ts';
import { realLink, type TerminalLink } from './terminal-link.ts';
import { composeRuns, latestChecks, shellName, stateKey, type RunId, type RunRow } from './terminal-runs.ts';
import { noteTerminal } from './terminal-state.ts';
import type { ShellView } from './TerminalScreen.tsx';

/** What the Terminal tab needs to know about the person's choices. */
export interface TerminalSettings {
  shell: string;
  fontSize: number;
  scrollback: number;
}

/** The Terminal tab: the project's runs on the left (the dev server, Faber's checks, the AI's commands) and the person's own
 * interactive terminal below them; the chosen one on the right. The runs are composed from what Faber already keeps and are
 * read-only. Nothing is resident until the tab is open, and the emulator loads only when the person opens the terminal. */
export function Terminal(props: {
  conversationId: string;
  messages: Message[];
  background: BackgroundCommand[];
  /** Opens the dev server's address in Faber's browser tab; answers whether the page opened. */
  onPreview: (url: string) => Promise<boolean>;
  settings?: TerminalSettings;
  windows?: boolean;
  /** The person asked for a terminal by name (a project's menu, the palette): theirs comes to the front, or starts. */
  wanted?: boolean;
  onWanted?: () => void;
  /** The seam to the engine's terminal: a check gives a fake one. */
  link?: TerminalLink;
}) {
  const link = () => props.link ?? realLink;
  const settings = (): TerminalSettings => props.settings ?? { shell: 'auto', fontSize: 13, scrollback: 5000 };
  const [now, setNow] = createSignal(Date.now());
  // One read of the server per moment: its view and its last lines. The timer lives only while the tab is shown.
  const [server, { refetch }] = createResource(() => props.conversationId, async (id) => {
    const [view, out] = await Promise.all([
      api.runAppStatus(id).catch((): RunAppView => ({ phase: 'idle' })),
      api.runAppOutput(id).catch(() => ({ text: '', since: 0, command: '' })),
    ]);
    return { view, ...out };
  });
  everyWhileShown(2_000, () => { setNow(Date.now()); void refetch(); });
  const mine = createMemo(() => props.background.filter((item) => item.conversationId === props.conversationId));
  const rows = createMemo(() => composeRuns({ view: server()?.view, output: server()?.text ?? '', command: server()?.command ?? '', since: server()?.since ?? 0, messages: props.messages, background: mine() }));
  const [picked, setPicked] = createSignal<RunId | 'shell'>();
  const shown = () => (picked() === 'shell' ? undefined : rows().find((row) => row.id === picked()) ?? rows()[0]);
  const ago = (at: number) => { const e = elapsed(at, now()); return t(e.key, { n: e.n }); };
  const clock = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const name = (row: RunRow) => (row.id === 'server' ? row.command || t('terminal.server') : row.id === 'checks' ? t('terminal.checks') : t('terminal.ai'));
  const note = (row: RunRow) => {
    const state = t(stateKey(row.state));
    if (row.id === 'ai') return t('terminal.aiCount', { n: row.count ?? 0, state });
    return row.id === 'checks' && row.at ? t('terminal.endedAgo', { state, time: ago(row.at) }) : state;
  };

  // The person's own terminal. It outlives this tab: leaving only drops the emulator, and coming back repaints it.
  const label = () => shellName(settings().shell, props.windows ?? true);
  const [open, setOpen] = createSignal(false);
  const [generation, setGeneration] = createSignal(0);
  const [failure, setFailure] = createSignal('');
  const [closing, setClosing] = createSignal(false);
  // A terminal found open when the tab is entered again has no generation yet: the emulator that shows it is the first.
  const opened = (on: boolean) => { setOpen(on); noteTerminal(props.conversationId, on); if (on) setGeneration((n) => n || 1); };
  onMount(() => void link().status(props.conversationId).then((on) => {
    if (on) opened(true);
  }).catch(() => {}));
  createEffect(() => {
    if (!props.wanted) return;
    props.onWanted?.();
    void link().status(props.conversationId).catch(() => false).then((on) => (on ? (opened(true), setPicked('shell')) : openShell()));
  });
  const openShell = () => {
    setFailure('');
    setGeneration((n) => n + 1);
    setPicked('shell');
    opened(true);
  };
  const closeShell = async () => {
    if (closing()) return;
    setClosing(true);
    setFailure('');
    setPicked(undefined);
    try {
      await link().close(props.conversationId);
      opened(false);
    } catch (err) {
      setFailure(fromEngine(errorText(err)));
      setPicked('shell');
    } finally {
      setClosing(false);
    }
  };
  // Nothing ran and no shell is on screen: the panel says what it is for, and its one button is there and not in the list.
  const blank = () => picked() !== 'shell' && !shown();
  const Opener = () => <>
    <Show when={picked() !== 'shell' && failure()}><p class="bad" role="alert">{failure()}</p></Show>
    <button type="button" class="btn term-open" classList={{ primary: blank() }} disabled={closing()} onClick={() => (open() ? setPicked('shell') : openShell())}><Icon name="terminal" small /> {t('terminal.openShell', { shell: label() })}</button>
  </>;
  return (
    <div class="rc-body terminal-view">
      <h2 id="running-title" class="sr-only">{t('terminal.title')}</h2>
      <nav class="term-list" aria-label={t('terminal.runs')}>
        <p class="term-label">{t('terminal.runs')}</p>
        <Show when={rows().length} fallback={<p class="side-meta">{t('terminal.none')}</p>}>
          <ul>
            <For each={rows()}>{(row) => (
              <li>
                <button type="button" class="term-run" classList={{ on: shown()?.id === row.id }} aria-current={shown()?.id === row.id ? 'true' : undefined}
                  aria-label={`${name(row)}, ${note(row)}`} onClick={() => setPicked(row.id)}>
                  <span class="term-mark" data-state={row.state} aria-hidden="true">
                    {row.state === 'passed' ? <Icon name="check" small /> : row.state === 'failed' ? <Icon name="close" small /> : row.id === 'ai' ? <Icon name="terminal" small /> : <i />}
                  </span>
                  <span class="term-run-text"><b>{name(row)}</b><span class="side-meta">{note(row)}</span></span>
                </button>
              </li>
            )}</For>
          </ul>
        </Show>
        <Show when={open() || !blank()}><p class="term-label term-label-gap">{t('terminal.interactive')}</p></Show>
        <Show when={open()} fallback={<Show when={!blank()}><Opener /></Show>}>
          <button type="button" class="term-run" classList={{ on: picked() === 'shell' }} aria-current={picked() === 'shell' ? 'true' : undefined}
            aria-label={`${label()}, ${t('terminal.state.running')}`} onClick={() => setPicked('shell')}>
            <span class="term-mark" data-state="running" aria-hidden="true"><i /></span>
            <span class="term-run-text"><b>{label()}</b><span class="side-meta">{t('terminal.state.running')}</span></span>
          </button>
        </Show>
      </nav>
      <Show when={picked() === 'shell'} fallback={
        <section class="term-detail" aria-labelledby={shown() ? 'term-detail-name' : undefined}>
          {/* The runs come with the first reading of the server: the empty panel waits for it, so it never flashes before them. */}
          <Show when={blank() && server()}>
            <div class="term-blank">
              <Icon name="terminal" />
              <p>{t('terminal.empty')}</p>
              <Opener />
            </div>
          </Show>
          <Show when={shown()}>{(row) => <>
            <header class="term-head">
              <div class="term-head-text">
                <Show when={row().command} fallback={<b id="term-detail-name">{name(row())}</b>}><code id="term-detail-name">{name(row())}</code></Show>
                <span class="side-meta">
                  <Show when={row().id === 'server' && row().at}>{(at) => <>{t('terminal.since', { time: clock(at()) })} · </>}</Show>
                  <Icon name="lock" small /> {t('terminal.readOnly')}
                </span>
              </div>
              <Show when={row().id === 'server' && (row().state === 'running' || row().state === 'starting')}>
                <ServerActions id={props.conversationId} view={server()?.view} onPreview={props.onPreview} onDone={() => void refetch()} />
              </Show>
            </header>
            <Show when={row().id === 'server'}><Output text={server()?.text ?? ''} /></Show>
            <Show when={row().id === 'checks'}><ChecksOutput messages={props.messages} /></Show>
            <Show when={row().id === 'ai'}><AiOutput items={mine()} /></Show>
          </>}</Show>
        </section>
      }>
        <section class="term-detail term-shell" aria-labelledby="term-shell-name">
          <header class="term-head">
            <div class="term-head-text">
              <b id="term-shell-name">{label()}</b>
              <span class="side-meta" title={t('terminal.leaveHint')}>{t('terminal.shellHint')}</span>
            </div>
            <div class="term-actions">
              <Show when={!open()}>
                <button type="button" class="btn" onClick={openShell}>{t('terminal.openShell', { shell: label() })}</button>
              </Show>
              <Show when={open()}>
                <button type="button" class="btn ghost" disabled={closing()} onClick={() => void closeShell()}>{t('terminal.close')}</button>
              </Show>
            </div>
          </header>
          <Show when={failure()}><p class="bad" role="alert">{failure()}</p></Show>
          {/* A new generation is a new emulator: opening again after the shell ended starts from a clean screen. */}
          <For each={generation() ? [generation()] : []}>{() => (
            <Shell link={link()} conversationId={props.conversationId} settings={settings()} windows={props.windows ?? true}
              onEnded={() => opened(false)} onFailed={(why) => { opened(false); setFailure(why); setPicked(undefined); }} />
          )}</For>
        </section>
      </Show>
    </div>
  );
}

/** The emulator: its chunk loads when this mounts, and it is disposed, with every listener, when this goes. */
function Shell(props: { link: TerminalLink; conversationId: string; settings: TerminalSettings; windows: boolean; onEnded: () => void; onFailed: (why: string) => void }) {
  let host!: HTMLDivElement;
  let view: ShellView | undefined;
  let gone = false;
  onMount(() => {
    void import('./TerminalScreen.tsx').then(async ({ mountShell }) => {
      if (gone) return;
      try {
        const mounted = await mountShell(host, {
          link: props.link, conversationId: props.conversationId, fontSize: props.settings.fontSize, scrollback: props.settings.scrollback, windows: props.windows,
          onExit: () => props.onEnded(),
        });
        if (gone) mounted.dispose();
        else view = mounted;
      } catch (err) {
        if (!gone) props.onFailed(fromEngine(errorText(err)));
      }
    });
  });
  // The text size and scrollback chosen in Settings reach a terminal that is already open.
  createEffect(on(() => [props.settings.fontSize, props.settings.scrollback] as const, ([size, lines]) => view?.tune(size, lines), { defer: true }));
  onCleanup(() => { gone = true; view?.dispose(); });
  return <div class="term-emulator" ref={host} role="group" aria-label={t('terminal.interactive')} />;
}

function Output(props: { text: string }) {
  return <Show when={props.text} fallback={<p class="side-meta term-empty">{t('terminal.noOutput')}</p>}>
    <pre class="term-output" tabindex="0" role="log" aria-live="off" aria-label={t('commands.output')}>{props.text}</pre>
  </Show>;
}

function ServerActions(props: { id: string; view?: RunAppView; onPreview: (url: string) => Promise<boolean>; onDone: () => void }) {
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal('');
  const stop = async () => {
    if (busy()) return;
    setBusy(true);
    setError('');
    try { await api.runAppStop(props.id); } catch (err) { setError(fromEngine(errorText(err))); } finally { setBusy(false); props.onDone(); }
  };
  const preview = async (address: string) => {
    setError('');
    if (!await props.onPreview(address)) setError(t('site.openFailed'));
  };
  const url = () => (props.view?.phase === 'running' ? props.view.url : undefined);
  return <div class="term-actions">
    <button type="button" class="btn ghost" disabled={busy()} onClick={() => void stop()}>{t('terminal.stopServer')}</button>
    <Show when={url()}>{(address) => <button type="button" class="btn" onClick={() => void preview(address())}><Icon name="globe" small /> {t('terminal.openPreview')}</button>}</Show>
    <Show when={error()}><p class="bad" role="alert">{error()}</p></Show>
  </div>;
}

function ChecksOutput(props: { messages: Message[] }) {
  const found = () => latestChecks(props.messages);
  return <Show when={found()}>{(run) => <div class="term-checks">
    <Show when={run().checks.passed || !run().checks.failed?.length}><p>{t(run().checks.passed ? 'terminal.checksPassed' : 'terminal.checksNone', { n: run().checks.passed })}</p></Show>
    <Show when={run().checks.failed?.length}>{(n) => <p>{t('terminal.checksFailed', { n: n() })}</p>}</Show>
    <For each={run().checks.failed ?? []}>{(failure) => <>
      <code class="command-line">{failure.command}</code>
      <Show when={failure.lines?.length}><pre class="term-output" tabindex="0" aria-label={t('commands.output')}>{failure.lines!.join('\n')}</pre></Show>
    </>}</For>
  </div>}</Show>;
}

function AiOutput(props: { items: BackgroundCommand[] }) {
  return <ul class="term-ai">
    <For each={[...props.items].sort((a, b) => b.started - a.started)}>{(item) => <li>
      <div class="term-ai-head"><code class="command-line">{item.command}</code><span class="side-meta">{t(`commands.${item.state}`)}</span><CommandStop command={item} /></div>
      <Show when={item.output}><pre class="term-output" tabindex="0" aria-label={t('commands.output')}>{item.output}</pre></Show>
    </li>}</For>
  </ul>;
}
