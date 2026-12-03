import { createMemo, createResource, createSignal, createUniqueId, For, type JSX, Show } from 'solid-js';
import { api, type Project, type UsageHistory, type UsageTotals, type UsageWindow, type Vendor } from './api.ts';
import { Group, Segmented } from './controls.tsx';
import { VendorMark } from './Glyphs.tsx';
import { compact, lang, money, percent, t } from './i18n.ts';
import type { Key } from './locales/en.ts';
import { prettyModel, vendorName } from './models.ts';
import './usage.css';

// Settings > Accounts and limits, under the account cards: what Faber's own replies would cost at API prices, read from
// Faber's records only while the section is open, and released when it closes. Each reply counts once, under the AI that
// ran it, helpers included; nothing is read from the CLIs' own logs, so nothing is counted twice. The limits are the cards
// right above, so spending and room left read on one page.

const PERIODS: [UsageWindow, Key][] = [['24h', 'usage.v.24h'], ['7d', 'usage.v.7d'], ['30d', 'usage.v.30d'], ['90d', 'usage.v.90d']];
const AIS: Vendor[] = ['claude', 'codex', 'gemini'];
type Measure = 'cost' | 'tokens';
type By = 'model' | 'project' | 'day' | 'conversation';

/** Colour and order follow the AI, never its rank: a filter that leaves one AI does not repaint it. */
const order = (vendor: Vendor | null) => (vendor ? AIS.indexOf(vendor) : AIS.length);
const aiName = (vendor: Vendor | null) => (vendor ? vendorName(vendor) : t('usage.v.unattributed'));
const processed = (u: { inputTokens: number; outputTokens: number }) => u.inputTokens + u.outputTokens;

/** The share of the whole a part is: by API value when there is any, else by tokens. */
function shareOf(part: { value: number; tokens: number }, whole: { value: number; tokens: number }) {
  if (whole.value > 0) return part.value / whole.value;
  return whole.tokens > 0 ? part.tokens / whole.tokens : 0;
}

/** A round top for the scale: 1, 2, 2.5 or 5 times a power of ten, at least the largest step. */
export function niceTop(max: number): number {
  if (!(max > 0)) return 1;
  const power = 10 ** Math.floor(Math.log10(max));
  const f = max / power;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * power;
}

/** Decimals that write every line of a money scale exactly: none for whole dollars from 10 up, else at least cents. */
export function scaleDigits(top: number): number {
  const exact = (d: number) => [top, top / 2].every((v) => Math.abs(Math.round(v * 10 ** d) - v * 10 ** d) < 1e-6);
  if (top >= 10 && exact(0)) return 0;
  return [2, 3, 4].find(exact) ?? 4;
}

