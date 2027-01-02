import { createEffect, createMemo, createResource, createSignal, For, Index, onCleanup, onMount, Show } from 'solid-js';
import { api, errorText, findingBlocks, type ChildWords, type ReviewFinding, type ReviewRound, type ToolUse, type TranscriptEntry } from './api.ts';
import { Icon } from './Glyphs.tsx';
import { boxAt } from './box.ts';
import { ToEnd } from './Floating.tsx';
import { fromEngine, t } from './i18n.ts';
import { Markdown, openLinks } from './markdown.tsx';
import { animateList } from './motion.ts';
import { elapsed } from './running.ts';
import { keep, kept, release, useDraft } from './unsent.ts';
import { agentKind, agentReport, agentResult, agentState, agentWord, changeOf, commandOf, isAgentCall, middle, reportToRead, REVIEW_TARGET, reviewerAnswer, toolRow, type AgentStep, type Change, type Sources } from './worklog.ts';

// A subagent opened in the running column (R161 step 3): its brief word for word, the steps it ran and its report, drawn
// with the conversation's own parts. The column is the one place on the right, so this replaces its list until "back".

/** A part of the subagent's view: a run of its steps (their ids), words it wrote (their text), or the line saying later words are not kept. */
interface Part {
  key: string;
  ids?: string[];
  text?: string;
}
const sameIds = (a: string[] = [], b: string[] = []) => a.length === b.length && a.every((id, i) => id === b[i]);

/** The subagent the person opened: the reply it belongs to and its agent call. */
export interface OpenAgent {
  conversationId: string;
  messageId: string;
  callId: string;
}

const [opened, setOpened] = createSignal<OpenAgent>();
/** The subagent open in the running column, if any. */
export const openedAgent = opened;
/** Opens a subagent in the running column, or goes back to the running list. */
export const showAgent = (agent?: OpenAgent) => {
  setOpened(agent);
  if (!agent) setWide(false);
};

const [wide, setWide] = createSignal(false);
/** The open subagent fills the stage as a full thread instead of sitting in the column. */
export const agentWide = wide;
export const toggleAgentWide = () => setWide((on) => !on);

/** A path or command that may wrap after each slash, so a long one breaks between folders before it breaks inside a name. The
 * text stays the same for a screen reader and for copying. */
export function Breakable(props: { text: string }) {
  return <For each={props.text.split(/(?<=[/\\])/)}>{(part) => <>{part}<wbr /></>}</For>;
}

/** A subagent's tool in its own view, kept by the tool's id: the reply's progress replaces the tool objects, and a line the
 * person opened stays open, with its focus, instead of being made again. */
function StepChip(props: { id: string; tools: () => ToolUse[]; handed?: AgentStep['handed'] }) {
  const tool = createMemo<ToolUse>((last) => props.tools().find((t) => t.id === props.id) ?? last, props.tools().find((t) => t.id === props.id)!);
  return <Show when={isAgentCall(tool())} fallback={<ToolChip tool={tool()} />}>
    <button type="button" class="btn agent-handoff" onClick={() => {
      const open = openedAgent();
      if (open) showAgent({ ...open, callId: props.id });
    }}><Icon name="right" small />{props.handed?.find((one) => one.id === props.id)?.title || toolRow(tool()).detail || t('agent.untitled')}</button>
  </Show>;
}

/** One tool a turn or a subagent ran: its kind and what it ran on, struck through when it failed, with the running mark on the
 * step the agent is on (`live`). The line wraps to two lines at most and a click or Enter shows the rest, so a long command is
 * never cut at the edge. */
export function ToolChip(props: { tool: ToolUse; live?: boolean }) {
  const [more, setMore] = createSignal(false);
  const toggle = () => setMore((on) => !on);
  const row = () => toolRow(props.tool, props.tool.ok !== undefined);
  return (
    <span
      class="full"
      classList={{ bad: props.tool.ok === false, more: more() }}
      title={commandOf(props.tool) || toolRow(props.tool).detail || props.tool.output}
      tabindex={0}
      role="button"
      aria-expanded={more()}
      onClick={toggle}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), toggle())}
    >
      <Show when={props.tool.ok === true}>
        <Icon name="check" small />
      </Show>
      <Show when={props.live}>
        <b class="live" aria-hidden="true" />
      </Show>
      <b>{row().label}</b>
      <Show when={(more() && commandOf(props.tool)) || row().detail}>{(detail) => <i><Breakable text={detail()} /></i>}</Show>
      <Show when={changeOf(props.tool)}>{(change) => <Delta change={change()} />}</Show>
    </span>
  );
}

