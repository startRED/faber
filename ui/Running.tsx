import { createMemo, createSignal, For, Show, type Accessor, type ComponentProps, type JSX } from 'solid-js';
import { api, type AgentAsk, type BackgroundCommand, type Conversation, type FileChange, type Follow, type Message, type Project, type RunningItem, type Summary, type Vendor } from './api.ts';
import { AgentChat } from './AgentChat.tsx';
import { DetailsPane } from './Details.tsx';
import { ProjectMapPane } from './ProjectMap.tsx';
import { Changes, type CommitSetup } from './Changes.tsx';
import { FilePane } from './FileView.tsx';
import { Commands } from './Commands.tsx';
import { Terminal } from './Terminal.tsx';
import { PrTab } from './PrTab.tsx';
import { Asks, Parkeds } from './Ask.tsx';
import { Kept } from './controls.tsx';
import { Icon, VendorMark } from './Glyphs.tsx';
import { StateGlyph, stateKind } from './icons/kinds.tsx';
import { Grip } from './Grip.tsx';
import type { Limits } from './layout.ts';
import { everyWhileShown } from './idle.ts';
import { failureText, t } from './i18n.ts';
import { Peek } from './Mark.tsx';
import { planWords } from './Plan.tsx';
import { QuickQuestion } from './QuickQuestion.tsx';
import { stallText } from './StallNote.tsx';
import type { Option } from './models.ts';
import { SitePane, type OpenSite } from './Site.tsx';
import { backgroundWords, isWaiting, waitNeedsAttention, waitingOnWords } from './running.ts';
import { en, type Key } from './locales/en.ts';
import { VisualPane, type OpenVisual } from './VisualAnswer.tsx';
import type { VisualAnswer } from './api.ts';
import { vendorName } from './models.ts';
import { animateList } from './motion.ts';
import { untilReset } from './Sidebar.tsx';
import { blocksOf, type Block, elapsed } from './running.ts';
import type { AgentStep } from './worklog.ts';

/** The running column: what runs now, one block per project and one for Chat, in the order the engine sent. A question
 * that waits is answered here, in place; a click on a row opens its conversation. */