/** Step `i`'s name, on the clock the engine cut the steps with (not today's), so a day never moves across a clock change. */
export function stepWords(line: UsageHistory['timeline'], i: number, long = false): string {
  const hourly = line.step < 86_400_000;
  const options: Intl.DateTimeFormatOptions = hourly
    ? long ? { weekday: 'short', hour: 'numeric', minute: '2-digit' } : { hour: 'numeric', minute: '2-digit' }
    : long ? { weekday: 'short', day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short' };
  return new Intl.DateTimeFormat(lang(), { ...options, timeZone: 'UTC' }).format(new Date(line.start + i * line.step + line.utcOffset));
}

/** One AI's mark, or the plain swatch of replies whose helpers blended two AIs. */
function Mark(props: { vendor: Vendor | null }) {
  return <Show when={props.vendor} fallback={<span class="mk use-none" aria-hidden="true" />}>{(v) => <VendorMark vendor={v()} />}</Show>;
}

/** API value (or tokens) per step, one stacked column per hour or day, each AI in its own colour. The pointer or the arrow
 * keys read one step; the Day breakdown below holds the same numbers as a table. */
function Timeline(props: { report: UsageHistory; measure: Measure }) {
  const line = () => props.report.timeline;
  const hourly = () => line().step < 86_400_000;
  const series = createMemo(() => [...line().series].sort((a, b) => order(a.vendor) - order(b.vendor)));
  const at = (s: UsageHistory['timeline']['series'][number], i: number) => (props.measure === 'cost' ? s.apiValueUsd[i] : s.tokens[i]) ?? 0;
  const totals = createMemo(() => Array.from({ length: line().steps }, (_, i) => series().reduce((sum, s) => sum + at(s, i), 0)));
  const top = createMemo(() => niceTop(Math.max(0, ...totals())));
  const write = (v: number) => (props.measure === 'cost' ? money(v, scaleDigits(top())) : compact(v));
  const exact = (v: number) => (props.measure === 'cost' ? money(v) : compact(v));
  const ticks = createMemo(() => {
    const n = line().steps;
    return [...new Set([0, Math.round((n - 1) / 3), Math.round((2 * (n - 1)) / 3), n - 1])];
  });
  const [active, setActive] = createSignal<number>();
  // The live line speaks only while the keys drive the chart; a pointer passing over it stays quiet.
  const [keys, setKeys] = createSignal(false);
  const pick = (i: number) => setActive(Math.max(0, Math.min(line().steps - 1, i)));
  const spot = () => active() ?? 0;
  const told = () => {
    const i = active();
    if (i === undefined || !keys()) return '';
    const parts = series().map((s) => `${aiName(s.vendor)} ${exact(at(s, i))}`);
    return `${stepWords(line(), i, true)}: ${parts.join(', ')}`;
  };
  return (
    <div class="use-chart">
      <div class="use-plot">
        <div class="use-grid" aria-hidden="true">
          <For each={[1, 0.5, 0]}>{(f) => <span style={{ bottom: `${f * 100}%` }}><b class="num">{write(top() * f)}</b></span>}</For>
        </div>
        <div
          class="use-cols"
          tabindex="0"
          role="group"
          aria-label={t(hourly() ? 'usage.v.chartHours' : 'usage.v.chartDays')}
          onPointerMove={(e) => {
            setKeys(false);
            const box = e.currentTarget.getBoundingClientRect();
            pick(Math.floor(((e.clientX - box.left) / Math.max(1, box.width)) * line().steps));
          }}
          onPointerLeave={(e) => { if (document.activeElement !== e.currentTarget) setActive(undefined); }}
          onFocus={() => { setKeys(true); if (active() === undefined) pick(line().steps - 1); }}
          onBlur={() => setActive(undefined)}
          onKeyDown={(e) => {
            const i = active() ?? line().steps - 1;
            const to = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: line().steps - 1 }[e.key];
            if (to === undefined) return;
            e.preventDefault();
            setKeys(true);
            pick(to);
          }}
        >
          <For each={totals()}>
            {(total, i) => (
              <div class="use-col" classList={{ on: active() === i(), dim: active() !== undefined && active() !== i() }}>
                <Show when={total > 0}>
                  <div class="use-stack" style={{ height: `${(total / top()) * 100}%` }}>
                    <For each={series()}>
                      {(s) => <Show when={at(s, i()) > 0}><i class={`use-seg ${s.vendor ?? 'none'}`} style={{ 'flex-grow': at(s, i()) }} /></Show>}
                    </For>
                  </div>
                </Show>
              </div>
            )}
          </For>
        </div>
        <Show when={active() !== undefined}>
          <div class="use-tip" classList={{ left: spot() >= line().steps / 2 }} style={{ '--at': String((spot() + 0.5) / line().steps) }} aria-hidden="true">
            <b>{stepWords(line(), spot(), true)}</b>
            <For each={series()}>
              {(s) => (
                <span class="use-tip-row">
                  <span class="vm"><Mark vendor={s.vendor} />{aiName(s.vendor)}</span>
                  <span class="num">{exact(at(s, spot()))}</span>
                </span>
              )}
            </For>
            <Show when={series().length > 1}>
              <span class="use-tip-row total"><span>{t('usage.v.stepTotal')}</span><span class="num">{exact(totals()[spot()] ?? 0)}</span></span>
            </Show>
          </div>
        </Show>
        <span class="sr-only" aria-live="polite">{told()}</span>
      </div>
      <div class="use-x" aria-hidden="true">
        <For each={ticks()}>
          {(i) => <span style={{ left: `${((i + 0.5) / line().steps) * 100}%` }} classList={{ first: i === 0, last: i === line().steps - 1 }}>{stepWords(line(), i)}</span>}
        </For>
      </div>
      <Show when={series().length > 1}>
        <ul class="use-legend">
          <For each={series()}>{(s) => <li class="vm"><Mark vendor={s.vendor} />{aiName(s.vendor)}</li>}</For>
        </ul>
      </Show>
    </div>
  );
}