/** How many lines an edit added and removed, said in words for a screen reader. */
export function Delta(props: { change: Pick<Change, 'added' | 'removed'> }) {
  const said = () => [props.change.added && t('tool.added', { n: props.change.added }), props.change.removed && t('tool.removed', { n: props.change.removed })].filter(Boolean).join(', ');
  return (
    <em class="delta" role="img" aria-label={said()} title={said()}>
      <Show when={props.change.added}><span class="add">+{props.change.added}</span></Show>
      <Show when={props.change.removed}><span class="del">−{props.change.removed}</span></Show>
    </em>
  );
}

/** The few lines an edit is changing, while it runs (R161 step 9): removed lines first, then added, past four the count of the rest. */
/** `read`: an opened step, where the lines are its content and a screen reader hears them; elsewhere they repeat the status line. */
export function ChangedLines(props: { change: Change; shown?: number; read?: boolean }) {
  const SHOWN = props.shown ?? 4;
  // The engine keeps only the first lines, so the rest is counted from the totals.
  const rest = () => props.change.added + props.change.removed - SHOWN;
  return (
    <div class="changed" aria-hidden={props.read ? undefined : "true"}>
      <For each={props.change.lines.slice(0, SHOWN)}>{(line) => <div classList={{ add: line.added, del: !line.added }}><b>{line.added ? '+' : '−'}</b>{line.text || ' '}</div>}</For>
      <Show when={rest() > 0}><p>{t('tool.moreLines', { n: rest() })}</p></Show>
    </div>
  );
}

/** The sites a running reply opened, the newest last and the one it reads now in the first ink (R161 step 9). The status
 * line already says the page it reads, so the list is for the eye. */
export function SourceList(props: { sources: Sources }) {
  const SHOWN = 4;
  const rest = () => props.sources.hosts.length - SHOWN;
  return (
    <p class="sources" aria-hidden="true">
      <span>{t('tool.sources', { n: props.sources.hosts.length })}</span>
      <Show when={rest() > 0}>
        <span>+{rest()}</span>
      </Show>
      <For each={props.sources.hosts.slice(-SHOWN)}>{(host) => <span classList={{ now: host === props.sources.now }}>{host}</span>}</For>
    </p>
  );
}

/** The helper a message in the conversation's box is about (task 130): the box stays empty and shows who receives it and
 * about what, and the message carries the helper's own words once, when it is sent. */
export interface HelperTarget {
  conversationId: string;
  /** Its name on screen ("Helper 1" or its title). */
  name: string;
  /** What the main agent knows it by: the words it gave it, else the start of its brief. */
  about: string;
}
const [target, setTarget] = createSignal<HelperTarget>();
export const helperTarget = target;
export const dropHelperTarget = () => setTarget(undefined);
export const aimAt = (conversationId: string, step: AgentStep) =>
  setTarget({ conversationId, name: step.title || t('agent.untitled'), about: step.named || middle(step.brief, 80) || step.title });

/** "Talk to the main AI about this helper": a CLI subagent cannot be written to while it runs, so the message goes to the main
 * agent: while Codex works it goes into its turn; Claude Code takes it after the turn, or at once with "Send now". */
export function talkAbout(conversationId: string, step: AgentStep) {
  aimAt(conversationId, step);
  startMessage('');
}

/** Starts the conversation's box with `text`, ahead of anything already written there; the box is the one of the conversation
 * the person is acting in (`from`), the main one when there is none. "Continue with a helper" (R161
 * step 5) starts it the same way, asking the main agent to hand the rest of a piece of work to a helper from the other AI. */
