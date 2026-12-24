import { createEffect, createMemo, createResource, createSignal, For, on, Show, type ComponentProps } from 'solid-js';
import { api, type BackgroundCommand, type Checks, type Follow, type Message, type Plan, type ToolUse, type WorkCopy } from './api.ts';
import { ToolChip } from './AgentChat.tsx';
import { StateGlyph, stateKind } from './icons/kinds.tsx';
import { CommandStop } from './Commands.tsx';
import { ChangesFiles } from './Changes.tsx';
import { Icon } from './Glyphs.tsx';
import { bytes, fromEngine, t } from './i18n.ts';
import { attempt } from './refused.ts';
import { agentState, type AgentState } from './worklog.ts';
import { showAgent } from './AgentChat.tsx';
import { backgroundCalls, backgroundOf, createBackgroundCache, followedIn, indexed, referenceLines, prune, workStatus, type BackgroundWork, type ToolIndex } from './background.ts';
import { LiveText } from './Background.tsx';
import { PlanList, PlanNotice } from './Plan.tsx';
import { SentList } from './Sent.tsx';
import { PlanMap, type PlanComparison } from './PlanMap.tsx';
import { PlanBeforeAfter } from './PlanBeforeAfter.tsx';

// Faber's own checks of a reply that changed files (R146): one quiet line while they run and once they ended, the failed
// checks' first failures behind a disclosure. Checks that still fail after Faber's fixes wait for the person, in amber.
export function ChecksLine(props: { c: Checks; open?: boolean }) {
  const failed = () => props.c.failed ?? [];
  const words = () => t(`checks.${props.c.state}` as Parameters<typeof t>[0], { n: props.c.passed, checks: failed().map((f) => f.command).join(', ') });
  return (
    <div class="pace checks" classList={{ need: props.c.state === 'needsYou' }} data-state={props.c.state}>
      <p>{words()}</p>
      <Show when={props.c.state !== 'running' && failed().length}>
        <details class="disclosure" open={props.open}>
          <summary>{t('checks.why')}</summary>
          <For each={failed()}>
            {(f) => (
              <div class="checks-failed">
                <code>{f.command}</code>
                <Show when={(f.lines ?? []).join('').trim()} fallback={<p>{t('checks.noDetails')}</p>}>
                  <pre>{(f.lines ?? []).join('')}</pre>
                </Show>
              </div>
            )}
          </For>
        </details>
      </Show>
    </div>
  );
}

// The pull request a reply opened or pushed (R200): one quiet line while Faber follows its checks and after it ends, the
// number a link to the page, and one way to stop. Checks that failed on a tight quota wait for the person, in amber.
export function FollowLine(props: { conversationId: string; f: Follow }) {
  const status = () => workStatus({ follow: props.f });
  const words = () => t(status().key, status().vars);
  const open = () => ['pending', 'failing', 'conflict'].includes(props.f.state);
  return (
    <p class="pace follow" classList={{ need: status().need }} data-state={props.f.state}>
      <a href={props.f.url} title={`${props.f.repo}#${props.f.number}`} onClick={(e) => (e.preventDefault(), attempt(() => api.openLink(props.f.url)))}>
        {words()}
      </a>
      <Show when={open()}>
        <button type="button" class="btn" onClick={() => attempt(() => api.unfollowPr(props.conversationId))}>
          {t('follow.stop')}
        </button>
      </Show>
    </p>
  );
}


const [opened, setOpened] = createSignal<string | undefined>(undefined, { equals: false });
export const openedDetails = opened;
export const showDetails = (conversationId?: string) => setOpened(conversationId);

type DetailTool = ToolUse & { detailState: AgentState | 'unknown'; agentAt?: { messageId: string; callId: string } };
/** Existing parsed facts, newest first. File contents/counts come from the shared Changes view, never inferred edits. */
export function detailsOf(messages: Message[], cache = new Map<string, ToolIndex>()) {
  prune(cache, messages);
  const replies = messages.filter((m) => m.role === 'assistant').toReversed();
  const stopped = (m: Message) => m.status === 'stopped' || m.status === 'error';
  const tools = (m: Message, indexes: number[]): DetailTool[] => indexes.toReversed().map((i) => m.tools![i]!).filter((tool) => !tool.declined).map((tool) => ({
    ...tool, id: `${m.id}:${tool.id}`,
    detailState: tool.ok === true ? 'done' : tool.ok === false ? 'failed' : stopped(m) ? 'stopped' : m.status === 'streaming' ? 'running' : 'unknown',
  }));
  return {
    saved: replies.flatMap((m) => tools(m, (m.commits ?? []).flatMap((id) => { const i = indexed(m, cache).byId.get(id); return i === undefined ? [] : [i]; }))),
    checks: replies.flatMap((m) => tools(m, indexed(m, cache).checks)),
    reviews: replies.flatMap((m) => backgroundCalls(m, indexed(m, cache)).flatMap((row) => row.agent ? [row.agent] : []).toReversed().filter((step) => !step.call.declined).map((step) => ({ ...step, call: {
      ...step.call, id: `${m.id}:${step.call.id}`,
      agentAt: { messageId: m.id, callId: step.call.id },
      detailState: step.call.ok === undefined && stopped(m) ? 'stopped' as const : agentState(step, m.status === 'streaming'),
    } }))),
    replies,
  };
}

