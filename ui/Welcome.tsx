import { createEffect, createMemo, createResource, createSignal, For, type JSX, Match, Show, Switch } from 'solid-js';
import { api, type AppState, type CliSession, type Project, type RunningItem, type Summary } from './api.ts';
import { Kept } from './controls.tsx';
import { Icon } from './Glyphs.tsx';

import { CrashNote, MissingFolder } from './RecoveryNotes.tsx';
import { lang, t } from './i18n.ts';
import { attempt } from './refused.ts';
import { vendorName } from './models.ts';
import { animateList, holdFirstSend } from './motion.ts';
import { Mark } from './Mark.tsx';
import { ProjectGoals } from './ProjectGoals.tsx';
import { ProjectResults } from './Results.tsx';
import { ProjectMemory } from './ProjectMemory.tsx';
import { isWaiting, pickUp, stateWords } from './running.ts';
import { StateGlyph, stateKind } from './icons/kinds.tsx';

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
  // The board says the weekday short, as people do: "terça", not "terça-feira".
  if (days < 7) return new Intl.DateTimeFormat(lang(), { weekday: 'long' }).format(ms).replace(/-feira$/, '');
  return new Intl.DateTimeFormat(lang(), { day: 'numeric', month: 'short' }).format(ms);
}

export function Welcome(props: {
  recent: Summary[];
  running: RunningItem[];
  /** The conversations waiting for the person (running.ts `needsYouSet`). */
  needs?: ReadonlySet<string>;
  projects: Project[];
  /** The project this new task works in, if one is open. */
  project?: Project;
  gitReason?: AppState['gitReason'];
  onProjects?: () => void;
  onShowProject?: () => void;
  /** Opens the map of the whole project. */
  onMap?: () => void;
  onOpen: (conversation: Summary) => void;
  /** Opens the conversation on what its task changed. */
  onReview?: (conversation: Summary) => void;
  /** In a project with an AI connected: its terminal sessions, asked for only when the person opens the list. */
  terminal?: { list: (projectId: string) => Promise<CliSession[]>; onPick: (projectId: string, session: CliSession) => void };
  uncleanExit?: import('./api.ts').AppState['uncleanExit'];
  onDismissUncleanExit?: () => void;
  onOpenLogFolder?: () => void;
  onFindProjectFolder?: (id: string) => void;
  onRemoveProject?: (id: string) => void;
  /** A message is on its way: the rest of the page moves as it goes, so it takes no click (a second click on Send must not land on what moved under it). */
  sending?: boolean;
  children: JSX.Element;
}) {
  const title = () => props.project?.name ?? t('empty.chatTitle');
  const candidates = createMemo(() => props.recent.filter((c) => c.area === 'project' && (!props.project || c.projectId === props.project.id)));
  const rows = createMemo(() => pickUp(candidates(), props.running, props.project ? 4 : 5, props.needs));
  const live = (id: string) => props.running.find((item) => item.conversationId === id);
  const where = (c: Summary) => props.projects.find((p) => p.id === c.projectId)?.name ?? t('area.projects');
  const presentProject = () => (props.project && props.project.state !== 'missing' && props.project.state !== 'disconnected' ? props.project : undefined);
  // A copy is promised only where the engine can make one: a folder outside Git is worked on directly.
  const copies = (p: Project) => p.separateCopies !== false && p.repository !== false && !props.gitReason;
  /** The project's current task, as the board puts it on top: the one waiting for the person, else the latest. */
  const task = createMemo(() => (presentProject() ? rows()[0] : undefined));
  const [server] = createResource(() => task()?.id, (id) => api.runAppStatus(id).then((view) => (view.phase === 'running' ? view.url : undefined)).catch(() => undefined));
  const [more, setMore] = createSignal(false);
  return (
    <div class="welcome-grid" classList={{ project: !!props.project }} data-sending={props.sending ? '' : undefined} ref={(el) => { animateList(el); createEffect(() => { if (props.sending) holdFirstSend(el); }); }}>
      <div class="w-main" ref={animateList}>
        <CrashNote exit={props.uncleanExit} onDismiss={props.onDismissUncleanExit} onOpenLogs={props.onOpenLogFolder} />
        <Show when={title()} keyed>
          {(_heading) => (
            <div class="home-heading">
              <Show when={!props.project}><Mark size={30} /></Show>
              <h1 class="display hello">{title()}</h1>
            </div>
          )}
        </Show>
        <Show when={task()}>{(c) => <TaskCard conversation={c()} item={live(c().id)} needs={props.needs?.has(c().id)} preview={server()} onOpen={props.onOpen} onReview={props.onReview} />}</Show>
        <MissingFolder project={props.project} onFind={props.onFindProjectFolder} onRemove={props.onRemoveProject} />
        <Show when={presentProject() && props.gitReason}>
          {(reason) => (
            <div class="crash-note" role="status" data-testid="git-missing">
              <p>{t(reason())}</p>
              <div class="crash-note-actions">
                <button type="button" class="btn ghost" onClick={() => attempt(() => api.openLink('https://git-scm.com/downloads'))}>{t('projects.gitDownload')}</button>
              </div>
            </div>
          )}
        </Show>
        <div class="new-task">
          <Show when={props.project}>
            <h2 class="home-section">{t('side.new')}</h2>
            <Show when={presentProject()}>{(p) =>
              <p class="lead">{t(copies(p()) ? 'projects.newTaskCopy' : 'projects.chat.lead')}</p>
            }</Show>
          </Show>
          {props.children}
        </div>
        <Show when={presentProject()}>{(project) => (
          <section class="resume original-project" aria-labelledby="original-title">
            <h2 id="original-title">{t('projects.original')}</h2>
            <button type="button" class="original-folder p-meta" title={project().path} onClick={props.onShowProject}>
              <Icon name="folder" small />
              <span class="original-text">
                <span class="original-path">{project().path}</span>
                <span class="original-line">{t(copies(project()) ? 'projects.originalKept' : 'projects.originalDirect')}</span>
              </span>
              <span class="task-link">{t('menu.openFolder')}<Icon name="right" small /></span>
            </button>
          </section>
        )}</Show>
        <Show when={props.onMap && presentProject()}>
          <section class="original-project">
            <button type="button" class="original-folder atlas-door" onClick={() => props.onMap?.()}>
              <Icon name="layers" small />
              <span class="original-text"><span class="original-path">{t('atlas.open')}</span><span class="original-line">{t('atlas.openLine')}</span></span>
              <Icon name="right" small />
            </button>
          </section>
        </Show>
        <Show when={!props.project}>
          {/* The board's first home has no list until there is a project conversation to pick up (board 1-03). */}
          <Show when={rows().length}>
            <section class="resume home-resume" aria-labelledby="resume-title" ref={animateList}>
              <header>
                <h2 id="resume-title">{t('s1.recentProjects')}</h2>
                <Show when={props.onProjects}>
                  <button type="button" class="btn" onClick={props.onProjects}><Icon name="folder" small />{t('s1.openProjects')}</button>
                </Show>
              </header>
              <Kept each={rows()} key={(c) => c.id}>
                {(c) => <ResumeRow conversation={c()} item={live(c().id)} needs={props.needs?.has(c().id)} where={where(c())} onOpen={props.onOpen} />}
              </Kept>
            </section>
          </Show>
        </Show>
        <Show when={presentProject()}>{(project) => (
          <details class="home-more" onToggle={(e) => setMore(e.currentTarget.open)}>
            <summary>{t('home.more')}</summary>
            <Show when={more()}>
              <Show when={rows().length > 1}>
                <section class="resume home-resume" aria-labelledby="resume-title" ref={animateList}>
                  <header><h2 id="resume-title">{t('s1.pickUp')}</h2></header>
                  <Kept each={rows().slice(1)} key={(c) => c.id}>
                    {(c) => <ResumeRow conversation={c()} item={live(c().id)} needs={props.needs?.has(c().id)} onOpen={props.onOpen} />}
                  </Kept>
                </section>
              </Show>
              <ProjectResults projectId={project().id} summaries={props.recent} />
              <ProjectGoals projectId={project().id} />
              <ProjectMemory projectId={project().id} />
              {/* Keyed by the project, so another project's home never shows this one's sessions. */}
              <Show when={props.terminal && project().id} keyed>
                {(id) => <FromTerminal list={() => props.terminal!.list(id)} onPick={(s) => props.terminal!.onPick(id, s)} />}
              </Show>
            </Show>
          </details>
        )}</Show>
      </div>
    </div>
  );
}

