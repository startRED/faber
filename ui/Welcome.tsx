import { createMemo, createSignal, For, type JSX, Match, Show, Switch } from 'solid-js';
import { api, type AppState, type CliSession, type Project, type RunningItem, type Summary } from './api.ts';
import { Icon } from './Glyphs.tsx';

import { CrashNote, MissingFolder } from './RecoveryNotes.tsx';
import { greetingParts } from './greeting.ts';
import { lang, t } from './i18n.ts';
import { vendorName } from './models.ts';
import { animateList } from './motion.ts';
import { Mark, Peek } from './Mark.tsx';
import { ProjectGoals } from './ProjectGoals.tsx';
import { ProjectResults } from './Results.tsx';
import { ProjectMemory } from './ProjectMemory.tsx';
import { isWaiting, pickUp, stateWords } from './running.ts';
import { StateGlyph, stateKind } from './icons/kinds.tsx';

const SUGGESTIONS = ['suggest.1', 'suggest.2', 'suggest.3'] as const;

const DAY = 86_400_000;
const startOfDay = (ms: number) => new Date(new Date(ms).toDateString()).getTime();

/** "today, 14:08", "yesterday, 14:08", else the date: the words for the days come from the language itself. */
export function when(ms: number): string {
  const days = Math.round((startOfDay(Date.now()) - startOfDay(ms)) / DAY);
  const time = new Intl.DateTimeFormat(lang(), { hour: '2-digit', minute: '2-digit' }).format(ms);
  if (days === 0 || days === 1) return `${new Intl.RelativeTimeFormat(lang(), { numeric: 'auto' }).format(-days, 'day')}, ${time}`;
  return new Intl.DateTimeFormat(lang(), { day: 'numeric', month: 'short' }).format(ms);
}

/** How long ago, as the boards say it: "now", "12 min", "3 h", "yesterday", the weekday within a week, else the date. */
export function since(ms: number, now = Date.now()): string {
  const mins = Math.floor((now - ms) / 60_000);
  if (mins < 1) return t('quota.age.now');
  const days = Math.round((startOfDay(now) - startOfDay(ms)) / DAY);
  if (days === 0) return mins < 60 ? t('home.age.min', { n: mins }) : t('home.age.hour', { n: Math.floor(mins / 60) });
  if (days === 1) return new Intl.RelativeTimeFormat(lang(), { numeric: 'auto' }).format(-1, 'day');
  if (days < 7) return new Intl.DateTimeFormat(lang(), { weekday: 'long' }).format(ms);
  return new Intl.DateTimeFormat(lang(), { day: 'numeric', month: 'short' }).format(ms);
}