export function startMessage(text: string, from: Element | null = document.activeElement) {
  // Words of another request ("Continue with a helper", a quick question's answer) are not about the helper named before.
  if (text) setTarget(undefined);
  const box = boxAt(from);
  if (!box) return;
  box.focus();
  if (box.value.startsWith(text)) return;
  box.setSelectionRange(0, 0);
  // insertText keeps the field's undo history; the fallback writes the text itself and tells the page.
  if (document.execCommand('insertText', false, text)) return;
  box.value = text + box.value;
  box.dispatchEvent(new Event('input', { bubbles: true }));
}

/** The words under a subagent's name: its kind, where it is, how many steps it ran and, once it ended, how long it took (a
 * second or more; a refused one never ran). */
export function agentMeta(step: AgentStep, streaming: boolean): string {
  return agentParts(step, streaming).join(' · ');
}

/** The same words one by one: the cells of a helper's row. */
export function agentParts(step: AgentStep, streaming: boolean): string[] {
  const { started, ended, declined } = step.call;
  const took = started !== undefined && ended !== undefined && ended - started >= 1000 && !declined ? elapsed(started, ended) : undefined;
  return [step.why, step.reviewer || step.kind === 'general-purpose' ? '' : agentKind(step.kind), t(agentWord(step, streaming)), t('activity.steps', { n: step.tools.length }), took && t(took.key, { n: took.n })].filter((part): part is string => !!part);
}

/** Keep the last observed step between tools, marked with its result; never invent work or retain it after the helper ends. */
export function agentActivity(step: AgentStep, streaming: boolean): string {
  if (!['running', 'background', 'waiting', 'waitingLead', 'stuck'].includes(agentState(step, streaming))) return '';
  const current = step.tools.findLast((tool) => tool.ok === undefined && !tool.declined) ?? step.tools.at(-1);
  if (!current) return '';
  const row = toolRow(current);
  const result = current.declined ? 'declined' : current.ok === undefined ? '' : current.ok ? 'done' : 'failed';
  return [result && t(`agent.${result}`), row.label, middle(row.detail)].filter(Boolean).join(' · ');
}

/** What an ended subagent did, counted by the engine from its steps (R161 step 4): never the main agent's word for it. */
function Facts(props: { facts: NonNullable<ToolUse['facts']> }) {
  const edited = () => props.facts.edited ?? [];
  const unnamed = () => props.facts.unnamed ?? [];
  const checks = () =>
    props.facts.checks
      ? `${t('agent.facts.checks', { n: props.facts.checks })} · ${props.facts.failed ? t('agent.facts.failed', { n: props.facts.failed }) : t('agent.facts.passed')}`
      : t('agent.facts.none');
  return (
    <section class="side-facts" aria-label={t('agent.facts')} ref={animateList}>
      <h3>{t('agent.facts')}</h3>
      <Show when={edited().length}>
        <p>{t('agent.facts.edited', { n: edited().length })}</p>
        <ul class="paths">
          <For each={edited()}>{(path) => <li title={path}><Breakable text={path} /></li>}</For>
        </ul>
      </Show>
      <p classList={{ bad: props.facts.failed > 0 }}>{checks()}</p>
      <Show when={unnamed().length}>
        <p class="unnamed">{t('agent.facts.unnamed')}</p>
        <ul class="paths">
          <For each={unnamed()}>{(path) => <li title={path}><Breakable text={path} /></li>}</For>
        </ul>
      </Show>
    </section>
  );
}

/** What the person wrote to a helper at work, each with where it got to. */
function Told(props: { told: NonNullable<ToolUse['told']> }) {
  return (
    <Index each={props.told}>
      {(told) => (
        <section class="side-told" aria-label={t('agent.helper.you')}>
          <div class="you">{told().text}</div>
          <p classList={{ bad: told().taken === false }}>
            {t(told().taken === undefined ? 'agent.helper.sent' : told().taken ? 'agent.helper.taken' : 'agent.helper.missed')}
          </p>
        </section>
      )}
    </Index>
  );
}

/** A helper at work is a session of its own (R161 step 5), so this box writes to it: Enter sends, Shift+Enter breaks the line.
 * It is made again for each helper (keyed by its call). */