/** Every project conversation has an entry, even before its first saved change. */
/** `quiet`: the reply at work shows its own steps (board 4-12), so the line speaks only of a problem. */
export function DetailsLine(props: { conversationId: string; messages: Message[]; busy?: boolean; background?: BackgroundCommand[]; quiet?: boolean }) {
  const cache = createBackgroundCache();
  const active = createMemo(() => backgroundOf(props.messages, props.background ?? [], props.conversationId, cache).filter((row) => workStatus(row).running).length);
  const state = createMemo(() => {
    const latest = props.messages.at(-1);
    const reply = latest?.role === 'assistant' ? latest : undefined;
    const saved = props.messages.reduce((n, m) => n + (m.commits?.length ?? 0), 0);
    const busy = props.busy ?? (reply?.status === 'streaming' && reply.finishedAt === undefined);
    const checks = reply?.checks;
    const follow = reply?.follow;
    let key: Parameters<typeof t>[0] = saved ? 'details.saved' : 'details.line';
    let need = false;
    if (reply?.needsYou || checks?.state === 'needsYou') key = 'run.needsYou';
    else if (checks?.state === 'failed') key = busy ? 'details.fixing' : 'details.checkFailed';
    else if (follow?.state === 'failing' || follow?.state === 'conflict') key = busy ? 'details.changeFixing' : 'details.changeFailed';
    else if (reply?.error || reply?.status === 'error' || reply?.wrapUp?.done === false) key = 'details.unfinished';
    else if (reply?.status === 'stopped') return { saved, n: saved, key: 'details.unfinished' as const, need };
    need = !['details.saved', 'details.line'].includes(key);
    // Observed running work replaces only neutral words; engine attention and the person's neutral Stop still win. While the
    // conversation itself works, the topbar and the reply already say so (R593): the line stays neutral.
    if (!need && !busy && active()) return { saved, n: active(), key: 'background.count' as const, need };
    return { saved, n: saved, key, need };
  });
  return <Show when={!props.quiet || state().need}>
    <p class="det-line" classList={{ need: state().need }} data-state={state().key}><span>{t(state().key, { n: state().n })}</span>{' · '}
      <button type="button" aria-controls="running" onClick={() => showDetails(props.conversationId)}>{t('details.open')}</button>
    </p>
  </Show>;
}

function Facts(props: { tools: DetailTool[]; follows?: Follow[]; conversationId?: string }) {
  const byId = createMemo(() => new Map(props.tools.map((tool) => [tool.id, tool])));
  const ids = createMemo(() => [...byId().keys()], [], { equals: (a, b) => a.length === b.length && a.every((id, i) => id === b[i]) });
  return <ul class="det-facts"><For each={ids()}>{(id) => {
    const tool = () => byId().get(id)!;
    const [outputOpen, setOutputOpen] = createSignal(false);
    return <li data-state={tool().detailState}>
      <div class="tools"><ToolChip tool={tool()} /></div>
      <span class="det-state"><StateGlyph state={stateKind(tool().detailState)} small />{t(tool().detailState === 'unknown' ? 'details.state.unknown' : `agent.${tool().detailState as AgentState}`)}</span>
      <Show when={tool().agentAt && props.conversationId}><button type="button" class="btn" aria-controls="running" onClick={() => showAgent({ conversationId: props.conversationId!, ...tool().agentAt! })}>{t('agent.look')}</button></Show>
      <Show when={tool().output}><details class="disclosure" onToggle={(e) => setOutputOpen(e.currentTarget.open)}><summary>{t('details.output')}</summary><Show when={outputOpen()}><pre class="command-output"><LiveText text={tool().output!} follows={props.follows ?? []} /></pre></Show></details></Show>
    </li>;
  }}</For></ul>;
}