export function Welcome(props: {
  /** How the person asked to be called, if they did. */
  name?: string;
  recent: Summary[];
  running: RunningItem[];
  projects: Project[];
  /** The project this new task works in, if one is open. */
  project?: Project;
  gitReason?: AppState['gitReason'];
  onSuggest: (text: string) => void;
  onProjects?: () => void;
  onShowProject?: () => void;
  onOpen: (conversation: Summary) => void;
  /** In a project with an AI connected: its terminal sessions, asked for only when the person opens the list. */
  terminal?: { list: (projectId: string) => Promise<CliSession[]>; onPick: (projectId: string, session: CliSession) => void };
  uncleanExit?: import('./api.ts').AppState['uncleanExit'];
  onDismissUncleanExit?: () => void;
  onOpenLogFolder?: () => void;
  onFindProjectFolder?: (id: string) => void;
  onRemoveProject?: (id: string) => void;
  children: JSX.Element;
}) {
  const title = () => {
    if (props.project) return [props.project.name];
    return props.name ? greetingParts(t('empty.chatTitleNamed', { name: props.name }), props.name) : [t('empty.chatTitle')];
  };
  const heading = createMemo(() => title().join('\n'));
  const candidates = createMemo(() => props.recent.filter((c) => c.area === 'project' && (!props.project || c.projectId === props.project.id)));
  const rows = createMemo(() => pickUp(candidates(), props.running, props.project ? 3 : 5));
  const live = (id: string) => props.running.find((item) => item.conversationId === id);
  const attention = createMemo(() => props.project && (
    rows().find((c) => live(c.id)?.state === 'needsYou') ||
    candidates().find((c) => !c.archived && !live(c.id) && c.state === 'waiting')
  ));
  const where = (c: Summary) => props.projects.find((p) => p.id === c.projectId)?.name ?? t('area.projects');
  const presentProject = () => (props.project && props.project.state !== 'missing' && props.project.state !== 'disconnected' ? props.project : undefined);
  return (
    <div class="welcome-grid" classList={{ project: !!props.project }} ref={animateList}>
      <div class="w-main" ref={animateList}>
        <CrashNote exit={props.uncleanExit} onDismiss={props.onDismissUncleanExit} onOpenLogs={props.onOpenLogFolder} />
        <Show when={heading()} keyed>
          {(_heading) => (
            <div class="home-heading">
              <Show when={props.project} fallback={<Mark size={30} />}><Peek /></Show>
              <h1 class="display hello">{title()[0]}<Show when={title()[1]}>{' '}<em>{title()[1]}</em></Show></h1>
            </div>
          )}
        </Show>
        <Show when={attention()}>{(c) => (
          <section class="home-attention" aria-label={t('run.needsYou')}>
            <Icon name="ask" small />
            <div><strong>{c().title}</strong><p>{t('run.needsYou')}</p></div>
            <button type="button" class="btn primary" onClick={() => props.onOpen(c())}>{t('side.openConversation')}</button>
          </section>
        )}</Show>
        <Show when={props.project}>
          <h2 class="home-section">{t('projects.newTask')}</h2>
          <Show when={presentProject()}>{(p) =>
            <p class="lead">{t(p().separateCopies !== false && !props.gitReason ? 'projects.newTaskCopy' : 'projects.chat.lead')}</p>
          }</Show>
        </Show>
        <MissingFolder project={props.project} onFind={props.onFindProjectFolder} onRemove={props.onRemoveProject} />
        <Show when={presentProject() && props.gitReason}>
          {(reason) => (
            <div class="crash-note" role="status" data-testid="git-missing">
              <p>{t(reason())}</p>
              <div class="crash-note-actions">
                <button type="button" class="btn ghost" onClick={() => void api.openLink('https://git-scm.com/downloads')}>{t('projects.gitDownload')}</button>
              </div>
            </div>
          )}
        </Show>
        {props.children}
        <Show when={presentProject()}>{(project) => (
          <section class="resume original-project" aria-labelledby="original-title">
            <h2 id="original-title">{t('projects.original')}</h2>
            <button type="button" class="btn ghost original-folder p-meta" title={project().path} onClick={props.onShowProject}>
              <Icon name="folder" small />
              <span class="original-text">
                <span class="original-path">{project().path}</span>
                <span class="original-line">{t(project().separateCopies !== false && !props.gitReason ? 'projects.originalKept' : 'projects.originalDirect')}</span>
              </span>
              <span>{t('menu.openFolder')}</span><Icon name="right" small />
            </button>
          </section>
        )}</Show>
        <Show when={rows().some((c) => c.id !== attention()?.id) || !props.project}>
          <section class="resume home-resume" aria-labelledby="resume-title" ref={animateList}>
            <header>
              <h2 id="resume-title">{t(props.project ? 's1.pickUp' : 's1.recentProjects')}</h2>
              <Show when={!props.project && props.onProjects}>
                <button type="button" class="btn" onClick={props.onProjects}><Icon name="folder" small />{t('s1.openProjects')}</button>
              </Show>
            </header>
            <For each={rows().filter((c) => c.id !== attention()?.id)}>
              {(c) => <ResumeRow conversation={c} item={live(c.id)} where={props.project ? undefined : where(c)} onOpen={props.onOpen} />}
            </For>
          </section>
        </Show>
        <Show when={!props.project}>
          <Suggestions onSuggest={props.onSuggest} />
        </Show>
        <Show when={presentProject()}>{(project) => <><ProjectResults projectId={project().id} summaries={props.recent} /><ProjectGoals projectId={project().id} /><ProjectMemory projectId={project().id} /></>}</Show>
        {/* Keyed by the project, so another project's home never shows this one's sessions. */}
        <Show when={props.terminal && presentProject()?.id} keyed>
          {(id) => <FromTerminal list={() => props.terminal!.list(id)} onPick={(s) => props.terminal!.onPick(id, s)} />}
        </Show>
      </div>
    </div>
  );
}