/** One figure: its name above, the number, and an optional quiet line. */
function Figure(props: { label: string; value: string; note?: string }) {
  return (
    <div class="use-fig">
      <dt>{props.label}</dt>
      <dd class="num">{props.value}</dd>
      <Show when={props.note}><dd class="use-fig-note">{props.note}</dd></Show>
    </div>
  );
}

const KINDS = [
  ['inputUsd', 'usage.v.kind.input'],
  ['cacheReadUsd', 'usage.v.kind.cacheRead'],
  ['cacheWriteUsd', 'usage.v.kind.cacheWrite'],
  ['outputUsd', 'usage.v.kind.output'],
  ['otherUsd', 'usage.v.kind.other'],
] as const satisfies readonly (readonly [keyof UsageTotals['cost'], Key])[];

/** The whole API value as one bar split by kind of token, named in the list under it. */
function Kinds(props: { total: UsageTotals }) {
  const parts = () => KINDS.map(([field, key], index) => ({ index, key, usd: props.total.cost[field] })).filter((p) => p.usd > 0);
  const whole = () => parts().reduce((sum, p) => sum + p.usd, 0) || 1;
  return (
    <div class="use-kinds">
      <div class="use-split" aria-hidden="true">
        <For each={parts()}>{(p) => <i class={`k${p.index}`} style={{ 'flex-grow': p.usd }} />}</For>
      </div>
      <ul>
        <For each={parts()}>
          {(p) => (
            <li>
              <i class={`use-key k${p.index}`} aria-hidden="true" />
              <span>{t(p.key)}</span>
              <span class="num">{money(p.usd)}</span>
              <span class="num use-quiet">{percent(p.usd / whole())}</span>
            </li>
          )}
        </For>
      </ul>
    </div>
  );
}

interface Row {
  key: string;
  name: JSX.Element;
  note?: string;
  value: number;
  tokens: number;
  open?: () => void;
}

function Breakdown(props: { report: UsageHistory; by: By; projects: Project[]; onOpen?: (id: string, projectId: string | null) => void }) {
  const projectName = (id: string | null) => (id == null ? t('usage.v.chat') : props.projects.find((p) => p.id === id)?.name ?? t('usage.v.removedProject'));
  const whole = () => ({ value: props.report.total.apiValueUsd, tokens: processed(props.report.total) });
  const rows = createMemo<Row[]>(() => {
    const r = props.report;
    if (props.by === 'model') {
      return r.models.map((m) => ({
        key: `${m.vendor}:${m.model}`,
        name: <span class="vm"><Mark vendor={m.vendor} />{m.model ? prettyModel(m.model) : t('usage.v.unknownModel')}</span>,
        note: aiName(m.vendor),
        value: m.usage.apiValueUsd,
        tokens: processed(m.usage),
      }));
    }
    if (props.by === 'project') {
      const sums = new Map<string | null, { value: number; tokens: number }>();
      for (const row of r.rows) {
        const sum = sums.get(row.projectId) ?? { value: 0, tokens: 0 };
        sum.value += row.usage.apiValueUsd;
        sum.tokens += processed(row.usage);
        sums.set(row.projectId, sum);
      }
      return [...sums]
        .sort(([, a], [, b]) => b.value - a.value || b.tokens - a.tokens)
        .map(([id, sum]) => ({ key: id ?? '', name: projectName(id), ...sum }));
    }
    if (props.by === 'day') {
      const line = r.timeline;
      return Array.from({ length: line.steps }, (_, i) => ({
        key: String(i),
        name: stepWords(line, i, true),
        value: line.series.reduce((sum, s) => sum + (s.apiValueUsd[i] ?? 0), 0),
        tokens: line.series.reduce((sum, s) => sum + (s.tokens[i] ?? 0), 0),
      }))
        .filter((row) => row.value > 0 || row.tokens > 0)
        .reverse();
    }
    return r.top.map((c) => ({
      key: c.id,
      name: c.title.trim() || t('usage.v.untitled'),
      note: projectName(c.projectId),
      value: c.usage.apiValueUsd,
      tokens: processed(c.usage),
      open: props.onOpen ? () => props.onOpen!(c.id, c.projectId) : undefined,
    }));
  });
  return (
    <table class="use-table">
      <thead>
        <tr>
          <th scope="col">{t(props.by === 'day' && props.report.timeline.step < 86_400_000 ? 'usage.v.by.hour' : `usage.v.by.${props.by}`)}</th>
          <th scope="col" class="n">{t('usage.v.col.value')}</th>
          <th scope="col" class="n">{t('usage.v.col.share')}</th>
          <th scope="col" class="n">{t('usage.v.col.tokens')}</th>
        </tr>
      </thead>
      <tbody>
        <For each={rows()}>
          {(row) => (
            <tr>
              <th scope="row">
                <Show when={row.open} fallback={<span class="use-name">{row.name}</span>}>
                  {(open) => (
                    <button type="button" class="use-name use-open" title={t('usage.v.open')} onClick={() => open()()}>
                      {row.name}
                    </button>
                  )}
                </Show>
                <Show when={row.note}><span class="use-quiet">{row.note}</span></Show>
              </th>
              <td class="n num">{money(row.value)}</td>
              <td class="n num use-quiet">{percent(shareOf(row, whole()))}</td>
              <td class="n num">{compact(row.tokens)}</td>
            </tr>
          )}
        </For>
      </tbody>
    </table>
  );
}