function HelperBox(props: { callId: string }) {
  // Unsent words per helper's call, kept like every box's: switching helpers, closing the view or a restart never loses
  // them or sends them elsewhere.
  const key = `helper.${props.callId}`;
  const [text, setTextNow] = createSignal(kept(key));
  const setText = (words: string) => {
    setTextNow(words);
    keep(key, words);
  };
  onCleanup(() => release(key));
  const [error, setError] = createSignal('');
  const [sending, setSending] = createSignal(false);
  // Like every box, unsent words keep an update from closing the window over them.
  useDraft(() => text().trim().length > 0);
  const send = async () => {
    const words = text().trim();
    const open = opened();
    if (!words || !open || sending()) return;
    setSending(true);
    setError('');
    try {
      await api.tellHelper(open.conversationId, props.callId, words);
      setText('');
    } catch (err) {
      setError(fromEngine(errorText(err)));
    } finally {
      setSending(false);
    }
  };
  const [ending, setEnding] = createSignal(false);
  const stop = async () => {
    const open = opened();
    if (!open || ending()) return;
    setEnding(true);
    setError('');
    try {
      await api.stopHelper(open.conversationId, props.callId);
    } catch (err) {
      setError(fromEngine(errorText(err)));
      setEnding(false);
    }
  };
  return (
    <form
      class="side-write"
      ref={animateList}
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <label for="helper-box">{t('agent.helper.note')}</label>
      <textarea
        id="helper-box"
        class="field"
        rows={2}
        value={text()}
        placeholder={t('agent.helper.placeholder')}
        onInput={(e) => setText(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
          e.preventDefault();
          void send();
        }}
      />
      <button type="submit" class="btn" disabled={!text().trim() || sending()}>
        {t('agent.helper.send')}
      </button>
      <button type="button" class="btn" disabled={ending()} onClick={() => void stop()}>
        {t(ending() ? 'commands.stopping' : 'agent.helper.stop')}
      </button>
      <Show when={error()}>
        <p class="bad" role="alert">
          {error()}
        </p>
      </Show>
    </form>
  );
}

type Lines = ['asked', 'correct', 'safe', 'simple', 'checked'];
const LINES: Lines = ['asked', 'correct', 'safe', 'simple', 'checked'];

/** The five questions of a review, each with what it got out of 5. */
function Scores(props: { lines: number[] }) {
  return <dl class="review-lines"><For each={LINES}>{(line, i) => (
    <div>
      <dt>{t(`review.line.${line}`)}</dt>
      <dd><span class="review-bar" aria-hidden="true" style={{ '--part': (props.lines[i()] ?? 0) / 5 }} />{props.lines[i()] ?? 0} / 5</dd>
    </div>
  )}</For></dl>;
}

/** What reviewers found, each as the problem, how it should be, how serious it is and where. */
function Findings(props: { rows: Omit<ReviewFinding, 'reviewers'>[] }) {
  return <ul class="findings"><For each={props.rows}>{(finding) => (
    <li>
      <p class="finding-what">{finding.what}</p>
      <Show when={finding.should}><p>{t('review.fix', { text: finding.should })}</p></Show>
      <Show when={finding.evidence}>{(e) => <p class="finding-meta">{t('review.evidence', { text: e() })}</p>}</Show>
      <p class="finding-meta">
        <Show when={finding.severity}>{(sev) => <span class="finding-sev" data-sev={sev()}>{t(`review.sev.${sev()}`)}</span>}</Show>
        <Show when={!findingBlocks({ ...finding, reviewers: [] })}><span>{t('review.optional')}</span></Show>
        <span class="finding-where"><Breakable text={`${finding.file}${finding.at == null ? '' : `:${finding.at}`}`} /></span>
      </p>
    </li>
  )}</For></ul>;
}

/** One review, explained: its score, what the score means, the five questions, and what the reviewers found. */
function Round(props: { step: AgentStep; round: ReviewRound }) {
  return <section class="review-round">
    <p class="review-score">{agentResult(props.step)}</p>
    <p class="side-meta">{t('review.scoreWhy', { target: REVIEW_TARGET })}</p>
    <Scores lines={props.round.lines} />
    <Show when={props.round.agreed.length}><h3>{t('review.agreed')}</h3><Findings rows={props.round.agreed} /></Show>
    <Show when={props.round.notes.length}><details class="disclosure"><summary>{t('review.notes', { n: props.round.notes.length })}</summary><Findings rows={props.round.notes} /></details></Show>
    <Show when={props.round.omitted?.length}><p class="side-meta">{t('review.omitted')}</p></Show>
    <Show when={props.round.jesters.length}><p class="side-meta">{t('review.jester')}</p></Show>
  </section>;
}