/** The sessions started in a terminal in the project's folder: one button, and the list once asked for, since each
 * asking starts the CLI for a moment. A row opens the session as a conversation that goes on where it was. */
function FromTerminal(props: { list: () => Promise<CliSession[]>; onPick: (session: CliSession) => void }) {
  const [found, setFound] = createSignal<CliSession[] | 'looking'>();
  const [open, setOpen] = createSignal(false);
  const look = async () => {
    setFound('looking');
    setFound(await props.list().catch(() => []));
  };
  const sessions = () => {
    const f = found();
    return Array.isArray(f) ? f : undefined;
  };
  return (
    <section class="resume terminal" aria-labelledby="terminal-title" aria-busy={found() === 'looking' || undefined}>
      <button type="button" class="from-terminal" id="terminal-title" title={t('s1.terminal.hint')} aria-describedby="terminal-summary" aria-expanded={open()} onClick={() => { const next = !open(); setOpen(next); if (next && !found()) void look(); }}>
        <Icon name="terminal" small />
        {t('s1.terminal')}
      </button>
      <p id="terminal-summary" class="project-summary">{t('s1.terminal.summary')}</p>
      <Show when={open()}>
        <Switch>
          <Match when={found() === 'looking'}>
            <p class="s" role="status">
              {t('aside.looking')}
            </p>
          </Match>
          <Match when={sessions()?.length === 0}>
            <p class="s" role="status">
              {t('s1.terminal.none')}
            </p>
          </Match>
          <Match when={sessions()}>
            {(list) => (
              <For each={list().slice(0, 5)}>
                {(s) => (
                  <button type="button" class="rrow" onClick={() => props.onPick(s)}>
                    <span class="t">{s.title || t('run.untitled')}</span>
                    <span class="s">
                      {vendorName(s.vendor)} · {when(s.updatedAt)}
                    </span>
                  </button>
                )}
              </For>
            )}
          </Match>
        </Switch>
      </Show>
    </section>
  );
}

/** Three short hand-written suggestions that fill the composer and send nothing. */
function Suggestions(props: { onSuggest: (text: string) => void }) {
  return (
    <section class="try chips" aria-label={t('s1.try')}>
      <For each={SUGGESTIONS}>
        {(key) => (
          <button type="button" class="chip" onClick={() => props.onSuggest(t(key))}>
            {t(key)}
          </button>
        )}
      </For>
    </section>
  );
}

/** One conversation to pick up: its title, and under it where it is (unless the screen already says) and when, or what it
 * is doing now. Shared by the homes. */
export function ResumeRow(props: { conversation: Summary; item?: RunningItem; where?: string; onOpen: (conversation: Summary) => void }) {
  const state = () => props.item?.state === 'needsYou' ? 'waiting' : props.item ? 'working' : props.conversation.state;
  const stateText = () => {
    switch (state()) {
      case 'working': return props.item && isWaiting(props.item) ? t('run.waitingCount', { n: 1 }) : t('side.running');
      case 'concluded': return t('run.done');
      case 'waiting': return t('run.needsYou');
      default: return stateWords(state());
    }
  };
  return (
    <button type="button" class="rrow home-resume-row" classList={{ ask: state() === 'waiting' }} onClick={() => props.onOpen(props.conversation)}>
      <span class="resume-mark"><Show when={stateText()}>
        <Show when={state() !== 'working'} fallback={<i class="activity-dot" aria-hidden="true" />}><StateGlyph state={stateKind(state()!)} small /></Show>
      </Show></span>
      <span class="t">{props.conversation.title}</span>
      <span class="s">
        {props.where ? `${props.where} · ` : ''}{since(props.conversation.updatedAt)}
        <Show when={stateText()}>{(words) => <span class="resume-state">· {words()}</span>}</Show>
      </span>
    </button>
  );
}
