import { FaberActs } from './FaberAct.tsx';
import { createEffect, createMemo, createResource, createSignal, For, Index, Match, on, onCleanup, Show, Switch, useContext, untrack, type Accessor, type JSX } from 'solid-js';
import {
  api,
  errorText,
  type Choice,
  type FaberAct,
  type Message,
  type Plan,
  type QueuedTurn,
  type RewindRedoInfo,
  type ToolUse,
  type Summary,
  type RunningItem,
  type VendorUsage,
  type VersionAt,
  type Versions,
} from './api.ts';
import { Asks, Parkeds } from './Ask.tsx';
import { copyItem, openBesideItem, openMenu } from './contextmenu.ts';
import { SentList } from './Sent.tsx';
import { keep, kept, recoverQueuedDraft, release, useDraft } from './unsent.ts';
import { Kept } from './controls.tsx';
import { Icon, VendorMark } from './Glyphs.tsx';
import { boxAt } from './box.ts';
import { readCommand, type CommandKind } from './commands.ts';
import { ActorMark, StateGlyph, ToolGlyph, stateKind, toolKind, type ToolKind } from './icons/kinds.tsx';
import { ResultParts } from './Parts.tsx';
import { pictureItems } from './Viewer.tsx';
import { QuotaCard } from './QuotaCard.tsx';
import { SignInCard } from './SignInCard.tsx';
import { StallNote } from './StallNote.tsx';
import { ResultsNote } from './Results.tsx';
import { conversationCost } from './results.ts';
import { ChecksLine, DetailsLine, FollowLine, showDetails } from './Details.tsx';
import { closingBlocker, ReplyChecks, ReplyWait } from './ReplyCards.tsx';
import { PlanList, PlanNotice, WrapUpBox } from './Plan.tsx';
import { LessonUnder, useLearn } from './Lesson.tsx';
import { PlanMap, type PlanComparison } from './PlanMap.tsx';
import { McpApp } from './McpApp.tsx';
import { Asking, ShowViewPlace, Views } from './ShowView.tsx';
import { foldViews, sameViews, viewTitles, withoutOldViews } from './view-places.ts';
import { PlanBeforeAfter } from './PlanBeforeAfter.tsx';
import { Rewind } from './Rewind.tsx';
import { AnswerChanges } from './AnswerChanges.tsx';
import { AnswersCard, answeredIn, folded, RunBlock, runsOf, type Answered } from './Run.tsx';
import { copyAnswer, inlineMediaPaths, linkedPages, pageAddress, openLinks, pressImage } from './markdown.tsx';
import { PieceReply } from './VisualPiece.tsx';
import { VisualFiles } from './VisualAnswer.tsx';
import type { VisualAnswer } from './api.ts';
import { agentActivity, agentParts, ChangedLines, Delta, openedAgent, SourceList, showAgent, startMessage, talkAbout } from './AgentChat.tsx';
import { untilReset } from './Sidebar.tsx';
import { AnswerPictures, answerPicturesOf, BeforeAfter } from './BeforeAfter.tsx';
import { appsOf, AwayPage, awaySites, SiteCard, sitesOf, stepsOf } from './Site.tsx';
import { Quote } from './Floating.tsx';
import { Strip } from './Thumbs.tsx';
import { localMedia, mediaSession, ReplyGallery, ReplyMedia, ReplyMediaContext, type MediaRef } from './Media.tsx';
import { replyAddress, replyHostBlocked, type ReplyWebOptions } from './ReplyWebMedia.tsx';
import { canSpeak, speaking, stopSpeech, toggleSpeech } from './speech.ts';
import { catalogName, bytes, compact, duration, failureText, fromEngine, lang, money, t } from './i18n.ts';
import { attempt } from './refused.ts';
import { localWaitLine } from './local-model.ts';
import { prettyModel, vendorName, type Option } from './models.ts';
import { animateList, keepForExit, sentMessage } from './motion.ts';
import { rowKey } from './optimistic.ts';
import { windowHidden } from './appearance.ts';
import { elapsed, waitNeedsAttention, waitOnly, waitWords, warmLeft } from './running.ts';
import { statusOf } from './livework.ts';
import { agePending, ageNow, footText, saysWork, tickWhile } from './foot.ts';
import { quotaPending } from './QuotaCard.tsx';
import { teamCounts } from './team.ts';
import { stopping, stopRun } from './stopping.ts';
import { StopAsk } from './Composer.tsx';
import { ToolsLine } from './ToolsLine.tsx';
import { skillsNamed } from '../src/shared/skill_use.ts';
import { agentResult, agentState, agentWord, agentSteps, commandOf, changeOf, filesOf, helpersAtWork, isAgentCall, isProgressCall, middle, nameOf, REVIEW_TARGET, reviewStop, sameTools, sourcesOf, stepsSummary, testsPassed, thinkingParts, toolLine, toolRow, type AgentStep } from './worklog.ts';
import { keepParts, timeline, type Item, type Part } from './timeline.ts';
import { Team } from './Team.tsx';

/** A move whose first AI is not known, or is the one that answered, names only where it went on. */
const MOVED_SAME: Record<string, string> = {
  'reason.moved.full': 'reason.moved.same.full',
  'reason.moved.summary': 'reason.moved.same.summary',
  'reason.moved.recent': 'reason.moved.same.recent',
};
/** The line for Faber's own message: reports merged into one turn read in the plural. */
const wakeKey = (wake: { why: string; ids?: string[] }) => wake.why === 'wake.childDone' && wake.ids?.length ? 'wake.childrenDone' : wake.why;
// A file the answer created in the chat workspace can be shown and saved.
function FileCard(props: { conversationId: string; file: { path: string; size: number }; inline: boolean }) {
  const preview = () => props.inline ? undefined : localMedia(props.file.path);
  return (
    <div class="file">
      <Show when={preview()}>{(media) => <ReplyMedia media={media()} />}</Show>
      <div>
        <span>{props.file.path}</span>
        <small>{bytes(props.file.size)}</small>
        <button class="btn" onClick={() => attempt(() => api.saveFile(props.conversationId, props.file.path))}>
          {t('files.save')}
        </button>
        <button class="btn" onClick={() => attempt(() => api.showFile(props.conversationId, props.file.path))}>
          {t('files.show')}
        </button>
      </div>
    </div>
  );
}

// What an answer cost at API prices, small: the visible number is the cost, and the tooltip holds the rest (what it counted and,
// on the latest answer, how long the prompt cache stays warm).
// A turn whose meters came back partly empty shows "≈" before the number; the reason is in the tooltip, never a line of its own.
// With no number at all, the mark stays alone, so the reason is still one hover away.
const costOf = (m: Message) => (m.costUsd ? `${m.incomplete ? '≈' : ''}${money(m.costUsd, m.costUsd < 0.01 ? 4 : 2)}` : m.incomplete ? '≈' : '');
function costTitle(m: Message, warm: string, conversation?: string): string {
  const parts = m.costUsd ? [t('answer.cost', { cost: money(m.costUsd, 4) })] : [];
  if (conversation) parts.push(conversation);
  if (m.inputTokens) parts.push(t('answer.tokens', { input: compact(m.inputTokens), output: compact(m.outputTokens ?? 0) }));
  if (warm) parts.push(warm);
  if (m.incomplete) parts.push(t('answer.meterIncomplete'));
  return parts.join(' · ');
}

// Copy under a message. The icon turns into a check for a moment once the words are on the clipboard: one timer, started by the click.
function CopyButton(props: { copy: () => Promise<void> }) {
  const [copied, setCopied] = createSignal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(timer));
  const copy = () =>
    void Promise.resolve(props.copy()).then(
      () => {
        setCopied(true);
        clearTimeout(timer);
        timer = setTimeout(() => setCopied(false), 1200);
      },
      () => {},
    );
  const label = () => t(copied() ? 'answer.copied' : 'answer.copy');
  return (
    <button type="button" class="iconbtn" title={label()} aria-label={label()} onClick={copy}>
      <span class="swap" classList={{ done: copied() }}>
        <Icon name="copy" small />
        <Icon name="check" small />
      </span>
      <span class="sr-only" role="status">{copied() ? t('answer.copied') : ''}</span>
    </button>
  );
}

// When a message was sent (the short time; the whole date is the tooltip) and, on an answer, how long it took. Old replies carry
// no duration, and then the time stands alone.
let whenFormats: { language: string; zone: string; date: Intl.DateTimeFormat; time: Intl.DateTimeFormat } | undefined;
let whenZone: string | undefined;
function whenAt(at: number) {
  const language = lang();
  // A page shares one zone lookup; the next task still sees a system time-zone change.
  if (whenZone === undefined) {
    whenZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    queueMicrotask(() => { whenZone = undefined; });
  }
  const zone = whenZone;
  if (whenFormats?.language !== language || whenFormats.zone !== zone) {
    whenFormats = { language, zone,
      date: new Intl.DateTimeFormat(language, { dateStyle: 'full', timeStyle: 'medium', timeZone: zone }),
      time: new Intl.DateTimeFormat(language, { hour: 'numeric', minute: '2-digit', timeZone: zone }) };
  }
  const value = new Date(at);
  return { iso: value.toISOString(), date: whenFormats.date.format(value), time: whenFormats.time.format(value) };
}
/** The time a message was sent and how long it took. `said`: the line beside it already says how long, so only the tooltip does. */
function When(props: { at: number; took?: number; said?: boolean }) {
  const took = () => (props.took && props.took >= 500 ? duration(Math.max(1, Math.round(props.took / 1000))) : '');
  const sent = createMemo(() => props.at > 0 ? whenAt(props.at) : undefined);
  return (
    <Show when={props.at > 0}>
      <span class="when num" title={took() ? `${sent()!.date} · ${t('answer.took', { time: took() })}` : sent()!.date}>
        <time datetime={sent()!.iso}>{sent()!.time}</time>
        <Show when={!props.said && took()}>
          <span class="took"> · {took()}</span>
        </Show>
      </span>
    </Show>
  );
}