/** What a helper wrote. A reviewer answers with data for the engine, so its scores and findings are drawn instead. */
function Written(props: { text: string; class: string }) {
  const answer = createMemo(() => reviewerAnswer(props.text));
  return <Show when={answer()} fallback={<div class={`md ${props.class}`} onClick={openLinks}><Markdown text={props.text} /></div>}>
    {(found) => <section class={`review-round ${props.class}`}>
      <Show when={found().before}><div class="md" onClick={openLinks}><Markdown text={found().before} /></div></Show>
      <Scores lines={found().lines} />
      <Show when={found().rows.length} fallback={<p>{t('agent.foundNone')}</p>}>
        <h3>{t(found().cut ? 'agent.foundCut' : 'agent.found', { n: found().rows.length })}</h3>
        <Findings rows={found().rows} />
      </Show>
      <Show when={found().after}><div class="md side-meta" onClick={openLinks}><Markdown text={found().after} /></div></Show>
    </section>}
  </Show>;
}

/** Its final answer, under its own heading: what it was asked and what it answered are the two things a person looks for. */
function Report(props: { text: string }) {
  return <section class="side-brief" aria-label={t('agent.report')}><h3>{t('agent.report')}</h3><Written class="agent-report" text={reportToRead(props.text)} /></section>;
}

/** Lines of what a step printed that show without a click. */
const SHORT_OUTPUT = 3;

/** What a helper's step printed: a few lines as they are, more behind one line that counts them. */
function Printed(props: { text: string }) {
  const count = () => props.text.replace(/\s+$/, '').split('\n').length;
  return <Show when={count() > SHORT_OUTPUT} fallback={<pre class="agent-output">{props.text}</pre>}>
    <details class="disclosure agent-printed"><summary>{t('agent.output', { n: count() })}</summary><pre class="agent-output">{props.text}</pre></details>
  </Show>;
}

/** Characters two texts must start with in common to be the same report. */
const SAME_START = 200;
/** A brief up to this long shows whole; a longer one waits behind its heading, so the answer is in sight. */
const SHORT_BRIEF = 700;

/** The open subagent, as the running column's content: a head with the way back, then the subagent's own thread. `helpable`:
 * a helper from the other AI can take on a piece of work here (a project with both AIs connected). `onTell` gets the words
 * that start the conversation's box. */