function BackgroundList(props: { rows: BackgroundWork[]; conversationId: string; follows: Follow[] }) {
  const byId = createMemo(() => new Map(props.rows.map((row) => [row.id, row])));
  const ids = createMemo(() => [...byId().keys()], [], { equals: (a, b) => a.length === b.length && a.every((id, i) => id === b[i]) });
  return <ul class="background-work det-facts"><For each={ids()}>{(id) => {
    const row = () => byId().get(id)!;
    const status = () => workStatus(row());
    const [outputOpen, setOutputOpen] = createSignal(false);
    return <li data-work={id} data-state={status().state} data-need={status().need}>
      <Show when={row().follow} fallback={<Show when={row().checks} fallback={<>
        <div class="work-head">
        <Show when={row().agent} fallback={<span class="work-chip"><span>{row().title || t('background.checks')}</span><span class="work-state"><StateGlyph state={stateKind(status().state)} small />{t(status().key, status().vars)}</span></span>}>
          <button type="button" class="work-chip" aria-controls="running" onClick={() => showAgent({ conversationId: props.conversationId, messageId: row().messageId!, callId: row().agent!.call.id })}>
            <span>{row().title}</span><span class="work-state"><StateGlyph state={stateKind(status().state)} small />{t(status().key, status().vars)}</span>
          </button>
        </Show>
        <Show when={row().command}>{(command) => <CommandStop command={command()} />}</Show>
        </div>
        <Show when={status().reason}>{(reason) => <p class="work-reason">{t(reason())}</p>}</Show>
        <Show when={row().command?.output}><details class="disclosure" onToggle={(e) => setOutputOpen(e.currentTarget.open)}><summary>{t('details.output')}</summary><Show when={outputOpen()}><pre class="command-output"><LiveText text={row().command!.output} follows={props.follows} /></pre></Show></details></Show>
        <Show when={row().tool?.output}><details class="disclosure" onToggle={(e) => setOutputOpen(e.currentTarget.open)}><summary>{t('details.output')}</summary><Show when={outputOpen()}><pre class="command-output"><LiveText text={row().tool!.output!} follows={props.follows} /></pre></Show></details></Show>
      </>}>{(checks) => <ChecksLine c={checks()} />}</Show>}>
        {(follow) => <FollowLine conversationId={props.conversationId} f={follow()} />}
      </Show>
    </li>;
  }}</For></ul>;
}

function ReasonText(props: { text: string }) {
  const [open, setOpen] = createSignal(false);
  const preview = createMemo(() => Array.from(props.text.slice(0, 720)).slice(0, 360).join(''));
  return <>
    <Show when={!open() || preview().length >= props.text.length}><p>{preview()}{preview().length < props.text.length ? '…' : ''}</p></Show>
    <Show when={preview().length < props.text.length}><details class="disclosure" open={open()} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{t('details.open')}</summary><Show when={open()}><p>{props.text}</p></Show>
    </details></Show>
  </>;
}