// Keep going's stop line (engine STOP) is a signal for Faber, never words: the engine takes it out when the turn ends, and until
// then it is blanked where the engine would cut it (a line of its own with any marks around it, the end of the text, and while
// the reply streams a last line that is still arriving as one). Spaces of the same length keep every place the engine marked in
// the text (activity_end, text_breaks) where it was.
const STOP = '[keep going: stop]';
const STOP_LINE = /^[ \t\x60*_"'.]*\[keep going: stop\][ \t\x60*_"'.]*\r?$/gim;
const STOP_END = /\[keep going: stop\][\s\x60*_"'.]*$/i;
const blank = (s: string) => ' '.repeat(s.length);
function hideStop(text: string, streaming: boolean): string {
  if (!text.includes('[')) return text;
  const out = text.replace(STOP_LINE, blank).replace(STOP_END, blank);
  if (!streaming) return out;
  const last = out.slice(out.lastIndexOf('\n') + 1);
  const bare = last.trim().replace(/^[\x60*_"'.]+/, '').trim().toLowerCase();
  return bare.length > 1 && STOP.startsWith(bare) ? out.slice(0, out.length - last.length) + blank(last) : out;
}

/** Starts the box with a request Faber wrote, a blank line apart from a draft already there, and only once. The person
 * reads it and sends it. */
function startWith(ask: string) {
  const draft = boxAt(document.activeElement)?.value ?? '';
  startMessage(draft.startsWith(ask) || !draft.trim() ? ask : `${ask}\n\n`);
}

/** Look around: the request, and the places Faber found when it found some. */
function lookAround(look: NonNullable<Message['look']>) {
  const places = look.places ?? [];
  startWith(places.length ? `${t('look.ask')} ${t('look.askPlaces', { places: places.join(', ') })}` : t('look.ask'));
}

/** Why "Look around" is offered and what it does, with how many places Faber found. */
function lookTitle(look: NonNullable<Message['look']>): string {
  const n = look.places?.length ?? 0;
  const why = fromEngine(look.reason, { n });
  return look.reason === 'look.fixed' && n ? `${why} ${t('look.found', { n })}` : why;
}

// The picker names Claude models by alias ("opus"), so the full id of the next rung is matched to its entry.
function rung(nudge: NonNullable<Message['nudge']>, options: Option[]): Choice {
  const entry = options.find((o) => o.choice.vendor === nudge.vendor && (o.choice.model === nudge.model || o.choice.model === nudge.model.split('-')[1]));
  return { ...(entry?.choice ?? { vendor: nudge.vendor, model: nudge.model }), effort: nudge.effort };
}

// A subagent the agent handed part of the work to (R161): one quiet row in the reply with what it was asked and whether it
// is still working; opened, what it ran and the report it gave back. Never a board: the agent decides, this only shows it.
// One that seems stuck turns amber with what the engine saw and two ways in (R161 step 6); one waiting on the person's
// answer says so, and the card below the rows is that answer.
function AgentRow(props: { step: Accessor<AgentStep>; streaming: boolean; conversationId: string; messageId: string; vendor?: 'claude' | 'codex' }) {
  const step = () => props.step();
  const state = () => agentState(step(), props.streaming);
  const checked = () => state() === 'done' && !!step().call.facts?.checks && !step().call.facts?.failed;
  // A helper from the other AI is run by that AI; a subagent by the reply's own.
  const vendor = () => (step().helper ? step().vendor ?? (props.vendor === 'claude' ? 'codex' : props.vendor ? 'claude' : undefined) : props.vendor);
  const open = () => showAgent({ conversationId: props.conversationId, messageId: props.messageId, callId: step().call.id });
  const shown = () => {
    const agent = openedAgent();
    return agent?.conversationId === props.conversationId && agent.callId === step().call.id;
  };
  return (
    <div class="agent-item" role="listitem" data-parent={step().parent?.id}>
      {/* One row of the table (board 4-12): who runs it, what it is doing now or what it found, and where it stands. Its kind,
          model, step count and time are in the row's title and in its view. */}
      <button type="button" class="agent" data-state={state()} title={[step().parent ? `${step().parent!.title} › ${step().title}` : '', step().model ? prettyModel(step().model) : '', ...agentParts(step(), props.streaming)].filter(Boolean).join(' · ')} aria-controls="running" aria-current={shown() ? 'true' : undefined} onClick={open}>
        <span class="agent-mark" aria-hidden="true">
          <Show when={vendor()} fallback={<StateGlyph state={state() === 'done' && !checked() ? 'ended' : stateKind(state())} small />}>{(who) => <ActorMark actor={who()} />}</Show>
        </span>
        {/* Its name, then who it is, what it was called for and, when the name is only a number, the words the AI gave it. */}
        <span class="agent-name"><b>{step().title || t('agent.untitled')}</b><span class="agent-ai">{[vendor() && step().call.name !== 'Review' ? vendorName(vendor()!) : '', step().why, !step().reviewer && step().named && step().named !== step().title ? t('agent.said', { title: step().named }) : ''].filter(Boolean).join(' · ')}</span></span>
        <Show when={agentActivity(step(), props.streaming) || (state() === 'done' ? agentResult(step()) : step().call.name === 'Review' && state() === 'running' ? t('review.reading') : '')}>{(now) => <span class="agent-now">{now()}</span>}</Show>
        {/* Where it stands: a dot while it runs, a ring in the background, and "ready" only once its checks passed. */}
        <span class="agent-meta">
          <Show when={checked()} fallback={<>
            <Show when={state() !== 'done'}><StateGlyph state={stateKind(state())} small /></Show>
            {state() === 'running' ? t('agent.row.running') : t(agentWord(step(), props.streaming))}
          </>}><Icon name="check" small />{t('agent.row.ready')}</Show>
        </span>
      </button>
      <Show when={state() === 'stuck' && step().call.sign}>
        {(sign) => (
          <div class="agent-stuck" role="status">
            <span class="agent-why">{t(`agent.stuck.${sign() as 'repeat' | 'failing' | 'silent'}`)}</span>
            <span class="note agent-hint">{t('agent.stuck.hint')}</span>
            <button type="button" class="btn" onClick={open}>{t('agent.look')}</button>
            <button type="button" class="btn" onClick={() => talkAbout(props.conversationId, step())}>{t('agent.tell')}</button>
          </div>
        )}
      </Show>
    </div>
  );
}

/** Lines of a step's output shown once it is opened; the rest is counted. */
const OUTPUT_LINES = 30;

/** Where a step is: at work, ended well, failed, refused or cut with its reply. */
function stepState(tool: ToolUse, working: boolean): 'running' | 'done' | 'failed' | 'declined' | 'stopped' {
  if (tool.ok === undefined) return working && !tool.interrupted ? 'running' : 'stopped';
  if (tool.declined) return 'declined';
  return tool.ok ? 'done' : 'failed';
}

/** The conversation a step started, read from Faber's own answer to the call: the conversation tool's last line, or the
 * command line's `conversation_started` marker. */
function startedChild(tool: ToolUse): string | undefined {
  const action = (tool.input as { action?: string } | undefined)?.action;
  if (tool.ok !== true || !tool.output) return undefined;
  const conversation = tool.name === 'Conversation' && (!action || action === 'start');
  const command = ['Bash', 'PowerShell', 'commandExecution'].includes(tool.name);
  if (!conversation && !command) return undefined;
  // A reply reads this for each of its steps whenever it changes: most commands start nothing, and one scan says so.
  if (command && !tool.output.includes('"conversation_started"')) return undefined;
  try {
    if (conversation) return (JSON.parse(tool.output.trimEnd().split('\n').at(-1) ?? '') as { childId?: string }).childId;
    for (const line of tool.output.split('\n').reverse()) {
      if (!/^\{"(?:childId":"[A-Za-z0-9_-]+","event":"conversation_started|event":"conversation_started","childId":"[A-Za-z0-9_-]+)"\}\r?$/.test(line)) continue;
      return (JSON.parse(line) as { childId: string }).childId;
    }
    return undefined;
  } catch { return undefined; }
}

/** The line over a run of helpers: how many are at work and how each of the others ended. */
const agentTally = (c: ReturnType<typeof teamCounts>) => [c.working && t('agents.running', { n: c.working }), c.done && t('agents.ready', { n: c.done }),
  c.stopped && t('agents.stopped', { n: c.stopped }), c.failed && t('agents.failed', { n: c.failed })].filter(Boolean).join(' · ');

/** Where a conversation this one started stands, in the words of its card. */
function childStateOf(child: Summary, running?: RunningItem) {
  return child.archived ? 'archived' : child.childState ?? (running?.state === 'needsYou' ? 'waiting' : running ? 'working' : 'done');
}

/** A conversation this one started: its title, who runs it and where it stands. A click opens it. */
export function ChildCard(props: { child: Summary; running?: RunningItem[]; onOpen: (c: Summary) => void }) {
  const child = () => props.child;
  const running = () => props.running?.find((r) => r.conversationId === child().id);
  const state = () => childStateOf(child(), running());
  const [failure, setFailure] = createSignal('');
  const stop = async () => {
    setFailure('');
    await stopRun(child().id).catch((error) => setFailure(failureText(error)));
  };
  return <div class="child-conversation-row">
    <button type="button" class="btn child-conversation" data-state={state()} onClick={() => props.onOpen(child())}>
      <b>{child().title}</b>
      <span classList={{ 'wait-attention': !child().archived && waitNeedsAttention(child().waitingOn) }}>{[running()?.vendor ? vendorName(running()!.vendor!) : child().childChoice?.vendor === 'auto' ? t('model.auto') : child().childChoice?.vendor ? vendorName(child().childChoice!.vendor as 'claude' | 'codex') : '', prettyModel(running()?.model ?? child().childChoice?.model), state() === 'waiting' && child().waitingOn && !child().waitingOn!.note?.trim() ? '' : t(`child.${state()}`), waitWords(child().waitingOn), running()?.now ?? child().childLine].filter(Boolean).join(' · ')}</span>
    </button>
    <Show when={!child().archived && ['working', 'waiting', 'stuck'].includes(state())}>
      <button type="button" class="btn child-stop" disabled={stopping(child().id)} aria-label={t(stopping(child().id) ? 'commands.stopping' : 'composer.stop') + ' ' + child().title} onClick={() => void stop()}>
        {t(stopping(child().id) ? 'commands.stopping' : 'composer.stop')}
      </button>
    </Show>
    <Show when={failure()}><span class="note err" role="alert">{failure()}</span></Show>
  </div>;
}

/** The drawing of a command that did what a tool of its own does: reading a file looks the same however the AI read it. */
const COMMAND_TOOL: Partial<Record<CommandKind, ToolKind>> = { read: 'read', search: 'search', list: 'search', edit: 'edit', web: 'web' };

/** One step the agent took, as a thin row: what it did ("Read", "Running" while it works), what it acted on, the lines it
 * changed. A click opens what it ran and what came back, and closes it again; nothing else moves. */
function Step(props: { conversationId: string; conversations?: Summary[]; running?: RunningItem[]; onOpenChild?: (c: Summary) => void; tool: Accessor<ToolUse>; working: boolean; long?: string; workingFolder?: string; preview?: boolean }) {
  const [open, setOpen] = createSignal(false);
  const childId = createMemo(() => startedChild(props.tool()));
  const child = createMemo(() => props.conversations?.find((c) => c.id === childId() && c.startedBy === props.conversationId));
  const state = () => stepState(props.tool(), props.working);
  const row = () => toolRow(props.tool(), state() !== 'running', props.workingFolder ?? '');
  const kind = createMemo(() => skillsNamed(props.tool()).length ? 'skill' : COMMAND_TOOL[readCommand(commandOf(props.tool()))?.kind ?? 'command'] ?? toolKind(nameOf(props.tool())));
  const fullDetail = () => commandOf(props.tool()) || toolRow(props.tool(), state() !== 'running').detail;
  const thumbnail = () => {
    const tool = props.tool();
    if (tool.ok !== true || !['Read', 'Write', 'Edit', 'MultiEdit', 'fileChange'].includes(tool.name)) return;
    const [path, second] = filesOf(tool);
    if (!path || second) return;
    const ref = localMedia(path, '', props.workingFolder);
    return ref?.kind === 'picture' ? ref : undefined;
  };
  const change = createMemo(() => changeOf(props.tool()));
  const output = createMemo(() => {
    const lines = (props.tool().output ?? '').replace(/\s+$/, '').split('\n');
    return { shown: lines.slice(0, OUTPUT_LINES).join('\n'), more: Math.max(0, lines.length - OUTPUT_LINES) };
  });
  return (
    <div class="step" data-state={state()} role="listitem">
      <button type="button" class="step-line" aria-expanded={open()} title={fullDetail() || undefined} onClick={() => setOpen((on) => !on)}>
        <span class="step-icon" aria-hidden="true">
          <Show when={state() === 'done'} fallback={<StateGlyph state={stateKind(state())} small />}><ToolGlyph kind={kind()} small /></Show>
        </span>
        <Show when={thumbnail()}>
          {(media) => <ReplyMedia media={media()} thumb />}
        </Show>
        <b>{row().label}</b>
        <Show when={row().detail}><i>{middle(row().detail)}</i></Show>
        <Show when={change()}>{(c) => <Delta change={c()} />}</Show>
        <Show when={state() === 'failed'}><em class="step-failed">{t('agent.failed')}</em></Show>
        <Show when={state() === 'running' && props.long}><span class="long" aria-hidden="true">· {props.long}</span></Show>
      </button>
      <Show when={child() && props.onOpenChild}>
        <ChildCard child={child()!} running={props.running} onOpen={props.onOpenChild!} />
      </Show>
      {/* The newest edit shows a few of its lines under its own row until the next step or words (R161 step 9). */}
      <Show when={props.preview && !open() && change()}>{(c) => <ChangedLines change={c()} />}</Show>
      <Show when={open()}>
        <div class="step-detail">
          <Show when={fullDetail()}><code class="step-what">{fullDetail()}</code></Show>
          <Show when={change()}>
            {(c) => <ChangedLines change={c()} shown={40} read />}
          </Show>
          <Show when={output().shown.trim() && !change()}>
            <pre class="step-out" aria-label={t('step.output')}>{output().shown}</pre>
            <Show when={output().more}><p class="note">{t('tool.moreLines', { n: output().more })}</p></Show>
          </Show>
          <Show when={props.tool().parts}>{(parts) => <ResultParts conversationId={props.conversationId} call={props.tool().id} parts={parts()} />}</Show>
        </div>
      </Show>
    </div>
  );
}

/** A piece of the agent's thinking, in its place: one quiet row with its first words; opened, all of it. While the agent
 * is still in it, the row reads "Thinking" with the line it is on now, in its own words. */
function Thought(props: { text: string; live: boolean }) {
  const [open, setOpen] = createSignal(false);
  const parts = createMemo(() => thinkingParts(props.text));
  const line = () => middle((props.live ? parts().at(-1) : parts()[0])?.text ?? '');
  return (
    <div class="step thought" data-state={props.live ? 'running' : 'done'} role="listitem">
      <button type="button" class="step-line" aria-expanded={open()} onClick={() => setOpen((on) => !on)}>
        <span class="step-icon" aria-hidden="true">
          <Show when={props.live} fallback={<ToolGlyph kind="thought" small />}><StateGlyph state="working" small /></Show>
        </span>
        <b>{t(props.live ? 'step.thinking' : 'step.thought')}</b>
        <Show when={line()}><i>{line()}</i></Show>
      </button>
      <Show when={open()}>
        <div class="step-detail thought-text">
          <For each={parts()}>{(part) => <p>{part.title ? <b>{part.text}</b> : part.text}</p>}</For>
        </div>
      </Show>
    </div>
  );
}

const OPEN_WHILE_WORKING = 20;

/** Steps and thinking that came together between two stretches of words. One is its own row; two or more fold into one
 * line that counts them ("Read 3 files · Ran 2 commands") and, while the agent is on them, says the step it is on now.
 * Opened, every row in order. The words before and after never fold. */
function Steps(props: { conversationId: string; conversations?: Summary[]; running?: RunningItem[]; onOpenChild?: (c: Summary) => void; items: Accessor<Item[]>; working: boolean; last: boolean; now: boolean; long?: string; workingFolder?: string; previewId?: string; took?: number; children?: JSX.Element }) {
  // While the reply works, the steps it is on now stay open, as board 4-12 draws them; the ones before its latest words fold
  // into their count, so what it said stays in sight. A click closes or opens a run for good. A run past OPEN_WHILE_WORKING
  // steps folds too: hundreds of live rows grew the app by 700 MB while a long reply streamed.
  const [opened, setOpen] = createSignal<boolean>();
  const live = () => props.working && (props.now || !!running());
  const open = () => opened() ?? (live() && props.items().length <= OPEN_WHILE_WORKING);
  const tools = createMemo(() => props.items().flatMap((item) => (item.kind === 'tool' ? [item.tool] : [])));
  const running = createMemo(() => (props.working ? tools().findLast((tool) => tool.ok === undefined && !tool.interrupted) : undefined));
  const thinkingNow = () => props.working && props.last && props.items().at(-1)?.kind === 'thought';
  const summary = createMemo(() => stepsSummary(tools(), !props.working) || (tools().length ? '' : t('step.thought')));
  const now = () => {
    const tool = running();
    if (tool) return toolLine(tool, props.workingFolder ?? '');
    if (!thinkingNow()) return '';
    const last = props.items().at(-1);
    const line = last?.kind === 'thought' ? middle(thinkingParts(last.text).at(-1)?.text ?? '') : '';
    return line ? `${t('step.thinking')} · ${line}` : t('step.thinking');
  };
  const failed = () => tools().filter((tool) => tool.ok === false && !tool.declined).length;
  // A finished run whose tests all passed says that first, and how long the work took (boards 4-11 and 4-12).
  const passed = createMemo(() => (running() || thinkingNow() ? undefined : testsPassed(tools())));
  const took = () => {
    if (!props.took) return '';
    const e = elapsed(0, props.took);
    return t('work.took', { time: t(e.key, { n: e.n }) });
  };
  const previewed = () => (props.previewId ? tools().find((tool) => tool.id === props.previewId) : undefined);
  // A row can be read once more after its place changed kind or went away (an Index slot outlives its item for a tick), so
  // each row keeps the last tool and words it saw instead of reading a stale slot.
  const item = (it: Accessor<Item | undefined>, i: number) => {
    let seenTool: ToolUse | undefined;
    let seenText = '';
    const tool = () => {
      const v = it();
      if (v?.kind === 'tool') seenTool = v.tool;
      return seenTool!;
    };
    const words = () => {
      const v = it();
      if (v?.kind === 'thought') seenText = v.text;
      return seenText;
    };
    return (
      <Show when={it()?.kind === 'tool'} fallback={<Thought text={words()} live={thinkingNow() && i === props.items().length - 1} />}>
        <Step conversationId={props.conversationId} conversations={props.conversations} running={props.running} onOpenChild={props.onOpenChild} tool={tool} working={props.working} workingFolder={props.workingFolder} preview={tool().id === props.previewId} long={tool().id === running()?.id ? props.long : undefined} />
      </Show>
    );
  };
  return (
    <Show when={props.items().length > 1} fallback={<div class="steps one" role="list">{item(() => props.items()[0]!, 0)}</div>}>
      <div class="steps" classList={{ working: live() }} data-state={running() || thinkingNow() ? 'running' : 'done'}>
        <button type="button" class="steps-head" aria-expanded={open()} onClick={() => setOpen(!open())}>
          <Show when={!live()} fallback={<>
            <b class="steps-title">{t('steps.title')}</b>
            <Show when={testsPassed(tools())}>{(n) => <span class="steps-tally"><Icon name="check" small />{t('steps.passed', { n: n() })}</span>}</Show>
            <Show when={!open() && now()}><span class="steps-now">{now()}</span></Show>
          </>}>
            <span class="step-icon" aria-hidden="true">
              <Show when={running() || thinkingNow()} fallback={<Icon name="layers" small />}><StateGlyph state="working" small /></Show>
            </span>
            <Show when={passed()} fallback={<b>{[summary(), now()].filter(Boolean).join(' · ')}</b>}>
              {(n) => <><b class="work-passed">{t('work.testsPassed', { n: n() })}</b><Show when={took()}><span class="work-took">{took()}</span></Show></>}
            </Show>
          </Show>
          <Show when={failed()}><span class="sr-only">, </span><em class="step-failed">{t('agent.facts.failed', { n: failed() })}</em></Show>
          <Show when={running() && props.long}><span class="long" aria-hidden="true">· {props.long}</span></Show>
          <Show when={!live()}><span class="steps-disclosure">{t('answer.steps')}<Icon name={open() ? 'fold' : 'down'} small /></span></Show>
        </button>
        <Show when={!open() && previewed()}>{(tool) => <Show when={changeOf(tool())}>{(c) => <ChangedLines change={c()} />}</Show>}</Show>
        <Show when={open()}>
          {/* A step the person opened keeps its run open when the reply moves on. */}
          <div class="steps-list" role="list" onClick={() => setOpen(true)}>
            <Index each={props.items()}>{(it, i) => item(it, i)}</Index>
          </div>
          {props.children}
        </Show>
      </div>
    </Show>
  );
}

type OnBranch =(messageId: string, text: string, choice?: Choice) => void;

interface Shared {
  waitingOn?: Summary['waitingOn'];
  conversations?: Summary[];
  running?: RunningItem[];
  onOpenChild?: (c: Summary) => void;
  workingFolder?: string;
  replyWeb?: ReplyWebOptions;
  endState?: import('./api.ts').RunStateName;
  pieceRevision?: number;
  visuals?: VisualAnswer[];
  conversationId: string;
  area?: 'chat' | 'project';
  options: Option[];
  /** What the composer has chosen now: the model a retry goes to. */
  choice?: Choice;
  onBranch: OnBranch;
  /** "Branch from here" on an answer: a new conversation with every message up to it. */
  onBranchHere?: (messageId: string) => void;
  onContinueSummary?: (messageId: string) => void;
  onDeliveries?: (request: string) => void;
  /** The messages with other versions, and opening one (the message keeps its place there). */
  versions?: Versions[];
  onVersion?: (to: VersionAt, messageIndex: number, by: number) => void;
  usage?: VendorUsage[];
  background?: import('./api.ts').BackgroundCommand[];
  /** The agent's plan for the request, drawn under the newest reply (task 017). */
  plan?: Plan;
  onPlanComparison?: (comparison: PlanComparison, opener: HTMLButtonElement) => void;
  /** A button of a closing box: its words go as the person's message. */
  onReply?: (text: string) => void;
  /** In a side conversation: an answer's words go to the box of the conversation it sits beside. */
  onTell?: (text: string) => void;
  /** A send of this conversation is in flight: the reply buttons wait. */
  sending?: boolean;
  onWriteWaitMessage?: () => void;
  /** Continuing a cut reply asks for more, as sending does: the view goes along with it. */
  onFollow?: () => void;
  onActChange?: (target: NonNullable<import('./api.ts').FaberAct['change']>) => void;
  conversationNames?: Record<string, string>;
  /** Opens another conversation, as its sidebar row does: a plan step's link (task 040). */
  onOpenConversation?: (id: string) => void;
}

/** One of Faber's own facts, drawn where the agent called `show_view` with `source`: read from the conversation as it
 * stands now, never from what the AI typed. */
function SourceView(props: {
  source: string; conversationId: string; messageId: string; messages: Message[]; plan?: Plan; requestAt: number; running: boolean; now?: string;
  names?: Record<string, string>; onOpen?: (id: string) => void; onCompare?: (comparison: PlanComparison, opener: HTMLButtonElement) => void;
  conversations?: Summary[]; live?: RunningItem[]; onOpenChild?: (c: Summary) => void;
}) {
  const nothing = () => <p class="show-view-line">{t('view.empty')}</p>;
  const team = createMemo(() => {
    const reply = props.messages.findLast((m) => m.tools?.some((tool) => tool.name === 'Helper' && !tool.parent));
    if (!reply) return undefined;
    const members = agentSteps(reply.tools ?? [], reply.vendor ? vendorName(reply.vendor === 'claude' ? 'codex' : 'claude') : '', undefined, reply.review?.rounds, reply.acts)
      .filter((step) => step.helper);
    return { reply, members };
  });
  const children = () => (props.conversations ?? []).filter((c) => c.startedBy === props.conversationId);
  const asked = () => props.messages.findLast((m) => m.role === 'user' && m.rewind);
  const checked = () => props.messages.findLast((m) => m.replyChecks?.length || m.checks);
  const pictured = useContext(AnswerPictures);
  const paired = () => {
    const has = (id: string) => pictured()?.[id]?.some((page) => page.before && page.after);
    return has(props.messageId) ? props.messageId : props.messages.findLast((m) => has(m.id))?.id;
  };
  return <Switch>
    <Match when={props.source === 'plan'}>
      <Show when={props.plan?.steps.length || props.plan?.parts?.length ? props.plan : undefined} fallback={nothing()}>{(plan) => <>
        <Show when={plan().parts?.length}>
          <PlanNotice plan={plan()} />
          <PlanMap conversationId={props.conversationId} plan={plan()} requestAt={props.requestAt} running={props.running} onCompare={props.onCompare} />
        </Show>
        <Show when={plan().steps.length}>
          <PlanList plan={plan().parts?.length ? { ...plan(), raisedBecause: undefined } : plan()} now={props.now} names={props.names} onOpen={props.onOpen} />
        </Show>
      </>}</Show>
    </Match>
    <Match when={props.source === 'team'}>
      <Show when={team()?.members.length || children().length} fallback={nothing()}>
        <Show when={team()?.members.length ? team() : undefined}>{(run) =>
          <Team members={run().members} streaming={run().reply.status === 'streaming'} lead={run().reply.vendor} leadModel={run().reply.model} conversationId={props.conversationId} messageId={run().reply.id} />
        }</Show>
        <Show when={props.onOpenChild}>
          <div class="team-started" role="group" aria-label={t('team.conversations')}>
            <For each={children().map((c) => c.id)}>{(id) => <Show when={children().find((c) => c.id === id)}>{(child) => <ChildCard child={child()} running={props.live} onOpen={props.onOpenChild!} />}</Show>}</For>
          </div>
        </Show>
      </Show>
    </Match>
    <Match when={props.source === 'changes'}>
      <Show when={asked()?.rewind ? asked() : undefined} fallback={nothing()}>{(prompt) =>
        <AnswerChanges conversationId={props.conversationId} messageId={prompt().id} point={prompt().rewind!} edited />
      }</Show>
    </Match>
    <Match when={props.source === 'checks'}>
      <Show when={checked()} fallback={nothing()}>{(reply) =>
        <Show when={reply().checks} fallback={<ReplyChecks results={reply().replyChecks!} />}>{(checks) => <ChecksLine c={checks()} />}</Show>
      }</Show>
    </Match>
    <Match when={props.source === 'before_after'}>
      <Show when={paired()} fallback={nothing()}>{(id) => <BeforeAfter conversationId={props.conversationId} messageId={id()} />}</Show>
    </Match>
  </Switch>;
}

function Answer(props: Shared & { m: Accessor<Message>; messages?: Message[]; prompt?: Message; reviewable?: boolean; last?: boolean; answered?: Answered[]; messageIndex?: number }) {
  // Older automatic messages without acts keep their loop mark in the reply header.
  const woke = () => props.prompt?.acts?.length || props.prompt?.wake?.why === 'wake.conclusion' ? undefined : props.prompt?.wake;
  const m = () => props.m();
  // While an answer streams the engine sends the whole message every 33 ms. Each memo below compares by value, so a tick that
  // changed only the tools never touches the text, and one that changed only the text never touches the tools.
  const text = createMemo(() => hideStop(m().text, m().status === 'streaming'));
  // An answer read aloud stops with its message: when the person opens another conversation, the voice does not go on.
  createEffect(() => {
    const id = m().id;
    onCleanup(() => stopSpeech(id));
  });
  const tools = createMemo(() => (m().tools ?? []).filter((tool) => !isProgressCall(tool)), [], { equals: sameTools });
  // A quiet note on the latest reply only (a later turn overtakes an older one): how long the CLI keeps its prompt cache warm,
  // shown in the cost's tooltip, hidden while unknown and once cold. One timer, and only while the note is shown.
  const [now, setNow] = createSignal(Date.now());
  createEffect(() => {
    const left = props.last ? warmLeft(m().cacheWarmUntil, Date.now()) : undefined;
    if (left === undefined) return;
    const timer = setTimeout(() => setNow(Date.now()), left + 50);
    onCleanup(() => clearTimeout(timer));
  });
  const warm = () => {
    const until = m().cacheWarmUntil;
    if (!props.last || warmLeft(until, Math.max(now(), Date.now())) === undefined) return '';
    return t('answer.cacheWarm', { time: new Date(until!).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) });
  };
  const streaming = () => m().status === 'streaming';
  // Streaming and not yet finished: the agent still writes or works. Once it said all it will say, the reply reads as done while the
  // CLI closes its turn (its Stop hooks, say), and more words after that would undo it.
  const working = () => streaming() && m().finishedAt === undefined;
  const [continuing, setContinuing] = createSignal(false);
  const [closedRefused, setClosedRefused] = createSignal('');
  const learn = useLearn(() => props.conversationId, () => m().id);
  // "Do it this way next time" (R607): a project's newest finished answer, until it has its lesson.
  const canLearn = () => !!props.last && props.area === 'project' && m().status === 'done' && !m().lesson;
  // The caret means words are arriving. It shows before the first word, and after that only while the text grew in the last
  // moment: never while the agent runs a step or thinks after writing (a reply on 2026-10-19 blinked for nine minutes while a
  // command waited, and looked finished and stuck at once). One timer, reset by each change of the text.
  const TYPING = 1_500;
  const [typing, setTyping] = createSignal(false);
  let typingTimer: ReturnType<typeof setTimeout> | undefined;
  createEffect(
    on(
      text,
      () => {
        clearTimeout(typingTimer);
        if (!working()) return setTyping(false);
        setTyping(true);
        typingTimer = setTimeout(() => setTyping(false), TYPING);
      },
    ),
  );
  onCleanup(() => clearTimeout(typingTimer));
  // The foot line says which of the two it is, how long the work took, and on the newest reply how long ago it last changed. One
  // timer, only for the newest reply, only while its age can change and the window is shown; a memo, so it is made again only
  // when that flips, never on the 33 ms ticks of the stream. It reads the ticking clock, so past a day the timer stops.
  tickWhile(createMemo(() => agePending(m(), !!props.last, ageNow())));
  // What the newest finished reply delivered and cost: ResultsNote reads it and hands it here, and the foot says it in its own
  // line. Kept per reply, so a previous reply's numbers never show under a new one while its own are still on the way.
  const [delivered, setDelivered] = createSignal<{ messageId: string; value: import('./api.ts').Results }>();
  const replyResults = () => { const d = delivered(); return d && d.messageId === m().id ? d.value : undefined; };
  const foot = () => footText(m(), !!props.last, ageNow(), props.last ? props.running?.find((r) => r.conversationId === props.conversationId) : undefined, props.last ? replyResults() : undefined, unconcluded());
  // The AI ended its last message without its closing block: the reply says so, and nothing under it claims it is done.
  const unconcluded = () => !!props.last && m().id === props.messages?.at(-1)?.id && props.endState === 'unconcluded';
  const waiting = () => m().permissions ?? [];
  const closingOpen = () => !!props.last && m().id === props.messages?.at(-1)?.id && !working() && !waiting().length;
  const editedFiles = () => tools().some((tool) => !tool.declined && tool.ok !== false && EDITS.has(tool.name));
  const blockedClosing = () => closingOpen() && closingBlocker(m().wrapUp, props.endState);
  const waitingSince = createMemo(() => {
    if (!props.last) return undefined;
    return waiting().length ? waiting()[0]?.askedAt : blockedClosing() ? m().finishedAt : undefined;
  });
  // Its own memo, so a tick that adds only words never parses the thinking again.
  const thinkingText = createMemo(() => m().thinking ?? '');
  const thinking = createMemo(() => thinkingParts(thinkingText()));
  // Older helper records have no selected profile; they used the other AI.
  const helperKind = () => (m().vendor ? vendorName(m().vendor === 'claude' ? 'codex' : 'claude') : '');
  const agents = createMemo(() => agentSteps(tools(), helperKind(), undefined, m().review?.rounds, m().acts));
  const [teamAnnouncement, setTeamAnnouncement] = createSignal('');
  const announced = new Map<string, string>();
  createEffect(() => {
    if (!tools().some((tool) => tool.name === 'Helper')) return;
    const changed: string[] = [];
    for (const step of agents()) {
      const state = agentState(step, working());
      if (announced.has(step.call.id) && announced.get(step.call.id) !== state) changed.push(`${step.title}: ${t(agentWord(step, working()))}`);
      announced.set(step.call.id, state);
    }
    if (changed.length) setTeamAnnouncement(changed.join('. '));
  });
  // The agent's own tools, without its subagents' (each subagent's sit in its own row).
  const own = createMemo(() => tools().filter((tool) => !tool.parent && !isAgentCall(tool)), [], { equals: sameTools });
  const writtenMedia = createMemo(() => {
    if (props.area !== 'project' || m().status === 'streaming' || m().wrapUp?.present !== 'media') return [];
    const files = new Map<string, MediaRef>();
    for (const tool of own()) {
      if (tool.ok !== true || !['Write', 'Edit', 'MultiEdit', 'fileChange'].includes(tool.name)) continue;
      for (const path of filesOf(tool)) {
        const media = localMedia(path, '', props.workingFolder);
        if (media) files.set(media.path, media);
      }
    }
    return [...files.values()];
  });
  const inlineMedia = createMemo(() => m().files?.length || writtenMedia().length ? inlineMediaPaths(text(), props.workingFolder ?? '') : undefined);
  // A standalone link in the reply already presents that file.
  const extraMedia = createMemo(() => {
    const groups: MediaRef[][] = [];
    for (const media of writtenMedia()) {
      if (inlineMedia()?.has(media.path)) continue;
      const last = groups.at(-1);
      if (media.kind === 'picture' && last?.[0]?.kind === 'picture') last.push(media);
      else groups.push([media]);
    }
    return groups;
  });
  // The reply as it happened: words, thinking and steps in their order (W1). Each part that did not change keeps its object, so
  // a tick of the stream redraws only the part that grew.
  let before: Part[] | undefined;
  const parts = createMemo(() => (before = keepParts(before, timeline(m(), text()))));
  // The conversations this reply started keep a plain row each, with their open and stop controls, after the steps that hold
  // the first start: they go on after the steps fold.
  const sameIds = (a: string[], b: string[]) => a.length === b.length && a.every((id, i) => id === b[i]);
  // The recorded output identifies the conversation a step started.
  const starts = createMemo(() => (m().tools ?? []).flatMap((tool) => { const id = startedChild(tool); return id ? [{ id, tool: tool.id }] : []; }), [], { equals: (a, b) => sameIds(a.map((s) => s.id + s.tool), b.map((s) => s.id + s.tool)) });
  const mine = (id: string) => !!props.conversations?.some((c) => c.id === id && c.startedBy === props.conversationId);
  const crewAt = createMemo(() => {
    if (!props.onOpenChild) return -1;
    const first = starts().find((start) => mine(start.id))?.tool;
    return first ? parts().findIndex((part) => part.kind === 'steps' && part.items.some((item) => item.kind === 'tool' && item.tool.id === first)) : -1;
  });
  const startedIds = createMemo(() => crewAt() >= 0
    ? [...new Set(starts().map((start) => start.id))].filter(mine)
    : [], [] as string[], { equals: sameIds });
  const agentOf = (id: string) => agents().find((step) => step.call.id === id);
  // The last folded run of steps, whose summary row opens onto what the conversation delivered.
  const lastSteps = createMemo(() => parts().findLastIndex((part) => part.kind === 'steps' && part.items.length > 1));
  const hasKit = () => !!(m().toolKit?.ids.length || m().toolKit?.suggested || m().toolKit?.error);
  const [showSent, setShowSent] = createSignal(false);
  const kitLine = () => {
    const kit = m().toolKit;
    if (!kit) return '';
    if (kit.error) return fromEngine(kit.error);
    const reason = t(kit.method === 'catalog' ? 'kit.catalog' : 'kit.code');
    const line = t('kit.line', { tools: kit.ids.map(catalogName).join(', ') || t('kit.none'), reason });
    if (!kit.suggested) return line;
    return `${line} ${t('kit.suggest', { tool: catalogName(kit.suggested) })}`;
  };
  // The pages the agent opened in Faber's browser and the apps it started on this computer, each a card beside the files.
  const sites = createMemo(() => {
    const opened = sitesOf(own());
    const apps = appsOf(own());
    if (!opened.length && !apps.length) return [];
    if (m().wrapUp?.present === 'sites') return [...opened, ...apps];
    const links = linkedPages(text());
    return [
      ...opened.filter(({ site }) => site.turn || links.has(pageAddress(site.url))),
      // An app keeps its card while its command serves it: a command that ended, or one stopped since, has nothing to open.
      ...apps.filter(({ tool, site }) => {
        if (links.has(pageAddress(site.url)) || (working() && (tool.ok === undefined || (tool.input as { run_in_background?: unknown } | null)?.run_in_background === true))) return true;
        const command = typeof tool.input === 'string' ? tool.input : (tool.input as { command?: unknown } | null)?.command;
        return props.background?.some((cmd) => cmd.conversationId === props.conversationId && cmd.state === 'running' && cmd.command === command);
      }),
    ];
  });
  const pageSteps = createMemo(() => stepsOf(own()));
  // The questions Faber answered for the person, as one card (task 018): a run's on its newest reply.
  const answered = createMemo(() => props.answered ?? answeredIn([m()]));
  // Read only on a reply that says what happened while the person was away.
  const awayPages = createMemo(() => {
    const away = m().away;
    return away ? awaySites(props.messages ?? [], away.turns) : [];
  });
  // The checks this reply ran, ticking up as each one ends (R161 step 9). The engine marks a check when it starts, so the
  // screen keeps no list of its own; a subagent's checks are its own facts.
  const tally = createMemo(() => {
    // One entry per distinct command, holding its latest result: a repeated run is not another check, and a pass after a failure clears it.
    const latest = new Map<string, boolean>();
    for (const tool of own()) {
      if (!tool.check || tool.ok === undefined || tool.declined) continue;
      const command = tool.input && typeof tool.input === 'object' ? (tool.input as { command?: unknown }).command : tool.input;
      latest.set(`${tool.name}
${typeof command === 'string' ? command.trim() : JSON.stringify(tool.input)}`, tool.ok);
    }
    return { ran: latest.size, failed: [...latest.values()].filter((ok) => !ok).length };
  });
  // The sites it opened, for research (R161 step 9); a subagent's reading stays in its own step.
  const sources = createMemo(() => sourcesOf(own()));
  // What the agent said it is doing now (task 017), in its own words.
  // When the request under way began (the person's last own message), as the engine's `fresh_plan` reads it.
  const requestAt = () => (props.messages ?? []).findLast((x) => x.role === 'user' && !x.wake)?.at ?? 0;
  // An old one says its age, and gives way to a newer step (`statusOf`).
  const nowLine = () => {
    const status = working() ? statusOf(m()) : undefined;
    if (!status?.old) return status?.text;
    const e = elapsed(status.old, Date.now());
    return t('plan.statusAge', { status: status.text, time: t(e.key, { n: e.n }) });
  };
  // A long step says how long it has run, from when the engine saw it start (R161 step 9). Only past half a minute, so a
  // quick step never shows a number that changes before it can be read; the clock ticks only while such a step runs and
  // the window shows.
  const LONG = 30_000;
  // The newest of the agent's own steps still open, wherever it is in the list: a later one may already have ended.
  const runningStep = createMemo(() => (working() ? tools().findLast((tool) => !tool.parent && tool.ok === undefined && !isProgressCall(tool)) : undefined));
  const [clock, setClock] = createSignal(Date.now());
  // A memo, so the timer is made again only when another step starts, not on every tick of the stream.
  const runningSince = () => runningStep()?.started;
  createEffect(() => {
    const blocking = waitingSince() !== undefined;
    if ((!blocking && runningSince() === undefined) || windowHidden()) return;
    setClock(Date.now());
    const timer = setInterval(() => setClock(Date.now()), blocking ? 1000 : 15_000);
    onCleanup(() => clearInterval(timer));
  });
  const longFor = () => {
    const since = runningSince();
    if (since === undefined || clock() - since < LONG) return '';
    const e = elapsed(since, clock());
    return t(e.key, { n: e.n });
  };
  // While the newest step is an edit, a few of the lines it changed sit under its own row until the next step or words, even once
  // it ended (R161 step 9).
  const changing = createMemo(() => {
    const last = parts().at(-1);
    const item = working() && last?.kind === 'steps' ? last.items.at(-1) : undefined;
    return item?.kind === 'tool' && tools().at(-1) === item.tool && changeOf(item.tool) ? item.tool.id : undefined;
  });
  // The last part shows the agent at work by itself (a running step, its thinking, a subagent at work, its words arriving);
  // when none does, one quiet line under the reply says it is thinking, in its own words when it gave some. Never while a
  // question waits on the person.
  const shownLive = () => {
    const last = parts().at(-1);
    if (runningStep()) return true;
    if (last?.kind === 'steps') return last.items.at(-1)?.kind === 'thought';
    if (last?.kind === 'agent') return last.tool.ok === undefined;
    return last?.kind === 'text' && typing();
  };
  const liveLine = () => {
    if (!working() || choosing() || waiting().length || m().waitUntil || shownLive()) return '';
    const loading = m().vendor === 'local' && localWaitLine(m().model);
    if (loading) return loading;
    if (m().openingSession && !m().text && !m().thinking && !tools().length) return t('feedback.openingSession');
    const headline = thinking().findLast((part) => part.title)?.text;
    return nowLine()?.trim() || [t('activity.thinkingNow'), headline && middle(headline)].filter(Boolean).join(' ');
  };
  const planNow = () => {
    if (!working()) return undefined;
    const tool = runningStep();
    for (const line of [nowLine(), tool ? toolLine(tool, props.workingFolder ?? '') : '', middle(thinking().at(-1)?.text ?? '')]) {
      if (line && line !== liveLine()) return line;
    }
    return undefined;
  };
  const caretOn = () => working() && !waiting().length && !m().waitUntil && !runningStep() && typing();
  // The header says which model answers and how hard it thinks: the vendor's mark, the model's name from the moment it is
  // known to the end and after reopening (a model the CLI never named reads as the vendor's name), and its effort when the
  // answer has one (the owner, 2026-10-17). Auto's reason sits in its tooltip; choosing shows as a live row under it; an effort change and a move to the other AI also show beside the name. A wait for
  // quota is said once, by the card under it.
  const standIn = () => !m().model || m().model === 'codex';
  const shown = () => (m().vendor ? (standIn() ? vendorName(m().vendor!) : prettyModel(m().model)) : t('model.auto'));
  const reason = () => {
    const message = m();
    // "Choosing" belongs to the live row alone: an answer cut before the pick must not keep saying it.
    if (!message.reason || (!message.vendor && message.reason === 'reason.routing')) return '';
    const key = (!message.movedFrom || message.movedFrom === message.vendor) && MOVED_SAME[message.reason] || message.reason;
    const from = message.movedFrom ? vendorName(message.movedFrom) : '';
    return fromEngine(key, {
      when: message.waitUntil ? untilReset(message.waitUntil) : t('quota.unknown'),
      from: message.movedFromModel ? `${from} (${prettyModel(message.movedFromModel)})` : from,
      to: message.vendor ? vendorName(message.vendor) : '',
    });
  };
  // While Auto chooses, the live row under the header says so (Erick, 2026-11-12); the header names only Auto.
  const choosing = () => working() && !m().vendor && m().reason === 'reason.routing';
  const autoChosen = () => !!m().vendor && /^reason\.(?:auto|route\.)/.test(m().reason ?? '');
  const showsReason = () => !!reason() && m().reason !== 'reason.waiting' && (!m().vendor || m().reason!.startsWith('reason.moved') || m().reason!.startsWith('reason.autoEffort'));
  const wokeWhy = () => {
    const wake = woke();
    return wake ? fromEngine(wakeKey(wake), { pr: wake.pr ? `#${wake.pr}` : '', checks: (wake.checks ?? []).join(', '), count: (wake.ids?.length ?? 0) + 1 }) : '';
  };
  // What Faber did around this turn by itself: the message it sent, a history it sent again. A tooltip, never a row.
  const byFaber = () => [wokeWhy(), m().note ? m().note!.split(' ').map((k) => fromEngine(k)).join(' · ') : ''].filter(Boolean).join(' · ');
  const headerTitle = () =>
    [m().vendor ? vendorName(m().vendor!) : '', m().vendor && !standIn() ? prettyModel(m().model) : '', reason(), byFaber()]
      .filter(Boolean)
      .join(' · ');
  // A retry goes to the model the composer has now: the one place the model is chosen.
  const chosen = () => {
    const c = props.choice;
    if (!c || c.vendor === 'auto') return t('model.auto');
    return props.options.find((o) => o.choice.vendor === c.vendor && o.choice.model === c.model)?.label ?? prettyModel(c.model);
  };
  const retry = () => t('answer.retry', { model: chosen() });
  const replyMenu = (e: MouseEvent, focus?: HTMLElement) => {
    const link = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>('.md a[href]:not([data-file])') : null;
    const url = link && replyAddress(link.getAttribute('href') ?? '');
    const address = link && /^https?:\/\//.test(link.href) ? link.href : undefined;
    const web = props.replyWeb;
    openMenu(e, [
      ...(web?.canOpen && url && link ? [openBesideItem(() => {
        if (!link.isConnected) return;
        if (replyHostBlocked(url.hostname.replace(/\.$/, ''), web.blocked)) return web.onError?.('error.browser.blockedHost');
        void web.open(url.href, link.textContent?.trim() || url.href).then((opened) => { if (opened === false) web.onError?.('media.webPaneUnavailable'); }, (err: unknown) => web.onError?.(err));
      })] : []),
      ...pictureItems(e.target instanceof Element ? e.target : null),
      ...(address ? [{ id: 'copy-link', label: t('menu.copyLink'), run: () => void navigator.clipboard.writeText(address) }] : []),
      { ...copyItem(copied(m())), run: () => void copyAnswer(copied(m())) },
      { ...copyItem(copied(m())), id: 'copy-marks', label: t('menu.copyMarks'), hint: t('menu.copyMarks.hint') },
      ...(!working() && props.prompt ? [{ id: 'redo', label: retry(), run: () => props.onBranch(props.prompt!.id, props.prompt!.text) }] : []),
      ...(!working() && props.onBranchHere ? [{ id: 'branch', label: t('answer.branchHere'), run: () => props.onBranchHere!(m().id) }] : []),
      ...(!working() && props.onContinueSummary ? [{ id: 'continue-summary', label: t('requestWork.continue'), run: () => props.onContinueSummary!(m().id) }] : []),
      ...(canLearn() && !learn.busy() ? [{ id: 'learn', label: t('answer.learn'), run: () => void learn.learn() }] : []),
      ...(m().sent?.length ? [{ id: 'sent', label: t('sent.title'), run: () => setShowSent((open) => !open) }] : []),
      // The thread's "details" line gives way to the closing card (board 4-11); the technical details stay one click away here.
      ...(props.last && props.area === 'project' && !props.onTell ? [{ id: 'details', label: t('details.title'), run: () => showDetails(props.conversationId) }] : []),
    ], focus ?? link ?? undefined);
  };
  return (
    <article
      class="ai"
      classList={{ newest: !!props.last }}
      data-message-index={props.messageIndex}
      tabindex="-1"
      aria-label={t('answer.label')}
      onContextMenu={(e) => replyMenu(e)}
    >
      <div class="model" title={headerTitle() || undefined}>
        <span class="vm" classList={{ claude: m().vendor === 'claude', codex: m().vendor === 'codex' }}>
          <VendorMark vendor={m().vendor} />
          <b>{shown()}</b>
        </span>
        <Show when={m().vendor && m().effort}><span class="effort"><span aria-hidden="true">· {t(`effort.${m().effort!}`)}</span><span class="sr-only">{t(`answer.effort.${m().effort!}`)}</span></span></Show>
        <Show when={waitingSince() !== undefined}><ReplyWait since={waitingSince()!} now={clock()} /></Show>
        <Show when={showsReason()}><em>· {reason()}</em></Show>
        <Show when={!showsReason() && autoChosen()}><em>· {t('answer.autoChosen')}</em></Show>
        <Show when={byFaber()}>
          <span class="by-faber" role="img" aria-label={byFaber()}>
            <Icon name="loop" small />
          </span>
        </Show>
        {/* Copy and more stay in the header while the reply works (board 4-12): what it wrote so far, and its menu. */}
        <span class="answer-header-actions">
          <CopyButton copy={() => copyAnswer(copied(m()))} />
          <button type="button" class="iconbtn answer-more" aria-haspopup="menu" aria-label={t('answer.more')} title={t('answer.more')}
            onClick={(e) => replyMenu(e, e.currentTarget)}><Icon name="more" small /></button>
        </span>
      </div>
      {/* After half an hour on its own, "keep going" tells at the top of the newest reply what happened while the person was away. */}
      <Show when={m().away || answered().length}>
        <div class="away-lines">
          <Show when={m().away}>{(away) => <AwayLine away={away()} />}</Show>
          <Show when={awayPages().length}>
            <ul class="away-pages" aria-label={t('away.pages')}>
              <For each={awayPages()}>{(step) => <AwayPage conversationId={props.conversationId} step={step} />}</For>
            </ul>
          </Show>
          <Show when={answered().length}>
            <AnswersCard answers={answered()} sending={props.sending} onReply={props.onReply} />
          </Show>
        </div>
      </Show>
      <Show when={showSent() && m().sent}>{(parts) => <SentList conversationId={props.conversationId} parts={parts()} />}</Show>
      <Show when={m().pace}>{(pace) => <p class="pace">{t(`reason.pace.${pace().kind}`, { vendor: vendorName(pace().vendor), other: m().vendor ? vendorName(m().vendor!) : t('model.auto') })}</p>}</Show>
      <Show when={m().mode}><p class="pace">{fromEngine(m().mode)}</p></Show>
      <QuotaCard id={props.conversationId} m={m()} usage={props.usage ?? []} />
      <Show when={hasKit()}>
        <details class="kit disclosure">
          <summary>{t('kit.details')}</summary>
          <p class="pace kit">{kitLine()}</p>
        </details>
      </Show>
      {/* The reply as it happened: the words, the thinking and the steps in order. The words never fold. */}
      {/* Each place keeps its node while its part grows; a place whose part changes kind swaps its child. The children read
          the part through guards, never through a Match's own accessor, which goes stale while the kind changes. */}
      {/* The choice as it happens: the row the route act replaces once Auto has picked, never a blank wait. */}
      <Show when={choosing()}>
        <div class="faber-act choosing" role="status"><div class="faber-act-line"><ActorMark actor="faber" /><span>{t('act.faber')} · {t('act.choosing')}</span></div></div>
      </Show>
      {/* The header already says what Auto chose (model, effort, "chosen by Auto"): the route line stays only for what it does not say. */}
      <FaberActs acts={m().acts?.filter((act) => act.kind !== 'route'
        || m().nudge?.reason === 'nudge.modelBar'
        || act.why?.startsWith('act.why.')
        || (!autoChosen() && (props.messageIndex ?? 0) < 2))} onChange={props.onActChange} />
      <Show when={props.replyWeb?.mode === 'off'}>
        <div class="reply-web-reason reply-web-off-summary">
          <Icon name="sliders" small />
          <span>{t('error.media.webOff')} {t('media.webOffHint', {
            mode: t('set.webSearch.live'),
            path: [t('settings.open'), t('set.nav.access'), t('set.webSearch')].join(' › '),
          })}</span>
          <Show when={props.replyWeb?.onSettings}>
            <button type="button" onClick={() => props.replyWeb?.onSettings?.()}>{t('settings.open')}</button>
          </Show>
        </div>
      </Show>
      <Index each={parts()}>
        {(part, i) => {
          // The helpers in the parts that follow without anything between them.
          const agentRun = (from: number) => { const run: AgentStep[] = []; for (let j = from; parts()[j]?.kind === 'agent'; j++) { const p = parts()[j]!; const s = p.kind === 'agent' ? agentOf(p.tool.id) : undefined; if (s) run.push(s); } return run; };
          const onlyReviews = (from: number) => agentRun(from).every((s) => s.reviewer || s.call.name === 'Review');
          const words = () => { const p = part(); return p.kind === 'text' ? p : undefined; };
          const block = () => { const p = part(); return p.kind === 'steps' ? p.items : []; };
          const viewTool = () => { const p = part(); return p.kind === 'view' ? p.tool : undefined; };
          const step = createMemo(() => { const p = part(); return p.kind === 'agent' ? agentOf(p.tool.id) : undefined; });
          // The row keeps the last step it showed while its place changes kind, so it never reads an empty one.
          let seen: AgentStep | undefined;
          const shownStep = () => (seen = step() ?? seen)!;
          return (
            <Switch>
              <Match when={part().kind === 'text'}>
                <div class="md" onClick={openLinks} onKeyDown={pressImage}>
                  <PieceReply text={text().slice(words()?.from ?? 0, words()?.to ?? 0)} offset={words()?.from ?? 0} messageId={m().id} conversationId={props.conversationId} answers={props.visuals ?? []} revision={props.pieceRevision} />
                  <Show when={caretOn() && i === parts().length - 1}>
                    <span class="cursor" aria-hidden="true" />
                  </Show>
                </div>
              </Match>
              <Match when={part().kind === 'steps'}>
                <Steps conversationId={props.conversationId} conversations={props.conversations} running={props.running} onOpenChild={startedIds().length ? undefined : props.onOpenChild} items={block} working={working()} last={i === parts().length - 1} now={parts().slice(i + 1).every((later) => later.kind !== 'text')} long={longFor()} workingFolder={props.workingFolder} previewId={i === parts().length - 1 ? changing() : undefined} took={working() ? undefined : m().took}>
                  {/* What the conversation delivered and cost sits with the steps, opened from the work summary (board 4-11). */}
                  <Show when={props.last && props.area === 'project' && i === lastSteps()}><ResultsNote conversationId={props.conversationId} message={m()} /></Show>
                </Steps>
                <Show when={crewAt() === i}>
                  <div class="team-started" role="group" aria-label={t('team.conversations')}>
                    <For each={startedIds()}>{(id) => <Show when={props.conversations?.find((c) => c.id === id)}>{(child) => <ChildCard child={child()} running={props.running} onOpen={props.onOpenChild!} />}</Show>}</For>
                  </div>
                </Show>
              </Match>
              <Match when={viewTool()?.id} keyed>
                {(_call) => <Show when={!viewTool()!.app} fallback={<McpApp conversationId={props.conversationId} tool={viewTool()!} />}>
                  <ShowViewPlace conversationId={props.conversationId} message={m()} tool={viewTool()!}
                  source={(source) => <SourceView source={source} conversationId={props.conversationId} messageId={m().id} messages={props.messages ?? [m()]}
                    plan={props.plan} requestAt={requestAt()} running={working()} now={planNow()} names={props.conversationNames}
                    onOpen={props.onOpenConversation} onCompare={props.onPlanComparison}
                    conversations={props.conversations} live={props.running} onOpenChild={props.onOpenChild} />} />
                </Show>}
              </Match>
              <Match when={step()}>
                {/* A run of helpers is one step of the work with a table under it (board 4-12): how many run and how many are done,
                    once above its first row, and their activity one click away. */}
                <Show when={agentRun(i).length > 1 && parts()[i - 1]?.kind !== 'agent'}>
                  <div class="agents-step">
                    <span class="step-icon" aria-hidden="true"><Icon name={onlyReviews(i) ? 'shield' : 'spark'} small /></span>
                    <b>{t(onlyReviews(i) ? 'agents.reviewTitle' : 'agents.title')}</b>
                    <p>{t(onlyReviews(i) ? 'agents.reviewWhy' : 'agents.why')}</p>
                  </div>
                  <div class="agents-head">
                    <span>{agentTally(teamCounts(agentRun(i), working()))}</span>
                    <button type="button" class="btn ghost agents-activity" aria-controls="running" onClick={() => showAgent({ conversationId: props.conversationId, messageId: m().id, callId: agentRun(i)[0]!.call.id })}>
                      <Icon name="panel" small />{t('agents.activity')}
                    </button>
                  </div>
                </Show>
                <div class="agents" role="list" aria-label={t('agent.label')}>
                  <AgentRow step={shownStep} vendor={m().vendor === 'claude' || m().vendor === 'codex' ? m().vendor as 'claude' | 'codex' : undefined} streaming={working()} conversationId={props.conversationId} messageId={m().id} />
                </div>
              </Match>
            </Switch>
          );
        }}
      </Index>
      <Show when={m().review?.rounds.at(-1)}>{(round) => (
        <button type="button" class="review-end" title={t('review.scoreWhy', { target: REVIEW_TARGET })} disabled={!round().call} onClick={() => showAgent({ conversationId: props.conversationId, messageId: m().id, callId: round().call! })}>
          <Icon name="shield" small />
          <span>{t('review.summary', { total: round().total })}<Show when={reviewStop(m().review!)}>{(stop) => <> · {fromEngine(stop())}</>}</Show></span>
        </button>
      )}</Show>
      <Show when={props.visuals?.some((a) => a.versions.some((v) => v.file && v.messageId === m().id))}>
        <div class="md">
          <VisualFiles answers={props.visuals ?? []} messageId={m().id} conversationId={props.conversationId} />
        </div>
      </Show>
      {/* One polite region for the whole reply, so a screen reader hears each check end and the first failure. */}
      <Show when={working() || agents().some((step) => step.helper)}>
        <div class="tally-live" role="status" aria-live="polite" aria-atomic="false">
          <span class="sr-only" aria-atomic="true">{teamAnnouncement()}</span>
          <Show when={working() && tally().ran}>
            <p class="tally" aria-atomic="true" classList={{ bad: tally().failed > 0, project: props.area === 'project', 'sr-only': testsPassed(own()) !== undefined }}>
              <Show when={!tally().failed}>
                <Icon name="check" small />
              </Show>
              {t(props.area === 'project' ? 'details.checked' : 'agent.facts.checks', { n: tally().ran })} · {tally().failed ? t(props.area === 'project' ? 'details.checksFailed' : 'agent.facts.failed', { n: tally().failed }) : t('agent.facts.passed')}
            </p>
          </Show>
        </div>
      </Show>
      <Show when={working() && sources().hosts.length}>
        <SourceList sources={sources()} />
      </Show>
      {/* The work summary already says the tests passed; the commands stay in its steps. */}
      <Show when={!working() && m().replyChecks?.length && testsPassed(own()) === undefined}><ReplyChecks results={m().replyChecks!} /></Show>
      <Asks conversationId={props.conversationId} turnId={m().id} permissions={waiting()} surface="ask" plan={props.last ? props.plan : undefined} />
      <Show when={m().wrapUp}>{(box) => <WrapUpBox box={box()} written={m().text.trim() !== ''} open={closingOpen()} state={props.endState} sending={props.sending} onReply={props.onReply} onWrite={props.onWriteWaitMessage} />}</Show>
      <Parkeds
        parked={m().parked ?? []}
        more={m().parkedMore}
        surface="ask"
        seen={props.last && !m().parkedSeen ? () => api.parkedSeen(props.conversationId, m().id) : undefined}
      />
      {/* Nothing above shows the agent at work: it is thinking, said in its own words when it gave some. */}
      <Show when={liveLine()}>
        <div class="activity-latest live-line" role="status" aria-live="polite" aria-atomic="true">
          <StateGlyph state="working" small />
          <span class="step">{liveLine()}</span>
        </div>
      </Show>
      {/* The agent's own work seems stuck (a step with no news, a long compaction, the same step again): said where the eye is, with Stop. */}
      <StallNote conversationId={props.conversationId} m={m()} />
      {/* Always read, so the foot says what the reply delivered and cost; its note shows here only when no steps hold it. */}
      <Show when={props.last && props.area === 'project'}><div style={{ display: lastSteps() < 0 ? 'contents' : 'none' }}><ResultsNote conversationId={props.conversationId} message={m()} onResults={setDelivered} /></div></Show>
      <Show when={m().files?.length}>
        <div class="files" aria-label={t('files.label')} ref={animateList}>
          <Kept each={m().files ?? []} key={(f) => f.path}>{(f) => <FileCard conversationId={props.conversationId} file={f()} inline={inlineMedia()?.has(localMedia(f().path)?.path ?? '') ?? false} />}</Kept>
        </div>
      </Show>
      <Show when={extraMedia().length}>
        <div class="files" aria-label={t('files.label')}><For each={extraMedia()}>{(media) =>
          media.length > 1 ? <ReplyGallery media={media} /> : <ReplyMedia media={media[0]!} />
        }</For></div>
      </Show>
      <div class="answer-artifacts">
        <Show when={sites().length}>
          <div class="files" aria-label={t('site.label')} ref={animateList}>
            <Kept each={sites()} key={(s) => s.site.url}>{(s) => <SiteCard conversationId={props.conversationId} tool={s().tool} site={s().site} steps={pageSteps} />}</Kept>
          </div>
        </Show>
        <Show when={!streaming() && props.reviewable !== false && props.prompt?.rewind}>{(point) => <AnswerChanges conversationId={props.conversationId} messageId={props.prompt!.id} point={point()} edited={editedFiles()} />}</Show>
      </div>
      <Show when={props.area !== 'project' && m().checks}>{(c) => <ChecksLine c={c()} />}</Show>
      <Show when={props.area !== 'project' && m().follow}>{(f) => <FollowLine conversationId={props.conversationId} f={f()} />}</Show>
      {/* Only the person's own Stop is said: a turn Faber started and cut needs no word, and one that ended on a reason says that. */}
      <Show when={working() && m().overloadRetry}>
        <div class="note" role="status">{t('answer.overloadRetry', { n: m().overloadRetry!, total: 5 })}</div>
      </Show>
      <Show when={m().status === 'stopped' && !m().closed && !m().error?.startsWith('reason.') && props.prompt && !props.prompt.wake}>
        <div class="faber-act note"><div class="faber-act-line"><StateGlyph state="stopped" small /><span>{t('answer.stopped')}</span></div></div>
      </Show>
      <Show when={unconcluded() && !['blocked', 'needsYou'].includes(m().wrapUp?.outcome ?? '')}>
        <div class="faber-act"><div class="faber-act-line"><StateGlyph state="ended" small /><span>{t('answer.unconcluded')}</span></div></div>
      </Show>
      {/* A reply cut by closing keeps its recovery action (R477). */}
      <Show when={m().status === 'stopped' && m().closed}>
        <div class="faber-act"><div class="faber-act-line"><StateGlyph state="interrupted" small /><span>{t('answer.closed')}<Show when={props.area === 'project'}> {t('answer.closedFiles')}</Show></span>
          <Show when={props.last}><button type="button" disabled={continuing()} aria-busy={continuing()} onClick={() => {
            setClosedRefused('');
            setContinuing(true);
            props.onFollow?.();
            void api.continueClosed(props.conversationId, m().id).catch((e: unknown) => setClosedRefused(failureText(e))).finally(() => setContinuing(false));
          }}>{t(continuing() ? 'feedback.continuing' : 'answer.closedContinue')}</button></Show>
        </div></div>
        <Show when={closedRefused()}>{(text) => <div class="note err" role="alert">{text()}</div>}</Show>
      </Show>
      <Show when={m().error && !quotaPending(m())}>
        {/* A limit is told calmly (C001); a failure keeps the red bar. */}
        <div class="note" classList={{ err: m().error !== 'reason.turnLimit' && m().error !== 'reason.budget' }}>{fromEngine(m().error, { when: m().waitUntil ? untilReset(m().waitUntil!) : t('quota.unknown') })}</div>
      </Show>
      {/* The way out stands right under why the reply stopped, where the eye is after a long one. */}
      <Show when={props.last}><SignInCard m={m()} /></Show>
      {/* "Keep going" stopped by itself after this reply: why, in one calm line (C001). */}
      <Show when={m().halt}>
        <p class="woke halt">
          <Icon name="loop" small />
          {fromEngine(m().halt, { ai: m().vendor ? vendorName(m().vendor!) : t('model.auto') })}
        </p>
      </Show>
      {/* What Faber learned from this answer (R607): one quiet line with Undo, or a card that asks first. */}
      <Show when={props.area === 'project' && !streaming() && m().lesson}>{(note) => <LessonUnder conversationId={props.conversationId} note={note()} />}</Show>
      <Show when={learn.said()}>{(text) => <p class="pace lesson" role="status">{text()}</p>}</Show>
      <Show when={!working()}><ToolsLine message={m()} /></Show>
      <Show when={!working() || foot()}>
        {/* While the agent works the row holds only the foot line; `.actions` is the finished reply's row, which screen tests wait for.
            Its buttons, time and cost show on hover or focus (the hover bar); the foot line, which says the reply is done, stays. */}
        <div class={working() ? 'live-foot' : 'actions'}>
          <Show when={foot()}>{(line) => <span class="foot" title={line()}>{line()}</span>}</Show>
          <Show when={!working()}>
          <Show when={canSpeak() && text().trim()}>
            <button
              type="button"
              class="iconbtn"
              aria-pressed={speaking() === m().id}
              title={t(speaking() === m().id ? 'answer.listenStop' : 'answer.listen')}
              aria-label={t(speaking() === m().id ? 'answer.listenStop' : 'answer.listen')}
              onClick={() => toggleSpeech(m().id, text())}
            >
              <span class="swap" classList={{ done: speaking() === m().id }}>
                <Icon name="speaker" small />
                <Icon name="stop" small />
              </span>
            </button>
          </Show>
          <Show when={props.prompt} keyed>
            {(prompt) => (
              <button type="button" class="iconbtn" title={retry()} aria-label={retry()} onClick={() => props.onBranch(prompt.id, prompt.text)}>
                <Icon name="retry" small />
              </button>
            )}
          </Show>
          {/* Only these two programs can take a conversation of Faber's up again in a window of their own. */}
          <Show when={m().vendor !== 'local' && m().vendor !== 'gemini'}>
            <button type="button" class="iconbtn" title={t('answer.terminalHint')} aria-label={t('answer.terminal')} onClick={() => attempt(() => api.openTerminal(props.conversationId))}>
              <Icon name="terminal" small />
            </button>
          </Show>
          {/* Code nothing checked: the model that wrote it is asked to check it before anything runs again on a stronger
              one. Like "Look around", it only starts the box, and only under the newest answer. */}
          <Show when={props.last && props.onReply && m().selfCheck}>
            <button type="button" class="nudge" title={t('nudge.selfCheck')} onClick={() => startWith(t('nudge.selfCheck.ask'))}>
              {t('answer.check')}
            </button>
          </Show>
          <Show when={props.prompt && m().nudge} keyed>
            {(nudge) => (
              <button
                type="button"
                class="nudge"
                title={fromEngine(nudge.reason, { to: `${prettyModel(nudge.model)} · ${t(`effort.${nudge.effort}`)}` })}
                onClick={() => props.onBranch(props.prompt!.id, props.prompt!.text, rung(nudge, props.options))}
              >
                {t('answer.nudge')}
              </button>
            )}
          </Show>
          {/* Look around (R369): a reply that fixed something offers to find the same mistake elsewhere. It only starts the box
              with the request, as "Continue with a helper" does, and never shows beside a step up or a closing question. */}
          <Show when={props.last && props.onReply && !m().nudge && m().look} keyed>
            {(look) => (
              <button type="button" class="nudge" title={lookTitle(look)} onClick={() => lookAround(look)}>
                {t('answer.look')}
              </button>
            )}
          </Show>
          <Show when={props.onTell && !working() && copied(m())}>
            <button type="button" class="nudge beside-tell" title={t('beside.tell.hint')} onClick={() => props.onTell!(copied(m()))}>
              <Icon name="up" small />{t('aside.send')}
            </button>
          </Show>
          {/* The row holds one text button at most: beside a step up, a check or a look around, this one is in the menu only. */}
          <Show when={canLearn() && !props.onTell && !m().selfCheck && !m().nudge && !m().look}>
            <button type="button" class="nudge" title={t('answer.learn.hint')} disabled={learn.busy()} onClick={() => void learn.learn()}>
              {t(learn.busy() ? 'answer.learning' : 'answer.learn')}
            </button>
          </Show>
          </Show>
          <Show when={!working()}>
            <When at={m().at} took={m().took} said={saysWork(m())} />
            <Show when={costOf(m())}>{(cost) => <span class="cost num" title={costTitle(m(), warm(), props.last ? conversationCost(replyResults()) : undefined)}>{cost()}</span>}</Show>
          </Show>
        </div>
      </Show>
    </article>
  );
}

// A message Faber sent by itself (R200): what it is about, as one quiet line; the words the agent got are its tooltip.
// The user's message; "Edit" sends the new text as a branch, keeping the original conversation as it was.
/** The arrows between the versions of a message (parity T7); each version is a conversation of its own, opened at the same
 * place. The left and right arrow keys walk them too while focus is on them. */
function VersionArrows(props: { v: Versions; onGo: (to: VersionAt, by: number) => void }) {
  const count = () => props.v.list.length;
  const step = (by: number) => {
    const to = props.v.list[props.v.at + by];
    if (to) props.onGo(to, by);
  };
  const key = (e: KeyboardEvent) => {
    const by = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
    if (!by || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    step(by);
  };
  return (
    <div class="versions" role="group" aria-label={t('mine.versionOf', { at: props.v.at + 1, count: count() })} onKeyDown={key}>
      <button type="button" class="iconbtn" title={t('mine.versionBack')} aria-label={t('mine.versionBack')} disabled={props.v.at === 0} onClick={() => step(-1)}>
        <Icon name="left" small />
      </button>
      <span aria-hidden="true">
        {props.v.at + 1}/{count()}
      </span>
      <button
        type="button"
        class="iconbtn"
        title={t('mine.versionNext')}
        aria-label={t('mine.versionNext')}
        disabled={props.v.at === count() - 1}
        onClick={() => step(1)}
      >
        <Icon name="right" small />
      </button>
    </div>
  );
}

function Mine(props: {
  temporary?: boolean;
  editKey: string;
  m: Accessor<Message>;
  onBranch: OnBranch;
  messageIndex: number;
  onRewind: () => void;
  onDeliveries?: () => void;
  onRedo?: () => void;
  recovery?: boolean;
  versions?: Versions;
  onVersion?: (to: VersionAt, messageIndex: number, by: number) => void;
}) {
  // One editor lives and dies with its (conversation, message) key (the parent re-creates it when the key changes), so
  // what it writes can never land on another message's saved edit.
  const key = () => props.editKey;
  onCleanup(() => release(key()));
  const original = props.m().text;
  const [editing, setEditing] = createSignal<string | undefined>(props.temporary ? undefined : kept(key()) || undefined);
  useDraft(() => editing() !== undefined);
  // Only text that differs from the message is a draft.
  createEffect(() => !props.temporary && keep(key(), editing() === original ? '' : (editing() ?? '')));
  return (
    <Show
      when={editing() !== undefined}
      fallback={
        <div
          class="mine"
          role="article"
          aria-label={t('mine.label')}
          ref={(el) => sentMessage(el)}
          data-message-index={props.messageIndex}
          tabindex="0"
          onContextMenu={(e) => openMenu(e, [copyItem(props.m().text), { id: 'edit', label: t('mine.edit'), run: () => setEditing(props.m().text) }, ...(props.onRedo ? [{ id: 'rewind-redo', label: t(props.recovery ? 'rewind.recover' : 'rewind.redo'), run: props.onRedo }] : []), { id: 'rewind', label: t('rewind.title'), danger: true, run: props.onRewind }], e.currentTarget)}
        >
          <Show when={props.m().text || props.m().images?.length || props.m().attachments?.length}>
            <div class="you">
              <Strip images={props.m().images} files={props.m().attachments} />
              <Show when={props.m().text}><div class="sent-text">{props.m().text}</div></Show>
            </div>
          </Show>
          <div class="bar mine-bar">
            <When at={props.m().at} />
            <Show when={props.onDeliveries}><button type="button" class="btn ghost" onClick={() => props.onDeliveries?.()}>{t('requestWork.files')}</button></Show>
            <CopyButton copy={() => navigator.clipboard.writeText(props.m().text)} />
            <button type="button" class="iconbtn edit" onClick={() => setEditing(props.m().text)} title={t('mine.editLabel')} aria-label={t('mine.editLabel')}>
              <Icon name="edit" small />
            </button>
            <button type="button" class="iconbtn" data-rewind onClick={() => props.onRewind()} title={t('rewind.title')} aria-label={t('rewind.title')}>
              <Icon name="undo" small />
            </button>
          </div>
          <Show when={props.versions}>{(v) => <VersionArrows v={v()} onGo={(to, by) => props.onVersion?.(to, props.messageIndex, by)} />}</Show>
        </div>
      }
    >
      <form
        class="you editing"
        data-message-index={props.messageIndex}
        tabindex="-1"
        onSubmit={(e) => {
          e.preventDefault();
          const text = editing() ?? '';
          if (text.trim()) {
            props.onBranch(props.m().id, text);
            if (!props.temporary) keep(key(), '');
          }
        }}
      >
        <textarea
          aria-label={t('mine.editLabel')}
          value={editing()}
          rows={Math.min(10, (editing() ?? '').split('\n').length + 1)}
          onInput={(e) => setEditing(e.currentTarget.value)}
          ref={(el) => queueMicrotask(() => el.focus())}
        />
        <div class="actions">
          <button type="submit">{t('mine.sendBranch')}</button>
          <button type="button" onClick={() => setEditing(undefined)}>
            {t('mine.cancel')}
          </button>
        </div>
      </form>
    </Show>
  );
}

/** What Copy starts from: the reply's Markdown, or the names of its views when it is only a drawing. */
const copied = (m: Message) => withoutOldViews(m.text).trim() || viewTitles(m).map((title) => t('view.copied', { name: title })).join('\n');

/** A reply with nothing for the person: no words, no steps, nothing waiting on them. One that answered a message Faber sent by
 * itself is not drawn at all, even if the model only thought to itself or updated its progress. */
const empty = (m: Message) =>
  !m.text.trim() && !m.tools?.some((t) => !isProgressCall(t)) && !viewTitles(m).length && !m.wrapUp && !m.error && !m.checks && !m.follow && !m.halt && !m.permissions?.length && !m.parked?.length && !m.files?.length;

// A message written while an answer was running. The person can take it back until it is sent; one already handed to the
// running answer (`sending`) cannot be and says so, with no buttons, and one that waits can be sent by hand.
function Queued(props: { conversationId: string; temporary?: boolean; q: QueuedTurn; busy: boolean; streaming?: boolean; helpers?: number; stepRunning?: boolean; place?: number; places?: number; onRecovered?: (id: string, text: string) => void; onError?: (err: unknown) => void }) {
  const editKey = `queued-edit.${props.conversationId}.${props.q.id}`;
  const [editing, setEditing] = createSignal<string | undefined>(props.temporary ? undefined : kept(editKey) || undefined);
  const [saving, setSaving] = createSignal(false);
  const [error, setError] = createSignal('');
  let editButton: HTMLButtonElement | undefined;
  let disposed = false;
  onCleanup(() => { disposed = true; release(editKey); });
  useDraft(() => editing() !== undefined);
  const write = (text: string) => {
    setEditing(text);
    if (!props.temporary) keep(editKey, text);
  };
  // Where this message stands among the person's waiting ones (-1: Faber's own row, or one already on its way).
  const place = () => props.place ?? -1;
  const canUp = () => place() > 0;
  const canDown = () => place() >= 0 && place() < (props.places ?? 0) - 1;
  const named = () => props.q.text.length > 60 ? `${props.q.text.slice(0, 60)}…` : props.q.text;
  let upButton: HTMLButtonElement | undefined;
  let downButton: HTMLButtonElement | undefined;
  let moving: 'up' | 'down' | undefined;
  const [moved, setMoved] = createSignal('');
  const move = (way: 'up' | 'down') => {
    moving = way;
    api.moveQueued(props.conversationId, props.q.id, way === 'up').catch((err) => { moving = undefined; props.onError?.(err); });
  };
  // Moving the row's node drops the keyboard's focus: it goes back to the same button, or the other one at an end.
  createEffect(on(place, (at) => {
    const way = moving;
    if (!way) return;
    moving = undefined;
    setMoved(t('queue.moved', { n: at + 1, total: props.places ?? 0 }));
    queueMicrotask(() => ((way === 'up' ? upButton : downButton)?.isConnected ? (way === 'up' ? upButton : downButton) : way === 'up' ? downButton : upButton)?.focus());
  }, { defer: true }));
  // "Interrupt and send" while a reply runs: the reply stops where it is and this message is the next turn.
  const [cutting, setCutting] = createSignal(false);
  const [asking, setAsking] = createSignal(false);
  let cutButton: HTMLButtonElement | undefined;
  const cutIn = async () => {
    if (cutting()) return;
    setCutting(true);
    try {
      await api.sendQueued(props.conversationId, props.q.id, true);
    } catch (err) {
      props.onError?.(err);
    } finally {
      setCutting(false);
    }
  };
  const restoreFocus = () => queueMicrotask(() => {
    const target = editButton?.isConnected && !editButton.disabled ? editButton
      : boxAt(editButton) ?? document.querySelector<HTMLElement>('.run-btn');
    target?.focus();
  });
  const cancel = () => {
    if (saving()) return;
    setEditing(undefined);
    if (!props.temporary) keep(editKey, '');
    setError('');
    restoreFocus();
  };
  const save = async () => {
    const text = editing();
    if (text === undefined || saving()) return;
    if (!text.trim()) {
      setError(t('error.queueEmpty'));
      return;
    }
    setSaving(true);
    setError('');
    try {
      await api.editQueued(props.conversationId, props.q.id, text);
      // A different mounted editor may now own newer words under this key.
      if (disposed) return;
      setEditing(undefined);
      if (!props.temporary) keep(editKey, '');
      restoreFocus();
    } catch (err) {
      if (disposed) return;
      if (errorText(err) === 'error.queueChanged') {
        const restored = props.temporary ? text : recoverQueuedDraft(props.conversationId, props.q.id);
        setEditing(undefined);
        if (restored !== undefined) props.onRecovered?.(props.conversationId, restored);
      } else setError(failureText(err));
    } finally {
      setSaving(false);
    }
  };
  return (
    <div class="mine queued">
      <div class="you queued" classList={{ editing: editing() !== undefined }}>
        <Strip images={props.q.images} files={props.q.attachments} />
        <span class="sr-only" role="status">{moved()}</span>
        <span class="queue-badge" role="status">{t(props.q.sending ? 'queue.handed' : props.q.held ? 'queue.held' : props.q.wake || !(props.busy || props.streaming) ? 'queue.label' : props.q.after ? 'queue.after' : props.stepRunning ? 'queue.waitsStep' : 'queue.asap')}</span>
        <Show
          when={editing() !== undefined}
          fallback={
            <>
              <Show when={props.q.text}>
                <div class="queue-text">{props.q.text}</div>
              </Show>
              <Show when={!props.q.sending}>
                <div class="actions">
                  <button type="button" ref={(el) => { editButton = el; }} aria-label={t('queue.editLabel')} onClick={() => {
                    write(props.q.text);
                  }}>{t('queue.edit')}</button>
                  <button type="button" onClick={() => api.removeQueued(props.conversationId, props.q.id).catch((err) => props.onError?.(err))} aria-label={t('queue.removeLabel')}>
                    {t('queue.remove')}
                  </button>
                  <Show when={(props.busy || props.streaming) && !props.q.held && !props.q.wake}>
                    <button type="button" class="queue-when" onClick={() => api.timeQueued(props.conversationId, props.q.id, !props.q.after).catch((err) => props.onError?.(err))}>
                      {t(props.q.after ? 'queue.sendAsap' : 'queue.sendAfter')}
                    </button>
                  </Show>
                  <Show when={!props.busy}>
                    <button type="button" onClick={() => api.sendQueued(props.conversationId, props.q.id).catch((err) => props.onError?.(err))} aria-label={t('queue.sendNowLabel')}>
                      {t('queue.sendNow')}
                    </button>
                  </Show>
                  <Show when={props.busy || props.streaming}>
                    <Show when={asking() && props.helpers} fallback={
                      <button type="button" ref={(el) => (cutButton = el)} disabled={cutting()} aria-label={t('queue.cutInLabel')} onClick={() => (props.helpers ? setAsking(true) : void cutIn())}>{t('queue.cutIn')}</button>
                    }>
                      <StopAsk helpers={props.helpers!} onStop={() => { setAsking(false); void cutIn(); }} onKeep={() => setAsking(false)} back={() => cutButton} />
                    </Show>
                  </Show>
                  <Show when={canUp()}>
                    <button type="button" class="queue-up" ref={(el) => (upButton = el)} aria-label={t('queue.upLabel', { message: named() })} title={t('queue.up')} onClick={() => move('up')}><Icon name="down" small /></button>
                  </Show>
                  <Show when={canDown()}>
                    <button type="button" class="queue-down" ref={(el) => (downButton = el)} aria-label={t('queue.downLabel', { message: named() })} title={t('queue.down')} onClick={() => move('down')}><Icon name="down" small /></button>
                  </Show>
                </div>
              </Show>
            </>
          }
        >
          <form onSubmit={(e) => { e.preventDefault(); void save(); }} onKeyDown={(e) => {
            if (!e.isComposing && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel(); }
          }}>
            <textarea
              aria-label={t('queue.editLabel')}
              value={editing()}
              rows={Math.min(10, (editing() ?? '').split('\n').length + 1)}
              disabled={saving()}
              onInput={(e) => write(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.isComposing) return;
                if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void save(); }
              }}
              ref={(el) => queueMicrotask(() => el.focus())}
            />
            <Show when={error()}><p class="queue-error" role="alert">{error()}</p></Show>
            <div class="actions">
              <button type="submit" disabled={saving()}>{t('queue.save')}</button>
              <button type="button" disabled={saving()} onClick={cancel}>{t('queue.cancel')}</button>
            </div>
          </form>
        </Show>
      </div>
    </div>
  );
}

/** What "keep going" did while the person was away, in one calm line (C001): how long, turns of work, and only the parts that happened. */
function AwayLine(props: { away: NonNullable<Message['away']> }) {
  const time = () => {
    const e = elapsed(0, props.away.minutes * 60_000);
    return t(e.key, { n: e.n });
  };
  const parts = () =>
    [
      props.away.turns ? t('away.turns', { n: props.away.turns }) : '',
      props.away.switches ? t('away.switches', { n: props.away.switches }) : '',
      props.away.answered ? t('away.answered', { n: props.away.answered }) : '',
    ].filter(Boolean);
  return (
    <p class="woke away">
      <Icon name="loop" small />
      {parts().length ? t('away.summary', { title: t('away.title', { time: time() }), parts: parts().join(', ') }) : t('away.title', { time: time() })}
    </p>
  );
}

/** The tools that only ever change files. */
const EDITS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'fileChange']);