function Transcript(props: { step: AgentStep }) {
  const WINDOW = 8;
  let section: HTMLElement | undefined;
  // An explicit page stays put while work arrives. Undefined follows only the newest immutable page.
  const [selected, select] = createSignal<number>();
  const count = () => props.step.call.transcript?.pages ?? 0;
  const page = () => Math.min(selected() ?? Math.max(0, count() - 1), Math.max(0, count() - 1));
  const start = () => Math.max(0, page() - WINDOW + 1);
  type Read = { owner: string; pages: { index: number; entries: TranscriptEntry[] }[]; entries: TranscriptEntry[]; error: string };
  const [loaded, { refetch }] = createResource(
    () => {
      const open = opened();
      return open && count() ? JSON.stringify([open.conversationId, props.step.call.id, start(), page()]) : undefined;
    },
    async (key, { value }): Promise<Read> => {
      const [id, call, from, to] = JSON.parse(key) as [string, string, number, number];
      const owner = JSON.stringify([id, call]);
      const held = value?.owner === owner ? value.pages : [];
      try {
        const pages = await Promise.all(Array.from({ length: to - from + 1 }, async (_, offset) => {
          const index = from + offset;
          return held.find((part) => part.index === index) ?? { index, entries: await api.childTranscript(id, call, index) };
        }));
        return { owner, pages, entries: pages.flatMap((part) => part.entries), error: '' };
      } catch (error) {
        return { owner, pages: [], entries: [], error: errorText(error) };
      }
    },
  );
  const read = () => {
    const value = loaded();
    return value?.owner === JSON.stringify([opened()?.conversationId, props.step.call.id]) ? value : undefined;
  };
  const entries = createMemo(() => {
    const entries = read()?.entries ?? [];
    return entries.filter((entry, index) => {
      const next = entries[index + 1];
      // A long report comes back cut: the words just before it are the whole of it.
      const before = entries[index - 1];
      if (entry.kind === 'result' && entry.tool === props.step.call.id && before?.kind === 'text' && before.text.trim().length > SAME_START && agentReport(entry.text).slice(0, SAME_START) === before.text.trim().slice(0, SAME_START) && before.text.length > agentReport(entry.text).length * 0.9) return agentReport(entry.text).startsWith(before.text.trim());
      return !(entry.kind === 'text' && entry.text.trim() && next?.kind === 'result' && next.tool === props.step.call.id && agentReport(next.text).startsWith(entry.text.trim()));
    });
  });
  createEffect(() => {
    if (selected() !== undefined || loaded.loading || !read()) return;
    queueMicrotask(() => {
      if (selected() !== undefined || !section?.isConnected) return;
      const body = section.closest<HTMLElement>('.side-body');
      if (body) body.scrollTop = body.scrollHeight;
    });
  });
  onMount(() => {
    const body = section?.closest<HTMLElement>('.side-body');
    if (!section || !body) return;
    // Font loading and a resized pane can change the tail after the text's render has finished.
    const sizes = new ResizeObserver(() => {
      if (selected() === undefined && !loaded.loading && read()) body.scrollTop = body.scrollHeight;
    });
    sizes.observe(section);
    sizes.observe(body);
    onCleanup(() => sizes.disconnect());
  });
  // Transforming this long section would make it the floating Latest button's containing block.
  return <section ref={section} data-motion="none" aria-label={t('agent.history')}
    onWheel={(event) => { if (event.deltaY < 0) select(page()); }}
    onPointerDown={(event) => { if (!(event.target as Element).closest('button')) select(page()); }}
    onKeyDown={(event) => { if (['ArrowUp', 'PageUp', 'Home'].includes(event.key)) select(page()); }}>
    <Show when={count() > WINDOW}>
      <nav class="agent-pages" aria-label={t('agent.history')}>
        <button type="button" class="btn" data-history="older" disabled={start() === 0 || loaded.loading} onClick={() => select(start() - 1)}>{t('agent.history.older')}</button>
        <span class="side-meta">{t('agent.history.page', { first: start() + 1, last: page() + 1, total: count() })}</span>
        <button type="button" class="btn" data-history="newer" disabled={page() >= count() - 1 || loaded.loading} onClick={() => select(Math.min(count() - 1, page() + WINDOW))}>{t('agent.history.newer')}</button>
        <Show when={selected() !== undefined}><button type="button" class="btn" data-history="latest" onClick={() => select(undefined)}>{t('agent.history.latest')}</button></Show>
      </nav>
    </Show>
    <Show when={read()?.error}>
      <p class="bad" role="alert">{fromEngine(read()?.error ?? '')}</p>
      <button type="button" class="btn" data-history="retry" onClick={() => void refetch()}>{t('agent.history.retry')}</button>
      {/* Its answer is kept with the reply, so it shows even when the steps before it cannot be read. */}
      <Show when={props.step.report}><Report text={props.step.report} /></Show>
    </Show>
    <Show when={loaded.loading && !entries().length}><p class="side-meta" role="status">{t('feedback.openingConversation')}</p></Show>
    <div aria-busy={loaded.loading}>
      <For each={entries()}>{(entry) => entry.kind === 'tool' ? (
        <Show when={props.step.tools.some((tool) => tool.id === entry.tool)}><div class="tools"><StepChip id={entry.tool!} tools={() => props.step.tools} handed={props.step.handed} /></div></Show>
      ) : entry.kind === 'result' ? (
        <Show when={entry.tool === props.step.call.id} fallback={<Printed text={entry.text} />}>
          <Show when={agentReport(entry.text, props.step.call.interrupted)}>{(text) => <Report text={text()} />}</Show>
        </Show>
      ) : (
        <Written class="side-said" text={entry.text} />
      )}</For>
    </div>
    <ToEnd thread={() => section?.closest<HTMLElement>('.side-body') ?? undefined} onGo={() => select(undefined)} />
  </section>;
}