/** The project's current task, as a card: what it is, where it stands, a way in, and the preview when its server runs. */
function TaskCard(props: {
  conversation: Summary;
  item?: RunningItem;
  needs?: boolean;
  /** The address of the task's running server, if it has one. */
  preview?: string;
  onOpen: (conversation: Summary) => void;
  onReview?: (conversation: Summary) => void;
}) {
  const waiting = () => props.needs || props.item?.state === 'needsYou' || (!props.item && props.conversation.state === 'waiting');
  const working = () => !!props.item && !waiting();
  const state = () => (waiting() ? t('home.task.needs') : working() ? t('home.task.running') : t('home.task.ready'));
  return (
    <section class="project-task" aria-label={t('home.task.label')}>
      <div class="task-top">
        <span class="task-mark" classList={{ needs: waiting() }}>
          <Icon name={working() ? 'play' : 'pr'} />
        </span>
        <div class="task-text">
          <strong>{props.conversation.title}</strong>
          <span class="task-state" classList={{ needs: waiting() }}>{state()}</span>
          <Show when={props.conversation.branch}>{(branch) => <code>{branch()}</code>}</Show>
        </div>
        <button type="button" class="btn primary" onClick={() => (props.conversation.branch && props.onReview ? props.onReview : props.onOpen)(props.conversation)}>
          <Show when={props.conversation.branch} fallback={t('side.openConversation')}><Icon name="diff" />{t('home.task.review')}</Show>
        </button>
      </div>
      <Show when={props.preview}>{(url) => (
        <div class="task-server">
          <span class="task-play"><Icon name="play" small /></span>
          <span>{t('home.task.server')}</span>
          <button type="button" class="task-link" onClick={() => attempt(() => api.openLink(url()))}><Icon name="globe" small />{t('home.task.preview')}<Icon name="right" small /></button>
        </div>
      )}</Show>
    </section>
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

/** One conversation to pick up: its title, and under it where it is (unless the screen already says) and when, or what it
 * is doing now. Shared by the homes. */
export function ResumeRow(props: { conversation: Summary; item?: RunningItem; /** Waiting for the person, as the one set says (running.ts `needsYouSet`). */ needs?: boolean; where?: string; onOpen: (conversation: Summary) => void }) {
  const state = () => props.needs || props.item?.state === 'needsYou' ? 'waiting' : props.item ? 'working' : props.conversation.state;
  const stateText = () => {
    switch (state()) {
      case 'working': return props.item && isWaiting(props.item) ? t('run.waitingCount', { n: 1 }) : t('home.state.running');
      case 'concluded': return t('home.state.done');
      case 'waiting': return t('home.state.needs');
      default: return stateWords(state());
    }
  };
  return (
    <button type="button" class="rrow home-resume-row" classList={{ needs: state() === 'waiting' }} onClick={() => props.onOpen(props.conversation)}>
      <span class="resume-mark"><Show when={stateText()}>
        <Switch fallback={<StateGlyph state={stateKind(state()!)} small />}>
          <Match when={state() === 'working'}><i class="activity-dot" aria-hidden="true" /></Match>
          <Match when={state() === 'concluded'}><span class="st st-concluded" aria-hidden="true"><Icon name="check" small /></span></Match>
        </Switch>
      </Show></span>
      <span class="t">{props.conversation.title}</span>
      <span class="s">
        <span>{props.where ? `${props.where} · ` : ''}{since(props.conversation.updatedAt)}</span>
        <Show when={stateText()}>{(words) => <><span aria-hidden="true">·</span><span class="resume-state">{words()}</span></>}</Show>
      </span>
    </button>
  );
}