export function Thread(props: Shared & { messages: Message[]; temporary?: boolean; archived?: boolean; earlier?: number; queued?: QueuedTurn[]; busy?: boolean; noConnectedAccounts?: boolean; onError?: (err: unknown) => void; onQueuedRecovered?: (id: string, text: string) => void; from: number; until?: number; searchIndex?: number; rewindNotice?: string; onRewind?: () => Promise<void>; onOpenWaitAccounts?: () => void }) {
  const conversation = createMemo(() => props.conversationId);
  const folder = createMemo(() => props.workingFolder ?? '');
  const media = createMemo(() => {
    const session = mediaSession(conversation(), folder(), () => props.replyWeb);
    onCleanup(session.close);
    return session;
  });
  // The before and after pictures of every answer on screen, in one read for the whole thread.
  const pictured = answerPicturesOf(props);
  const views = createMemo(() => foldViews(props.messages), new Map(), { equals: sameViews });
  const asking = createMemo(() => props.messages.some((m) => !!m.permissions?.length));
  const closingCard = () => {
    const last = props.messages.at(-1);
    return last?.role === 'assistant' && last.status !== 'streaming' && !last.permissions?.length && closingBlocker(last.wrapUp, props.endState);
  };
  // A reply at work shows its own steps and helpers (board 4-12); the "details" line speaks then only of a problem, and the reply's menu has the details.
  const replyWorking = () => props.messages.at(-1)?.status === 'streaming';
  const waitAction = () => {
    if (props.archived) return;
    const problem = props.waitingOn?.problem;
    if (problem === 'reason.wait.delivery' && props.onWriteWaitMessage) {
      return { label: t('wait.write'), onClick: props.onWriteWaitMessage };
    }
    if ((problem === 'reason.wait.delivery' || problem === 'reason.budget.other' || problem === 'error.noSubscription') && props.onOpenWaitAccounts) {
      return { label: t(props.onWriteWaitMessage ? 'set.openSetup' : 'empty.noAiButton'), onClick: props.onOpenWaitAccounts };
    }
  };
  const [comparison, setComparison] = createSignal<{ selection: PlanComparison; opener: HTMLButtonElement }>();
  const openComparison = (selection: PlanComparison, opener: HTMLButtonElement) => setComparison({ selection, opener });
  const [restore, setRestore] = createSignal<{ message: Message; redo?: RewindRedoInfo }>();
  const [open, setOpen] = createSignal(false);
  const shown = keepForExit(open);
  const [revision, setRevision] = createSignal(0);
  // A completed turn refreshes discovery; text streaming never asks the disk for history.
  const [redos] = createResource(() => `${props.conversationId}:${(props.earlier ?? 0) + props.messages.length}:${props.messages.at(-1)?.status}:${revision()}`, () => api.rewindRedos(props.conversationId).catch(() => []));
  const redo = () => redos()?.[0];
  const lastMine = createMemo(() => props.messages.findLast((m) => m.role === 'user' && !m.wake)?.id);
  const redoAt = createMemo(() => props.messages.some((m) => m.id === redo()?.messageId && m.role === 'user' && !m.wake) ? redo()?.messageId : lastMine());
  const showRestore = (message: Message, redo?: RewindRedoInfo) => { setRestore({ message, redo }); setOpen(true); };
  const queuedIds = createMemo(() => (props.queued ?? []).map((q) => q.id));
  // The CLI reads a message at a step between tools, so while one of the agent's own tools runs it waits (`hand_over_queue`).
  const stepRunning = createMemo(() => {
    const last = props.messages.at(-1);
    return last?.status === 'streaming' && !!last.tools?.some((x) => x.ok === undefined && !x.parent && !x.interrupted && !x.declined && !(x.input as { run_in_background?: boolean } | null)?.run_in_background);
  });
  const prompt = (at: number) => (props.messages[at - 1]?.role === 'user' ? props.messages[at - 1] : undefined);
  const reviewOwners = createMemo(() => new Map(props.messages.filter((m) => m.role === 'user' && m.rewind).map((m) => [m.rewind!.id, m.id])));
  const reviewable = (at: number) => { const p = prompt(at); return !p?.rewind || reviewOwners().get(p.rewind.id) === p.id; };
  // A wake's reply that only says it still waits is the waiting line's: away while the conversation waits and once
  // another turn follows it.
  const waits = () => !!props.running?.some((r) => r.conversationId === props.conversationId && r.background);
  const OPEN_TURNS = 20;
  const underWay = () => props.messages.at(-1)?.status === 'streaming' || !!props.running?.some((r) => r.conversationId === props.conversationId && !r.settled);
  const drawn = (m: Message, at: number) => !(prompt(at)?.wake && m.status !== 'streaming' && (empty(m) || (waitOnly(m) && (waits() || at < props.messages.length - 1))) && !(at === props.messages.length - 1 && (props.endState === 'unconcluded' || m.closed)));
  // What a screen reader hears when the newest reply ends: one short line, never its words. The status stays for the life of
  // the thread, and each ending is a new node in it, so the same words are spoken again.
  const atWork = (m: Message) => m.role === 'assistant' && m.status === 'streaming' && m.finishedAt === undefined;
  const [said, setSaid] = createSignal<{ key: 'answer.said.ready' | 'answer.said.stopped' | 'answer.said.failed' }>();
  let heard: { conversation: string; reply?: string } = { conversation: props.conversationId };
  createEffect(() => {
    if (props.conversationId !== heard.conversation) {
      heard = { conversation: props.conversationId };
      setSaid(undefined);
    }
    const at = props.messages.findIndex((m) => rowKey(m.id) === heard.reply);
    const watched = props.messages[at];
    const newest = props.messages.findLast((m) => m.role === 'assistant');
    if (watched && atWork(watched)) return;
    const ended = watched && drawn(watched, at) ? watched.status : undefined;
    heard.reply = newest && atWork(newest) ? rowKey(newest.id) : undefined;
    // A waiting message can start its reply in the update that ends this one: the ending is still said.
    if (ended) setSaid({ key: ended === 'error' ? 'answer.said.failed' : ended === 'stopped' ? 'answer.said.stopped' : 'answer.said.ready' });
    else if (heard.reply) setSaid(undefined);
  });
  // Turns Faber sent by itself, one after another, read as one run (task 018): its earlier turns fold under one header,
  // and if the newest turns had nothing for the person, the last turn of the run with content stays open below the header.
  // A reply that was on screen in this visit never folds under the reader, and one opened while its work goes on shows the
  // turns of its page; the whole run is one block the next time the conversation is opened.
  const visit = createMemo<{ id: string; seen: Set<string>; runs: ReturnType<typeof runsOf> }>((last) => {
    const seen = last?.id === props.conversationId ? last.seen : new Set<string>();
    if (last?.id !== props.conversationId && untrack(underWay)) {
      const asked = props.messages.findLastIndex((m) => m.role === 'user' && !m.wake);
      props.messages.forEach((m, at) => { if (at > asked && at >= untrack(() => props.from) && m.role === 'assistant' && drawn(m, at)) seen.add(m.id); });
    }
    // One that only said it still waits is no longer on screen, and a run of hours keeps its newest turns alone.
    props.messages.forEach((m, at) => { if (seen.has(m.id) && !drawn(m, at)) seen.delete(m.id); });
    for (const id of [...seen].slice(0, -OPEN_TURNS)) seen.delete(id);
    const found = runsOf(props.messages, drawn, seen);
    const away = folded(found);
    props.messages.forEach((m, at) => { if (m.role === 'assistant' && prompt(at)?.wake && !away.has(at) && drawn(m, at)) seen.add(m.id); });
    return { id: props.conversationId, seen, runs: found };
  });
  const runs = () => visit().runs;
  const hidden = createMemo(() => folded(new Map([...runs()].filter(([, run]) => run.replies.at(-1)! < (props.until ?? Infinity)))));
  // Faber's acts on the messages it sent by itself, one line for each run of them with nothing drawn between (R593). The acts of
  // a Keep going run are inside its block, never in the thread.
  const actLines = createMemo(() => {
    const inRun = new Set([...runs().values()].flatMap((run) => run.replies.map((at) => at - 1)));
    const lines = new Map<number, FaberAct[]>();
    let line: FaberAct[] | undefined;
    props.messages.forEach((m, at) => {
      if (m.role === 'assistant') {
        if (runs().has(at) || (drawn(m, at) && !hidden().has(at))) line = undefined;
      } else if (!m.wake || inRun.has(at) || !m.acts?.length) line = undefined;
      else if (line) line.push(...m.acts);
      else lines.set(at, line = [...m.acts]);
    });
    return lines;
  });
  // The questions Faber answered in a run, on its shown reply.
  const answered = (at: number) => {
    const run = runs().get(at);
    return run ? answeredIn(run.replies.map((r) => props.messages[r]!)) : undefined;
  };
  const lastShown = createMemo(() => {
    for (let at = props.messages.length - 1; at >= 0; at--) {
      const m = props.messages[at]!;
      if (m.role === 'assistant' && !hidden().has(at) && (drawn(m, at) || answered(at)?.length)) return at;
    }
    return props.messages.length - 1;
  });
  const earlier = (at: number) => (
    <Show when={drawn(props.messages[at]!, at)}>
      <Answer {...props} pieceRevision={revision()} m={() => props.messages[at]!} prompt={prompt(at)} reviewable={reviewable(at)} last={false} answered={[]} messageIndex={at + (props.earlier ?? 0)} />
    </Show>
  );
  return (
    <ReplyMediaContext.Provider value={media}>
    <Views.Provider value={views}><Asking.Provider value={asking}><AnswerPictures.Provider value={pictured}>
      {/* First in the column: the newest answer stays its last child, which the layout reads. */}
      <div class="sr-only reply-said" role="status"><Show when={said()} keyed>{(line) => <span>{t(line.key)}</span>}</Show></div>
      <Show when={props.rewindNotice}>
        <p class="woke" classList={{ 'rewind-empty': !props.messages.length }} tabindex={props.messages.length ? undefined : 0} onContextMenu={(e) => { const available = redo(); if (!props.messages.length && available) openMenu(e, [{ id: 'rewind-redo', label: t(available.recovery ? 'rewind.recover' : 'rewind.redo'), run: () => showRestore({ id: available.messageId, role: 'user', text: '', at: 0 }, available) }], e.currentTarget); }}>
          {fromEngine(props.rewindNotice)}
          <Show when={redo()}>{(available) => <button type="button" class="btn ghost" data-redo onClick={() => showRestore({ id: available().messageId, role: 'user', text: '', at: 0 }, available())}>{t(available().recovery ? 'rewind.recover' : 'rewind.redo')}</button>}</Show>
        </p>
      </Show>
      {/* Keep rows by message id so paging preserves their text, selection and local state. */}
      <For each={props.messages.slice(props.from, props.until).map((m) => rowKey(m.id))}>
        {(_id, i) => {
          const at = createMemo(() => props.from + i());
          const m = createMemo(() => props.messages[at()]!);
          // Read from the whole list, which is new at each piece of text: kept here, so an answer hears only its own changes.
          const asked = createMemo(() => prompt(at()));
          const canReview = createMemo(() => reviewable(at()));
          const replies = createMemo(() => answered(at()));
          return <Show
            when={m().role === 'user'}
            fallback={
              <Show when={!hidden().has(at())}>
                <Show when={runs().get(at())}>
                  {(run) => <RunBlock messages={props.messages} run={run()} shown={at()} earlier={earlier} drawn={(at) => drawn(props.messages[at]!, at)} onActChange={props.onActChange} reveal={props.searchIndex} from={props.from} offset={props.earlier} />}
                </Show>
                {/* The newest turn of a run is drawn even with nothing of its own when it holds the run's answers. */}
                <Show when={drawn(m(), at()) || replies()?.length}>
                  <Answer
                    {...props}
                    onPlanComparison={props.onPlanComparison ?? openComparison}
                    pieceRevision={revision()}
                    m={m}
                    prompt={asked()}
                    reviewable={canReview()}
                    last={at() === lastShown()}
                    answered={replies()}
                    messageIndex={(props.earlier ?? 0) + at()}
                  />
                </Show>
              </Show>
            }
          >
            <Show when={actLines().get(at())}>{(acts) => <FaberActs acts={acts()} onChange={props.onActChange} />}</Show>
            <Show when={m().wake?.why === 'wake.conclusion' && !m().acts?.length}><div class="faber-act"><div class="faber-act-line"><ActorMark actor="faber" /><span>{t('wake.conclusion')}</span></div></div></Show>
            <Show when={!m().wake}>
              <Show when={`edit.${props.conversationId}.${m().id}`} keyed>
                {(editKey) => (
                  <Mine
                    editKey={editKey}
                    temporary={props.temporary}
                    m={m}
                    onBranch={props.onBranch}
                    messageIndex={(props.earlier ?? 0) + at()}
                    onRewind={() => showRestore(m())}
                    onDeliveries={props.onDeliveries ? () => props.onDeliveries!(m().id) : undefined}
                    onRedo={m().id === redoAt() && redo() ? () => showRestore(m(), redo()) : undefined}
                    recovery={redo()?.recovery}
                    versions={props.versions?.find((v) => v.messageId === m().id)}
                    onVersion={props.onVersion}
                  />
                )}
              </Show>
            </Show>
          </Show>;
        }}
      </For>
      {/* The newest reply's closing card already says what waits on the person (board 4-11): no line repeats it under it. */}
      <Show when={props.area === 'project' && props.until === undefined && !closingCard()}>
        <Show when={waitWords(props.waitingOn)}>
          {(words) => (
            <div>
              <p class="conversation-wait" classList={{ 'wait-attention': !props.archived && waitNeedsAttention(props.waitingOn) }} role="status">{words()}</p>
              <Show when={waitAction()}>
                {(action) => <button type="button" class="btn wait-message" data-restore="wait-recovery" onClick={() => action().onClick()}>{action().label}</button>}
              </Show>
            </div>
          )}
        </Show>
        <DetailsLine conversationId={props.conversationId} messages={props.messages} busy={props.busy} background={props.background} quiet={replyWorking()} />
      </Show>
      <Show when={props.conversationId} keyed>{(conversationId) =>
        <For each={queuedIds()}>{(id) => {
          const initial = props.queued!.find((q) => q.id === id)!;
          const queued = () => props.queued?.find((q) => q.id === id) ?? initial;
          const origin = () => ['wake.asked', 'wake.childDone', 'wake.childQuiet', 'wake.helperNote'].includes(queued().wake?.why ?? '') ? queued().wake : undefined;
          const childReport = () => origin()?.why === 'wake.childDone';
          const reconnect = () => childReport() && props.noConnectedAccounts ? props.onOpenWaitAccounts : undefined;
          const restoreKey = `queue-action:${conversationId}:${id}`;
          // The person's own waiting messages, which are the ones that can trade places.
          const movable = () => (props.queued ?? []).filter((q) => !q.sending && !q.wake).map((q) => q.id);
          return <Show when={origin()} fallback={<Queued conversationId={conversationId} q={queued()}
            temporary={props.temporary} busy={props.busy ?? false} streaming={props.messages.at(-1)?.status === 'streaming'} helpers={helpersAtWork(props.messages)} stepRunning={stepRunning()} place={movable().indexOf(id)} places={movable().length} onRecovered={props.onQueuedRecovered} onError={props.onError} />}>
            {(wake) => <p class="woke" classList={{ 'wait-attention': !!reconnect() && !queued().sending }}><Icon name="loop" small />
              <span>{childReport() ? t(queued().sending ? 'queue.handed' : 'wake.childQueued') : fromEngine(wakeKey(wake()))}</span>
              <Show when={!queued().sending && !props.busy && props.messages.at(-1)?.status !== 'streaming'}>
                <span class="actions">
                  <button type="button" onClick={() => api.removeQueued(conversationId, id).catch((err) => props.onError?.(err))} aria-label={t('queue.removeLabel')}>{t('queue.remove')}</button>
                  <Show when={reconnect()} fallback={
                    <button type="button" data-restore={childReport() ? restoreKey : undefined} onClick={() => api.sendQueued(conversationId, id).catch((err) => props.onError?.(err))} aria-label={t('queue.sendNowLabel')}>{t('queue.sendNow')}</button>
                  }>
                    {(open) => <button type="button" data-restore={restoreKey} onClick={() => open()()}>{t('empty.noAiButton')}</button>}
                  </Show>
                </span>
              </Show>
            </p>}
          </Show>;
        }}</For>
      }</Show>
      <Show when={shown() ? restore() : undefined} keyed>{(target) => <Rewind conversationId={props.conversationId} messageId={target.message.id} point={target.message.rewind} redo={target.redo} conversationNames={props.conversationNames} leaving={!open()} onClose={() => setOpen(false)} onChanged={async () => { await props.onRewind?.(); setRevision((n) => n + 1); }} />}</Show>
      <Show when={comparison()?.selection.conversationId === props.conversationId ? comparison() : undefined} keyed>
        {(target) => <PlanBeforeAfter {...target} messages={props.messages} onClose={() => setComparison(undefined)} />}
      </Show>
      <Quote />
    </AnswerPictures.Provider></Asking.Provider></Views.Provider>
    </ReplyMediaContext.Provider>
  );
}