export function AgentChat(props: {
  step: AgentStep;
  streaming: boolean;
  helpable?: boolean;
  onBack: () => void;
  onTell?: (text: string) => void;
  onClose: () => void;
  /** The subagent fills the stage as a full thread; `onWide` swaps between that and the column. */
  wide?: boolean;
  onWide?: () => void;
}) {
  const state = () => agentState(props.step, props.streaming);
  const title = () => props.step.title || t('agent.untitled');
  const working = () => ['running', 'waiting', 'waitingLead', 'stuck'].includes(state());
  // What the subagent wrote between its steps comes from the engine while this view is open (the reply's own updates carry only
  // how much there is), and again whenever that changes.
  const [loaded] = createResource(
    () => {
      const open = opened();
      const size = props.step.call.wordsChars;
      // A string, so an update that adds no words (the call object is new on every update) does not read them again.
      return open && size && !props.step.call.transcript?.pages ? JSON.stringify([open.conversationId, props.step.call.id, size]) : undefined;
    },
    (key) => {
      const [id, call] = JSON.parse(key) as [string, string, number];
      return api.childWords(id, call).then((words) => ({ call, words }), () => ({ call, words: [] as ChildWords[] }));
    },
  );
  // The subagent's steps in runs, with its own words between the runs (the engine counts `at` over the steps it ran itself), so
  // the words are drawn outside the steps' chip rules. Keys, so a line the person opened stays open while more words and steps
  // arrive. The last words give way to the report only when the report starts with them; otherwise they say what it does not.
  const parts = createMemo<Part[]>(
    () => {
      const got = loaded.latest;
      const words = got?.call === props.step.call.id ? got.words : [];
      const report = props.step.report.trim();
      const out: Part[] = [];
      let run: string[] = [];
      let steps = 0;
      const flush = () => {
        if (run.length) out.push({ key: `s${run[0]}`, ids: run });
        run = [];
      };
      const said = (at: number, last = false) => {
        const found = words.find((w) => w.at === at);
        if (!found || (last && report && report.startsWith(found.text.trim()))) return;
        flush();
        out.push({ key: `w${at}`, text: found.text });
      };
      for (const tool of props.step.tools) {
        if (tool.parent === props.step.call.id) said(steps++);
        run.push(tool.id);
      }
      said(steps, true);
      flush();
      // Where the engine stopped keeping words: right after the last it kept.
      if (props.step.call.wordsCut) out.splice(out.findLastIndex((part) => part.text !== undefined) + 1, 0, { key: 'cut' });
      return out;
    },
    [],
    { equals: (a, b) => a.length === b.length && a.every((part, i) => part.key === b[i]!.key && part.text === b[i]!.text && sameIds(part.ids, b[i]!.ids)) },
  );
  const keys = createMemo(() => parts().map((part) => part.key), [], { equals: (a, b) => a.length === b.length && a.every((key, i) => key === b[i]) });
  const start = (text: string) => (props.onTell ? props.onTell(text) : startMessage(text));
  return (
    <>
      <div class="rc-head side-head">
        <button class="iconbtn back" aria-label={props.step.parent?.title || t('agent.back')} title={props.step.parent?.title || t('agent.back')} onClick={() => {
          const open = openedAgent();
          if (props.step.parent && open) showAgent({ ...open, callId: props.step.parent.id });
          else props.onBack();
        }}>
          <Icon name="left" />
        </button>
        <h2 id="running-title" class="display" title={title()}>
          {title()}
        </h2>
        <Show when={props.onWide}>
          <button class="iconbtn agent-wide" aria-label={t(props.wide ? 'agent.narrow' : 'agent.widen')} title={t(props.wide ? 'agent.narrow' : 'agent.widen')} onClick={() => props.onWide!()}>
            <Icon name={props.wide ? 'shrink' : 'expand'} />
          </button>
        </Show>
        <button class="iconbtn pane-close" aria-label={t('run.close')} title={t('run.close')} onClick={() => props.onClose()}>
          <Icon name="close" />
        </button>
      </div>
      <div class="rc-body side-body" data-state={state()} ref={animateList}>
        <Show when={props.step.parent}>{(parent) => <p class="side-meta agent-parent">{parent().title || t('agent.untitled')} › {title()}</p>}</Show>
        <p class="side-meta">{agentMeta(props.step, props.streaming)}</p>
        <Show when={props.step.review}>{(round) => <Round step={props.step} round={round()} />}</Show>
        <Show when={!props.step.reviewer && props.step.named && props.step.named !== props.step.title}>
          <p class="side-meta">{t('agent.named', { title: props.step.named })}</p>
        </Show>
        <Show when={state() === 'stuck' && props.step.call.sign}>
          {(sign) => (
            <>
              <p class="agent-why" role="status">
                {t(`agent.stuck.${sign() as 'repeat' | 'failing' | 'silent'}`)}
              </p>
              <p class="note agent-hint">{t('agent.stuck.hint')}</p>
            </>
          )}
        </Show>
        <Show when={props.step.brief}>
          <Show when={props.step.brief.length > SHORT_BRIEF} fallback={
            <section class="side-brief" aria-label={t('agent.brief')}>
              <h3>{t('agent.brief')}</h3>
              <div class="you" onClick={openLinks}><Markdown text={props.step.brief} /></div>
            </section>}>
            <details class="disclosure side-brief"><summary>{t('agent.brief')}</summary><div class="you" onClick={openLinks}><Markdown text={props.step.brief} /></div></details>
          </Show>
        </Show>
        <Show when={props.step.call.transcript?.failed}><p class="bad" role="alert">{t('agent.history.incomplete')}</p></Show>
        <Show when={props.step.call.transcript?.pages && props.step.call.id} keyed fallback={<For each={keys()}>
          {(key) => {
            const part = () => parts().find((p) => p.key === key);
            const ids = createMemo(() => part()?.ids ?? [], [], { equals: sameIds });
            return key === 'cut' ? (
              <p class="side-meta side-cut">{t('agent.words.cut')}</p>
            ) : key[0] === 'w' ? (
              <div class="md side-said" onClick={openLinks}>
                <Markdown text={part()?.text ?? ''} />
              </div>
            ) : (
              <div class="tools" aria-label={t('agent.steps')} ref={animateList}>
                <For each={ids()}>{(id) => <StepChip id={id} tools={() => props.step.tools} handed={props.step.handed} />}</For>
              </div>
            );
          }}
        </For>}>{(_callId) => <Transcript step={props.step} />}</Show>
        {/* The call is a new object at every update, and these lists only grow: a line stays where it is. */}
        <Index each={props.step.call.team?.messages}>
          {(message) => <p class="side-meta">{message().from === 'lead' ? t('agent.team.lead') : message().from === 'engine' ? t('agent.team.engine') : message().fromName} → {message().to === 'lead' ? t('agent.team.lead') : message().toName}: {message().kind === 'noAnswer' ? t('agent.team.noAnswer') : message().text}</p>}
        </Index>
        <Show when={props.step.call.told?.length}>
          <Told told={props.step.call.told!} />
        </Show>
        <Show when={props.step.call.facts}>{(facts) => <Facts facts={facts()} />}</Show>
        <Show when={props.step.call.name !== 'Review' && !props.step.call.transcript?.pages && props.step.report}>
          <Report text={props.step.report} />
        </Show>
        <Show when={working() && props.step.helper && props.step.call.id} keyed>
          {(callId) => <HelperBox callId={callId} />}
        </Show>
        <Show when={working() && !props.step.helper && props.step.call.name !== 'Review'}>
          <div class="side-tell">
            <p>{t('agent.side.note')}</p>
            <button type="button" class="btn" onClick={() => {
              const open = openedAgent();
              if (open) aimAt(open.conversationId, props.step);
              start('');
            }}>
              {t('agent.tell')}
            </button>
          </div>
        </Show>
        <Show when={props.step.call.name !== 'Review' && !working() && state() !== 'background' && props.helpable}>
          <div class="side-tell">
            <p>{t('agent.continue.note')}</p>
            <button type="button" class="btn" onClick={() => start(t('agent.continueAbout', { title: title() }))}>
              {t('agent.continue')}
            </button>
          </div>
        </Show>
      </div>
    </>
  );
}