/** A view of facts in the existing column, mounted only while open. */
export function DetailsPane(props: {
  conversationId: string; messages: Message[]; background: BackgroundCommand[]; copy?: WorkCopy;
  plan?: Plan; conversationNames?: Record<string, string>; onOpenConversation?: (id: string) => void;
  changes: ComponentProps<typeof ChangesFiles>;
  onBack: () => void; onClose: () => void;
}) {
  const cache = createBackgroundCache();
  const d = createMemo(() => detailsOf(props.messages, cache.tools));
  const [referencesOpen, setReferencesOpen] = createSignal(false);
  const [card] = createResource(() => props.conversationId, async (id) => ({ id, text: await api.startCard(id).catch(() => null) }));
  const cardText = () => card()?.id === props.conversationId ? card()?.text : null;
  const [cardOpen, setCardOpen] = createSignal(false);
  const omitted = (text: string, kind: string) => Number(text.split('\n').find((line) => line.endsWith(` ${kind}; search them with memory_search.`))?.match(/^And (\d+) /)?.[1] ?? 0);
  const work = createMemo(() => backgroundOf(props.messages, props.background, props.conversationId, cache));
  const follows = createMemo(() => followedIn(props.messages));
  const attention = createMemo(() => {
    const m = props.messages.at(-1);
    return m?.role === 'assistant' && (m.needsYou || m.checks?.state === 'needsYou' || m.checks?.state === 'failed'
      || m.follow?.state === 'failing' || m.follow?.state === 'conflict' || m.error || m.status === 'error'
      || m.status === 'stopped' || m.wrapUp?.done === false) ? m : undefined;
  });
  const attentionChecks = () => attention()?.checks && ['failed', 'needsYou'].includes(attention()!.checks!.state) ? attention()!.checks : undefined;
  const attentionFollow = () => attention()?.follow && ['failing', 'conflict'].includes(attention()!.follow!.state) ? attention()!.follow : undefined;
  const shownWork = () => work().filter((row) => row.messageId !== attention()?.id || !(row.checks && attentionChecks() || row.follow && attentionFollow()));
  const [checksOpen, setChecksOpen] = createSignal(false);
  const [comparison, setComparison] = createSignal<{ selection: PlanComparison; opener: HTMLButtonElement }>();
  const ready = createMemo(() => props.messages.length > 0);
  let currentDetail: HTMLElement | undefined;
  createEffect(on([openedDetails, ready], ([id, loaded]) => {
    if (id !== props.conversationId || !loaded) return;
    queueMicrotask(() => {
      if (openedDetails() !== props.conversationId || !currentDetail?.isConnected) return;
      setChecksOpen(false);
      currentDetail.scrollIntoView({ block: 'start' });
      currentDetail.focus({ preventScroll: true });
    });
  }));
  const checks = () => d().replies.filter((m) => m.checks && !(m.id === attention()?.id && attentionChecks()) && !work().some((row) => row.id === `${m.id}:checks`));
  const checkTools = () => d().checks.filter((tool) => !work().some((row) => row.id === tool.id));
  const reviews = () => d().reviews.filter((step) => !work().some((row) => row.id === step.call.id));
  const overFollows = () => follows().filter((f) => !work().some((row) => row.follow?.repo.toLowerCase() === f.repo.toLowerCase() && row.follow.number === f.number));
  // Merged and closed are changes that stayed; a follow that was given up saved nothing, so it is told with the background work.
  const followIds = (givenUp: boolean) => overFollows().filter((f) => (f.state === 'stopped') === givenUp).map((f) => `${f.repo.toLowerCase()}#${f.number}`);
  const followLine = (id: string) => <FollowLine conversationId={props.conversationId} f={overFollows().find((f) => `${f.repo.toLowerCase()}#${f.number}` === id)!} />;
  // Stop leaves nothing to explain the reply by: not an error, not a conclusion, and not a close of Faber.
  const wasStopped = (m: Message) => m.status === 'stopped' && !m.closed && !m.error && !m.wrapUp;
  const references = createMemo(() => referenceLines(d().replies, cache.lines, follows()));
  return <>
    <div class="rc-head side-head">
      <button class="iconbtn back" aria-label={t('agent.back')} title={t('agent.back')} onClick={props.onBack}><Icon name="left" /></button>
      <h2 id="running-title" class="display">{t('details.title')}</h2>
      <button class="iconbtn pane-close" aria-label={t('run.close')} title={t('run.close')} onClick={props.onClose}><Icon name="close" /></button>
    </div>
    <div class="rc-body side-body details-view">
      <Show when={attention()}>{(m) => <section class="det-g" data-testid="current-detail" ref={(el) => { currentDetail = el; }} tabindex="-1" aria-labelledby="current-detail-title">
        <h3 id="current-detail-title">{t(m().needsYou || m().checks?.state === 'needsYou' ? 'run.needsYou' : 'details.unfinished')}</h3>
        <Show when={m().wrapUp}>{(box) => <>
          <ReasonText text={box().summary?.notDone || box().recap} />
          <Show when={!box().answered && box().ask !== (box().summary?.notDone || box().recap) ? box().ask : undefined}>{(ask) => <p>{ask()}</p>}</Show>
        </>}</Show>
        <Show when={wasStopped(m())}><p>{t('details.stopped')}</p></Show>
        <Show when={m().error}>{(error) => <p>{fromEngine(error())}</p>}</Show>
        <Show when={attentionChecks()}>{(checks) => <ChecksLine c={checks()} open />}</Show>
        <Show when={attentionFollow()}>{(follow) => <FollowLine conversationId={props.conversationId} f={follow()} />}</Show>
        <Show when={!m().wrapUp && !m().error && !attentionChecks() && !attentionFollow()}><ReasonText text={m().text} /></Show>
      </section>}</Show>
      {/* The copy's branch and folder stay here, for people who look, instead of in the topbar. */}
      <Show when={props.copy}>{(copy) => <p class="det-copy" data-testid="details-copy">{t('details.copy', { branch: copy().branch })}<span>{copy().path}</span></p>}</Show>
      <Show when={cardText()}>{(text) => <section class="det-g"><details class="disclosure" data-testid="start-card" onToggle={(e) => setCardOpen(e.currentTarget.open)}>
        <summary>{t('details.startCard')}</summary>
        <Show when={cardOpen()}><p class="side-meta" style={{ display: 'flex', 'flex-wrap': 'wrap', gap: '4px 12px' }}><span>{bytes(new TextEncoder().encode(text()).length)}</span><Show when={omitted(text(), 'more rule lines')}><span>{t('details.cardRules', { n: omitted(text(), 'more rule lines') })}</span></Show><Show when={omitted(text(), 'older decisions')}><span>{t('details.cardDecisions', { n: omitted(text(), 'older decisions') })}</span></Show><Show when={omitted(text(), 'more taste lines')}><span>{t('details.cardTaste', { n: omitted(text(), 'more taste lines') })}</span></Show></p><pre class="command-output" style={{ 'font-family': 'var(--font-mono)', padding: '8px', border: '1px solid var(--line)', 'border-radius': 'var(--r-xs)' }}>{text()}</pre></Show>
      </details></section>}</Show>
      <Show when={props.messages.findLast((m) => m.sent?.length)}>{(m) => <section class="det-g"><details class="disclosure" data-testid="sent-details">
        <summary>{t('sent.title')}</summary><SentList conversationId={props.conversationId} parts={m().sent!} />
      </details></section>}</Show>
      <Show when={props.plan && (props.plan.steps.length || props.plan.contract || props.plan.parts?.length || props.plan.raisedBecause) ? props.plan : undefined}>
        {(plan) => <section class="det-g"><h3>{t('plan.label')}</h3>
          <PlanNotice plan={plan()} />
          <Show when={plan().parts?.length}>
            <PlanMap conversationId={props.conversationId} plan={plan()} requestAt={props.messages.findLast((m) => m.role === 'user' && !m.wake)?.at ?? 0}
              running={props.messages.at(-1)?.status === 'streaming'} onCompare={(selection, opener) => setComparison({ selection, opener })} />
            <Show when={comparison()} keyed>{(target) => <PlanBeforeAfter {...target} messages={props.messages} onClose={() => setComparison(undefined)} />}</Show>
          </Show>
          <PlanList plan={plan()} names={props.conversationNames} onOpen={props.onOpenConversation} inDetails />
        </section>}
      </Show>
      <Show when={shownWork().length || followIds(true).length}><section class="det-g"><h3>{t('background.title')}</h3>
        <BackgroundList rows={shownWork()} conversationId={props.conversationId} follows={follows()} />
        <For each={followIds(true)}>{followLine}</For>
      </section></Show>
      <Show when={d().saved.length || followIds(false).length}><section class="det-g saved-changes"><h3>{t('details.group.saved')}</h3>
        <Facts tools={d().saved} follows={follows()} />
        <For each={followIds(false)}>{followLine}</For>
      </section></Show>
      <Show when={references().length}><section class="det-g reply-references"><h3>{t('background.references')}</h3><details class="disclosure" onToggle={(e) => setReferencesOpen(e.currentTarget.open)}><summary>{t('details.open')}</summary><Show when={referencesOpen()}><For each={references()}>{(line) => <p class="technical-reference"><LiveText text={line} follows={follows()} /></p>}</For></Show></details></section></Show>
      <Show when={checkTools().length || checks().length}><section class="det-g"><details class="disclosure" data-testid="checks-history" open={checksOpen()} onToggle={(e) => setChecksOpen(e.currentTarget.open)}><summary>{t('details.group.checks')}</summary>
        <Show when={checksOpen()}>
        <Facts tools={checkTools()} follows={follows()} />
        <For each={checks().map((m) => m.id)}>{(id) => <ChecksLine c={checks().find((m) => m.id === id)!.checks!} />}</For>
        </Show>
      </details></section></Show>
      <section class="det-g changes-view"><h3>{t('details.group.files')}</h3><ChangesFiles {...props.changes} /></section>
      <Show when={reviews().length}><section class="det-g"><h3>{t('details.group.reviews')}</h3><Facts tools={reviews().map((step) => ({ ...step.call, output: step.report }))} follows={follows()} conversationId={props.conversationId} /></section></Show>
    </div>
  </>;
}