export function Running(props: {
  items: RunningItem[];
  runningCount?: number;
  needsCount?: number;
  changeCount?: number;
  onRunningTab?: () => void;
  onChangesTab?: () => void;
  onTerminalTab?: () => void;
  /** The PR tab: offered only while the conversation on screen follows a pull request (board 5-17). */
  onPrTab?: () => void;
  /** The checks that failed on that pull request, counted on its tab. */
  prFailing?: number;
  pr?: { id: string; follow: Follow; onAsk: (text: string) => void; onChanges?: () => void };
  /** The conversation on screen has an interactive terminal open: the Terminal tab shows a mark. */
  terminalOpen?: boolean;
  onBrowserTab?: () => void;
  agentAsks?: AgentAsk[];
  onOpenAsk?: (id: string) => void;
  /** Runs that ended while nobody looked (`doneCards`): a calm card each, until opened or dismissed. */
  done?: Summary[];
  /** Of those, the ones that still wait for the person: only opening them helps, so they have no ×. */
  waiting?: ReadonlySet<string>;
  projects: Project[];
  onOpen: (item: RunningItem) => void;
  onDetails?: (item: RunningItem) => void;
  /** A done card's click opens its conversation, which clears it; its × only clears it. */
  onOpenDone?: (c: Summary) => void;
  onDismiss?: (c: Summary) => void;
  onFollowUp?: (c: Summary, file: string, dismiss: boolean) => Promise<void>;
  onClose: () => void;
  /** Opened by the user over the stage: it is a modal dialog. Docked, or opened by itself, it is not. */
  modal: boolean;
  /** A subagent the person opened from its reply: the column shows it instead of the list until "back". */
  agent?: { step: AgentStep; streaming: boolean; helpable: boolean };
  /** A page of Faber's browser the person opened from a reply, shown the same way. */
  site?: OpenSite;
  runApp?: boolean;
  visual?: { answer: VisualAnswer; open: OpenVisual };
  /** The quick question of a temporary chat (R250), shown the same way. */
  aside?: { conversation?: Conversation; vendors: Vendor[]; options: Option[] };
  /** The side conversation (R654), while it has the column, and its tab. */
  side?: () => JSX.Element;
  onSideTab?: () => void;
  /** A file a reply named (parity P2), shown the same way. */
  file?: { conversationId: string; at: string };
  /** The conversation's changes, opened from the topbar. */
  changes?: { id: string; files: FileChange[]; loading: boolean; incomplete?: boolean; failed?: boolean | 'gone'; loadingMore?: boolean; onMore?: () => void; sending?: boolean; onReview?: (security: boolean) => void; onSend?: () => void; commit?: CommitSetup };
  details?: Omit<ComponentProps<typeof DetailsPane>, 'onBack' | 'onClose'>;
  /** The project map of the conversation on screen (task 206). */
  map?: Omit<ComponentProps<typeof ProjectMapPane>, 'onBack' | 'onClose'>;
  background?: BackgroundCommand[];
  conversations?: Summary[];
  commands?: boolean;
  onCommands?: () => void;
  /** The Terminal tab's view of the conversation on screen: its replies (for Faber's checks) and the way to its preview. */
  terminal?: { conversationId: string; messages: Message[]; onPreview: (url: string) => Promise<boolean>; settings: { shell: string; fontSize: number; scrollback: number }; windows: boolean; wanted: boolean; onWanted: () => void };
  /** Back from an opened subagent or the commands to the list. */
  onBack?: () => void;
  /** The open subagent or browser page fills the stage (the column sits over the work area), and the control in its head that swaps the two. */
  wide?: boolean;
  onWide?: () => void;
  /** "Tell it…" from the open subagent: the conversation's box, reached through the column. */
  onTell?: (text: string) => void;
  /** The column's width and the limits of its left edge, which the person drags: omitted, the column has no grip. */
  resize?: { value: number; limits: Limits; fallback: number; onChange: (px: number) => void };
  ref: (el: HTMLElement) => void;
}) {
  // The times move while the column is open and stop with it.
  const [now, setNow] = createSignal(Date.now());
  everyWhileShown(15_000, () => setNow(Date.now()));
  // The engine sends the whole list anew at every change, so its items are new objects each time. A row keyed by its object
  // would be built again at every change and lose what it holds (an answered question card folding away): rows are kept by
  // conversation and turn, and each reads its latest item.
  const rowSignals = new Map<string, [Accessor<RunningItem>, (item: RunningItem) => void]>();
  const rowKey = (item: RunningItem) => `${item.conversationId}:${item.turnId}`;
  const rowOf = (item: RunningItem) => rowSignals.get(rowKey(item))![0];
  const blocks = createMemo(() => {
    const kept = new Set<string>();
    for (const item of props.items) {
      const key = rowKey(item);
      kept.add(key);
      const row = rowSignals.get(key);
      if (row) row[1](item);
      else {
        const [get, set] = createSignal(item);
        rowSignals.set(key, [get, set]);
      }
    }
    for (const key of rowSignals.keys()) if (!kept.has(key)) rowSignals.delete(key);
    return blocksOf(props.items, props.done);
  });
  // The blocks are kept by their key for the same reason.
  const blockKeys = createMemo(() => blocks().map((b) => b.key), [], { equals: (a, b) => a.length === b.length && a.every((k, i) => k === b[i]) });
  const noBlock: Block = { key: '', items: [], done: [], needs: 0 };
  const rows = () => props.items.length + (props.done?.length ?? 0) + (props.agentAsks?.length ?? 0);
  const commandCount = () => props.background?.filter((item) => item.state === 'running').length ?? 0;
  const ended = (c: Summary) => c.ended!;
  const endWords = (c: Summary) => {
    const kind = ended(c).kind;
    return kind === 'done' ? t('run.done') : kind === 'failed' ? t('run.doneFailed') : kind === 'unconcluded' ? t('run.unconcluded') : kind === 'interrupted' ? t('run.interrupted') : t('run.needsYou');
  };
  const worked = (c: Summary) => {
    const e = elapsed(0, ended(c).workMs);
    return t('run.worked', { time: t(e.key, { n: e.n }) });
  };
  const nameOf = (key: string) => (key === 'chat' ? t('area.chat') : (props.projects.find((p) => p.id === key)?.name ?? t('area.projects')));
  const words = (item: RunningItem) =>
    item.waitUntil
      ? t('run.waiting', { when: untilReset(item.waitUntil) })
      : item.state === 'needsYou'
        ? t('run.needsYou')
        : item.waitingOn
          ? waitingOnWords(item.waitingOn)
          : item.background
          ? t('foot.waits', { what: backgroundWords(item.background) })
          : item.keepWait
          ? t(`run.kg.wait.${item.keepWait.why}`)
          : item.keepGoing
            ? t('run.keepGoing')
            : item.vendor
              ? t('run.working')
              : t('run.routing');
  const since = (item: RunningItem) => {
    const e = elapsed(item.since, now());
    return t(e.key, { n: e.n });
  };

  const stallReason = (item: RunningItem, diagnosis: NonNullable<RunningItem['stallDiagnosis']>) => {
    const key = diagnosis.missingOrBlocker;
    if (key === 'run.needsYou') return t('run.stallApproval');
    if (key === 'checks.failed' || key === 'checks.needsYou') return t('run.stallChecks');
    if (key === 'run.held' && item.held) return t(key, { pr: `#${item.held[0]}` });
    if (key === 'run.waiting' && item.waitUntil) return t(key, { when: untilReset(item.waitUntil) });
    if (diagnosis.kind === 'waitingOnChildren' && item.waitingOn) return waitingOnWords(item.waitingOn);
    if (item.stall && key.startsWith('stall.')) return stallText(item.stall);
    return Object.hasOwn(en, key) ? t(key as Key, { n: item.stuck?.length ?? 0 }) : t('wait.unknownProblem');
  };
  // A conversation that goes on by itself: how far it has come, so a person who comes back sees it is still getting somewhere.
  const progress = (p: NonNullable<RunningItem['keepProgress']>) => {
    const turns = t('run.kg.turns', { n: p.turns });
    if (!p.since) return turns;
    const e = elapsed(p.since, now());
    return `${turns} · ${t('run.kg.since', { time: t(e.key, { n: e.n }) })}`;
  };
  const transient = () =>
    props.map ? t('map.title') : props.details ? t('details.title') : props.agent ? props.agent.step.title || t('agent.untitled') :
      props.visual ? t('pane.visual') : props.aside ? t('aside.title') : props.file ? t('pane.file') : props.commands ? t('commands.title') : undefined;
  const activeTab = () => transient() ? 'current' : props.site ? 'browser' : props.side ? 'side' : props.changes ? 'changes' : props.pr ? 'pr' : props.terminal ? 'terminal' : 'running';
  const tabs = ['browser', 'changes', 'terminal', 'pr', 'side', 'running', 'current'] as const;
  const label = (tab: typeof tabs[number]) =>
    tab === 'browser' ? t('pane.browser') : tab === 'changes' ? t('changes.title') : tab === 'pr' ? t('pr.tab') : tab === 'terminal' ? t('terminal.title') : tab === 'side' ? t('beside.tab') : tab === 'running' ? t('pane.running') : transient();
  const available = (tab: typeof tabs[number]) =>
    tab === 'browser' ? props.onBrowserTab || props.site : tab === 'changes' ? props.onChangesTab || props.changes : tab === 'pr' ? props.onPrTab || props.pr :
      tab === 'terminal' ? props.onTerminalTab || props.terminal : tab === 'side' ? props.onSideTab || props.side : tab === 'running' || transient();
  const selectTab = (tab: typeof tabs[number]) => {
    if (tab === activeTab()) return;
    if (tab === 'browser') props.onBrowserTab?.();
    else if (tab === 'changes') props.onChangesTab?.();
    else if (tab === 'pr') props.onPrTab?.();
    else if (tab === 'terminal') props.onTerminalTab?.();
    else if (tab === 'side') props.onSideTab?.();
    else if (tab === 'running') props.onRunningTab?.();
  };
  const moveTab = (e: KeyboardEvent & { currentTarget: HTMLDivElement }) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    const from = buttons.findIndex((button) => button === e.target);
    if (from < 0) return;
    e.preventDefault();
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 :
      (from + (e.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next]?.focus();
  };
  return (
    <aside id="running" class="runcol" classList={{ wide: props.wide }} data-surface="running" aria-labelledby="running-title" role={props.modal ? 'dialog' : undefined} aria-modal={props.modal ? 'true' : undefined} ref={(el) => { props.ref(el); animateList(el); }}>
      <div class="dock-head">
        <div class="dock-tabs" role="tablist" aria-label={t('panes.label')} onKeyDown={moveTab}>
          <For each={tabs}>{(tab) => <Show when={available(tab)}>
            <button type="button" class="btn ghost dock-tab" role="tab" id={`dock-tab-${tab}`}
              aria-selected={activeTab() === tab} aria-controls="dock-panel" tabindex={activeTab() === tab ? 0 : -1}
              classList={{ need: tab === 'running' && !!props.needsCount }}
              title={label(tab)} onClick={(e) => { e.currentTarget.focus(); selectTab(tab); }}>
              <Icon name={tab === 'browser' ? 'globe' : tab === 'changes' ? 'changes' : tab === 'pr' ? 'pr' : tab === 'terminal' ? 'terminal' : tab === 'side' ? 'chats' : tab === 'running' ? 'list' : 'panel'} small />
              <span class="dock-tab-label">{label(tab)}</span>
              <Show when={tab === 'running' && props.needsCount}><span class="sr-only">{t('run.needs', { n: props.needsCount! })}</span></Show>
              <Show when={tab === 'terminal' && props.terminalOpen}><i class="term-dot" aria-hidden="true" /><span class="sr-only">{t('terminal.tabOpen')}</span></Show>
              <Show when={tab === 'running' ? props.runningCount : tab === 'changes' ? props.changeCount : tab === 'pr' ? props.prFailing : undefined}>{(count) => <span class="pane-count">{count()}</span>}</Show>
            </button>
          </Show>}</For>
        </div>
        <Show when={props.onWide && (props.agent || props.site || (props.side && !transient()))}>
          <button class="iconbtn" classList={{ 'site-wide': !!props.site, 'agent-wide': !!props.agent, 'side-wide': !!props.side && !props.agent && !props.site }}
            aria-label={t(props.wide ? 'agent.narrow' : props.site ? 'site.widen' : 'agent.widen')}
            title={t(props.wide ? 'agent.narrow' : props.site ? 'site.widen' : 'agent.widen')} onClick={props.onWide}>
            <Icon name={props.wide ? 'shrink' : 'expand'} small />
          </button>
        </Show>
        <button type="button" class="iconbtn dock-close" aria-label={t('run.close')} title={t('run.close')} onClick={props.onClose}><Icon name="close" small /></button>
      </div>
      <div class="dock-panel" id="dock-panel" role="tabpanel" aria-labelledby={`dock-tab-${activeTab()}`} ref={animateList}>
      <Show when={props.map} fallback={<Show when={props.details} fallback={<>
      <Show
        when={props.agent}
        fallback={
          <Show when={props.visual} fallback={<Show when={props.site} fallback={<Show when={props.side} fallback={<Show when={props.aside} fallback={<Show when={props.file} fallback={<Show when={props.changes} fallback={<Show when={props.pr} fallback={<Show when={props.terminal} fallback={<Show when={props.commands} fallback={<>
            <div class="rc-head">
              <button class="iconbtn pane-close" aria-label={t('run.close')} title={t('run.close')} onClick={() => props.onClose()}>
                <Icon name="close" />
              </button>
              <h2 id="running-title" class="display">
                {t('run.title')}
              </h2>
              <span class="n num">{rows()}</span>
              <Show when={props.onCommands}>
                <button class="btn ghost rc-commands" onClick={props.onCommands}>
                  {t('commands.title')}<Show when={commandCount()}>{' '}<span class="num">{commandCount()}</span></Show>
                </button>
              </Show>
            </div>
            <div class="rc-body" ref={animateList}>
              <Show
                when={rows() > 0}
                fallback={
                  <div class="rc-empty">
                    <Peek />
                    <p>{t('run.none')}</p>
                  </div>
                }
              >
                <Show when={props.agentAsks?.length}>
                  <div class="ask parked" role="status" data-testid="agent-ask-notice">
                    <b>{t('agentAsk.notice')}</b>
                    <div><button type="button" class="btn" onClick={() => { const ask = props.agentAsks?.at(-1); if (ask) props.onOpenAsk?.(ask.conversation); }}>{t('agentAsk.open')}</button></div>
                  </div>
                </Show>
                <For each={blockKeys()}>
                  {(key) => { const block = () => blocks().find((b) => b.key === key) ?? noBlock; return (
                    <section class="proj-g">
                      <h3>
                        <span class="t">{nameOf(key)}</span>
                        <Show when={block().needs > 0}>
                          <span class="amber-tag">
                            <Icon name="ask" small />
                            {t('run.needs', { n: block().needs })}
                          </span>
                        </Show>
                      </h3>
                      <ul class="ritems" ref={animateList}>
                        <For each={block().items.map(rowOf)}>
                          {(item) => (
                            <li class="ri" classList={{ need: item().state === 'needsYou' }} ref={animateList}>
                              <div class="rhead">
                                <Show when={item().state === 'needsYou'}>
                                  <span class="ask-label">
                                    <StateGlyph state="waiting" small />
                                    {words(item())}
                                  </span>
                                </Show>
                                <span class="vm" classList={{ claude: item().vendor === 'claude', codex: item().vendor === 'codex' }}>
                                  <VendorMark vendor={item().vendor} />
                                  <Show when={item().vendor}>{(v) => <b>{vendorName(v())}</b>}</Show>
                                  <Show when={item().state !== 'needsYou'}>
                                    <span class="verb" classList={{ 'declared-wait': !!item().waitingOn, 'wait-attention': waitNeedsAttention(item().waitingOn) }}>
                                      <StateGlyph state={waitNeedsAttention(item().waitingOn) ? 'stuck' : isWaiting(item()) ? 'waiting' : 'working'} small />
                                      {words(item())}
                                    </span>
                                  </Show>
                                </span>
                                <span class="time num">{since(item())}</span>
                              </div>
                              <button class="name" onClick={() => props.onOpen(item())}>
                                <Show when={item().plan?.total ? item().plan : undefined}>{(n) => <span class="plan-n num">{planWords(n())}</span>}</Show>
                                {item().title || t('run.untitled')}
                              </button>
                              <Show when={item().area === 'project' && props.onDetails}>
                                <button class="btn ghost" onClick={() => props.onDetails?.(item())}>{t('details.title')}</button>
                              </Show>
                              <Show when={!item().keepProgress && item().now}>{(now) => <p class="run-kg"><span class="last" title={now()}>{now()}</span></p>}</Show>
                              <Show when={item().keepProgress}>
                                {(p) => (
                                  <p class="run-kg">
                                    <span class="num">{progress(p())}</span>
                                    <Show when={p().last}>{(last) => <span class="last" title={last()}>{last()}</span>}</Show>
                                  </p>
                                )}
                              </Show>
                              <Show when={item().stallDiagnosis}>
                                {(diagnosis) => (
                                  <details class="run-diagnosis">
                                    <summary>{t('run.whyStalled')}</summary>
                                    <div>
                                      <p>{stallReason(item(), diagnosis())}</p>
                                      <p>{t(`run.stallBy.${diagnosis().unblockedBy}`)}</p>
                                      <Show when={diagnosis().lastProgress}>
                                        {(last) => <p>{t('run.stallProgress', { progress: last() })}</p>}
                                      </Show>
                                    </div>
                                  </details>
                                )}
                              </Show>
                              {/* Always mounted: an answered question card keeps itself for its fold-away (Asks), as in the thread. */}
                              <Asks conversationId={item().conversationId} turnId={item().turnId} permissions={item().permissions} />
                              <Show when={item().parked?.length || item().parkedMore}>
                                <Parkeds parked={item().parked ?? []} more={item().parkedMore} seen={() => api.parkedSeen(item().conversationId, item().turnId)} />
                              </Show>
                              {/* Amber only because a helper seems stuck: no card to answer, so it says so and opens the conversation. */}
                              <Show when={item().stuck?.length}>
                                <div class="ask stuck" role="status">
                                  <b><StateGlyph state="stuck" small />{t('run.stuck', { n: item().stuck?.length ?? 0 })}</b>
                                  <span class="note">{t('run.stuckHint')}</span>
                                  <div>
                                    <button class="btn primary" onClick={() => props.onOpen(item())}>
                                      {t('run.stuckOpen')}
                                    </button>
                                  </div>
                                </div>
                              </Show>
                              {/* The agent itself seems stuck: the same words as under its reply, and the way to it. */}
                              <Show when={item().stall}>
                                {(stall) => (
                                  <div class="ask stuck" role="status">
                                    <b><StateGlyph state="stuck" small />{stallText(stall())}</b>
                                    <div>
                                      <button class="btn primary" onClick={() => props.onOpen(item())}>
                                        {t('run.stuckOpen')}
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </Show>
                              <Show when={item().held}>{(held) => <p class="run-held">{t('run.held', { pr: `#${held()[0]}` })}</p>}</Show>
                            </li>
                          )}
                        </For>
                        <Kept each={block().done} key={(c) => c.id}>
                          {(c) => {
                            const [pending, setPending] = createSignal(false);
                            const [error, setError] = createSignal<string>();
                            const tasks = () => c().followUps?.filter((t) => t.ready && !t.sent) ?? [];
                            const act = async (file: string, dismiss: boolean) => {
                              if (pending()) return;
                              setPending(true); setError(undefined);
                              try { await props.onFollowUp?.(c(), file, dismiss); }
                              catch (err) { setError(failureText(err)); }
                              finally { setPending(false); }
                            };
                            return (
                            <li class="ri done" classList={{ need: ended(c()).kind !== 'done' }} ref={animateList}>
                              <div class="rhead">
                                <span class="vm end">
                                  <StateGlyph state={stateKind(ended(c()).kind)} small />
                                  <span class="verb">{endWords(c())}</span>
                                </span>
                                <Show when={ended(c()).workMs}><span class="time num">{worked(c())}</span></Show>
                                <Show when={!props.waiting?.has(c().id)}>
                                  <button class="iconbtn dismiss" aria-label={t('run.dismiss', { title: c().title || t('run.untitled') })} title={t('run.dismiss', { title: c().title || t('run.untitled') })} onClick={() => props.onDismiss?.(c())}>
                                    <Icon name="close" small />
                                  </button>
                                </Show>
                              </div>
                              <button class="name" onClick={() => props.onOpenDone?.(c())}>
                                {c().title || t('run.untitled')}
                              </button>
                              <Show when={ended(c()).line}>{(line) => <p class="run-kg"><span class="last" title={line()}>{line()}</span></p>}</Show>
                              <For each={tasks().slice(0, 5)}>{(task) => <div class="wrap-ask" data-testid="follow-up">
                                <p class="q">{task.title}</p>
                                <div class="wrap-actions">
                                  <button type="button" class="btn secondary" disabled={pending()} onClick={() => void act(task.file, false)}>{t('run.followUp')}</button>
                                  <button type="button" class="btn ghost" disabled={pending()} aria-label={t('run.dismiss', { title: task.title })} onClick={() => void act(task.file, true)}>{t('run.followUpDismiss')}</button>
                                </div>
                              </div>}</For>
                              <Show when={tasks().length > 5}><p class="note">{t('run.followUpMore', { n: tasks().length - 5 })}</p></Show>
                              <Show when={error()}>{(why) => <p class="note" role="status">{why()}</p>}</Show>
                            </li>
                          ); }}
                        </Kept>
                      </ul>
                    </section>
                  ); }}
                </For>
              </Show>
            </div>
          </>}>
            <Commands items={props.background ?? []} conversations={props.conversations ?? []} onBack={() => props.onBack?.()} onClose={props.onClose} />
          </Show>}>
            {(terminal) => <Terminal conversationId={terminal().conversationId} messages={terminal().messages} background={props.background ?? []} onPreview={terminal().onPreview} settings={terminal().settings} windows={terminal().windows} wanted={terminal().wanted} onWanted={terminal().onWanted} />}
          </Show>}>
            {(pr) => <PrTab id={pr().id} follow={pr().follow} onAsk={pr().onAsk} onChanges={pr().onChanges} />}
          </Show>}>
            {(changes) => <Changes id={changes().id} files={changes().files} loading={changes().loading} incomplete={changes().incomplete} failed={changes().failed} loadingMore={changes().loadingMore} onMore={changes().onMore} sending={changes().sending} onReview={changes().onReview} onSend={changes().onSend} commit={changes().commit} onClose={props.onClose} />}
          </Show>}>
            {(file) => <FilePane conversationId={file().conversationId} at={file().at} onBack={() => props.onBack?.()} onClose={props.onClose} />}
          </Show>}>
            {(aside) => <QuickQuestion conversation={aside().conversation} vendors={aside().vendors} options={aside().options} onClose={props.onClose} onTell={(text) => props.onTell?.(text)} />}
          </Show>}>
            {props.side!()}
          </Show>}>
            {(site) => <Show when={!site().restoring} fallback={
              <div class="rc-body" aria-busy="true"><h2 id="running-title" class="sr-only">{t('site.browser')}</h2><StateGlyph state="working" /></div>
            }><SitePane site={site()} onClose={props.onClose} wide={props.wide} runApp={props.runApp} /></Show>}
          </Show>
          }>{(visual) => <VisualPane answer={visual().answer} open={visual().open} onBack={() => props.onBack?.()} onClose={props.onClose} />}</Show>
        }
      >
        {(agent) => <AgentChat step={agent().step} streaming={agent().streaming} helpable={agent().helpable} onBack={() => props.onBack?.()} onTell={(text) => props.onTell?.(text)} onClose={props.onClose} wide={props.wide} />}
      </Show>
      </>}>{(details) => <DetailsPane {...details()} onBack={() => props.onBack?.()} onClose={props.onClose} />}</Show>}>
        {(map) => <ProjectMapPane {...map()} onBack={() => props.onBack?.()} onClose={props.onClose} />}
      </Show>
      </div>
      <Show when={props.resize}>{(r) => <Grip edge="run" label={t('run.resize')} value={r().value} limits={r().limits} fallback={r().fallback} onChange={r().onChange} />}</Show>
    </aside>
  );
}