export function UsageSection(props: { projects: Project[]; onOpenConversation?: (id: string, projectId: string | null) => void }) {
  const title = createUniqueId();
  const [period, setPeriod] = createSignal<UsageWindow>('30d');
  const [vendor, setVendor] = createSignal<Vendor | ''>('');
  const [project, setProject] = createSignal('');
  const [measure, setMeasure] = createSignal<Measure>('cost');
  const [by, setBy] = createSignal<By>('model');
  // Read when the section opens and on each filter; a failed read is null, so the section can offer Try again.
  const [report, { refetch }] = createResource(
    () => [period(), vendor(), project()] as const,
    async ([w, v, p]) => {
      try { return await api.usageHistory(w, v || undefined, p || undefined); }
      catch { return null; }
    },
  );
  // The last good report stays while the next one is read, dimmed, so the page does not jump on every filter.
  const shown = () => report.latest ?? undefined;
  const notes = (r: UsageHistory) => {
    const out: string[] = [];
    if (r.total.unpricedReplies) out.push(t('usage.v.unpriced', { n: r.total.unpricedReplies }));
    if (r.total.partialReplies) out.push(t('usage.v.partial', { n: r.total.partialReplies }));
    if (r.total.mixedReplies) out.push(t('usage.v.mixed', { n: r.total.mixedReplies }));
    if (r.unreadableConversations) out.push(t('usage.v.unreadable', { n: r.unreadableConversations }));
    return out;
  };
  return (
    <section class="use" aria-labelledby={title} aria-busy={report.loading}>
      <h3 class="st-title use-title" id={title}>{t('usage.v.title')}</h3>
      <div class="use-bar">
        <Segmented id="use-period" label={t('usage.v.period')} value={period()} options={PERIODS.map(([w, key]): [UsageWindow, string] => [w, t(key)])} onPick={setPeriod} bare />
        <select class="pill" aria-label={t('usage.v.ai')} value={vendor()} onChange={(e) => setVendor(e.currentTarget.value as Vendor | '')}>
          <option value="">{t('usage.v.allAis')}</option>
          <For each={AIS}>{(v) => <option value={v}>{vendorName(v)}</option>}</For>
        </select>
        <select class="pill" aria-label={t('usage.v.project')} value={project()} onChange={(e) => setProject(e.currentTarget.value)}>
          <option value="">{t('usage.v.allProjects')}</option>
          <For each={props.projects}>{(p) => <option value={p.id}>{p.name}</option>}</For>
        </select>
      </div>
      <Show when={shown()} fallback={
        <Show when={report.loading} fallback={
          <div class="use-state" role="alert">
            <p>{t('usage.v.error')}</p>
            <button type="button" class="btn" onClick={() => void refetch()}>{t('usage.v.retry')}</button>
          </div>
        }>
          <p class="hint use-state" role="status">{t('usage.v.loading')}</p>
        </Show>
      }>
        {(r) => (
          <div class="use-body" classList={{ stale: report.loading }}>
            <Show when={r().total.replies > 0} fallback={<p class="hint use-state" role="status">{t('usage.v.empty')}</p>}>
              <Group>
                <div class="use-hero">
                  <p class="use-big num">{money(r().total.apiValueUsd)}</p>
                  <p class="use-sub">{t('usage.v.summary', { n: r().conversations, tokens: compact(processed(r().total)) })}</p>
                  <ul class="use-ais">
                    <For each={r().vendors}>
                      {(row) => (
                        <li>
                          <span class="vm use-ai"><Mark vendor={row.vendor} />{aiName(row.vendor)}</span>
                          <span class="num use-ai-value">{money(row.usage.apiValueUsd)}</span>
                          <span class="use-quiet use-ai-line">
                            {t('usage.v.aiLine', {
                              n: row.conversations,
                              share: percent(shareOf({ value: row.usage.apiValueUsd, tokens: processed(row.usage) }, { value: r().total.apiValueUsd, tokens: processed(r().total) })),
                              tokens: compact(processed(row.usage)),
                            })}
                          </span>
                        </li>
                      )}
                    </For>
                  </ul>
                  <p class="hint">{t('usage.apiValue')}</p>
                </div>
              </Group>
              <Group title={t(r().timeline.step < 86_400_000 ? 'usage.v.byHour' : 'usage.v.byDay')}>
                <div class="use-pad">
                  <div class="use-head">
                    <Segmented id="use-measure" label={t('usage.v.measure')} value={measure()} options={[['cost', t('usage.v.cost')], ['tokens', t('usage.v.tokens')]] satisfies [Measure, string][]} onPick={setMeasure} bare />
                  </div>
                  <Timeline report={r()} measure={measure()} />
                </div>
              </Group>
              <div class="use-two">
                <Group title={t('usage.v.tokens')}>
                  <dl class="use-figs">
                    <Figure label={t('usage.v.processed')} value={compact(processed(r().total))} />
                    <Figure
                      label={t('usage.v.cacheRead')}
                      value={compact(r().total.cacheReadTokens)}
                      note={r().total.cacheHitShare != null ? t('usage.v.hitShare', { share: percent(r().total.cacheHitShare!) }) : undefined}
                    />
                    <Figure label={t('usage.v.fresh')} value={compact(Math.max(0, r().total.inputTokens - r().total.cacheReadTokens - r().total.cacheWriteTokens))} />
                    <Figure label={t('usage.v.cacheWrite')} value={compact(r().total.cacheWriteTokens)} />
                    <Figure label={t('usage.v.output')} value={compact(r().total.outputTokens)} />
                    <Figure label={t('usage.v.savings')} value={money(r().total.cacheSavingsUsd)} />
                  </dl>
                </Group>
                <Group title={t('usage.v.costByKind')}>
                  <Kinds total={r().total} />
                </Group>
              </div>
              <Group title={t('usage.v.breakdown')}>
                <div class="use-pad">
                  <div class="use-head">
                    <Segmented
                      id="use-by"
                      label={t('usage.v.breakdown')}
                      value={by()}
                      options={(['model', 'project', 'day', 'conversation'] as const).map((b): [By, string] => [b, t(b === 'day' && r().timeline.step < 86_400_000 ? 'usage.v.by.hour' : `usage.v.by.${b}`)])}
                      onPick={setBy}
                      bare
                    />
                  </div>
                  <Breakdown report={r()} by={by()} projects={props.projects} onOpen={props.onOpenConversation} />
                  <Show when={by() === 'conversation'}><p class="hint">{t('usage.v.topNote', { n: r().top.length })}</p></Show>
                </div>
              </Group>
              <div class="use-notes">
                <For each={notes(r())}>{(text) => <p class="hint">{text}</p>}</For>
                <p class="hint">{t('usage.v.howCounted')}</p>
              </div>
            </Show>
          </div>
        )}
      </Show>
    </section>
  );
}
