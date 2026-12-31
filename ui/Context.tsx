import { createEffect, createSignal, For, on, Show } from 'solid-js';
import { api, type ContextFill, type Vendor } from './api.ts';
import { near, partsOf, percentOf } from './context.ts';
import { amount, catalogName, t } from './i18n.ts';
import { en, type Key } from './locales/en.ts';
import { TopMeter } from './TopMeter.tsx';
import { UsedRow } from './ToolsLine.tsx';

type Used = Awaited<ReturnType<typeof api.toolsUsed>>;
/** The rows in sight before the rest folds. */
const FIRST = 6;

/** A thin bar and a percent: how full the open conversation's own agent's context is (only words until the CLI has
 * said both numbers). A click opens what fills it, as far as the CLI counts it, and "Compact now", which hands the
 * conversation to the CLI's own compaction (task 190). Under them, the tools the AI used and why, in its own
 * words, the makers' own tools that are on, and recorded catalog use and current selections, each opening its Catalog detail. The panel is in the page only while open, and refreshes when opened or work finishes: no timer, no new process.
 * `vendor` is that agent's: Antigravity has no compaction Faber can start, so its panel says what to do instead. */
export function ContextMeter(props: { id: string; vendor?: Vendor; fill?: ContextFill; busy: boolean; onFail: (err: unknown) => void; onCatalog?: (id: string) => void }) {
  const [tools, setTools] = createSignal<[string, string, boolean][] | null>();
  const [used, setUsed] = createSignal<Used | null>();
  let request = 0;
  const refresh = () => {
    const current = ++request;
    setTools();
    void api.toolsUsed(props.id).then(
      (list) => current === request && setUsed(list),
      () => current === request && setUsed(null),
    );
    void api.toolsInUse(props.id).then(
      (list) => current === request && setTools(list),
      () => current === request && setTools(null),
    );
  };
  const pct = () => (props.fill ? percentOf(props.fill) : 0);
  const canCompact = () => props.vendor !== 'gemini';
  const tip = () => props.fill && t(canCompact() ? 'ctx.tip' : 'ctx.tipNoSum', { used: amount(props.fill.used, 0), window: amount(props.fill.window, 0) });
  const read = () => {
    // Only Claude Code counts the parts; they arrive as an event and fill the list in place.
    void api.contextParts(props.id).catch(() => {});
    refresh();
  };
  const why = (job: string, used: boolean) => {
    const key = `catalog.job.${job}`;
    const status = t(used ? 'ctx.toolsUsed' : 'ctx.toolsSelected');
    return key in en ? `${status} · ${t(key as Key)}` : status;
  };
  const UsedTools = ({ close: shut }: { close: (back: boolean) => void }) => {
    const rows = () => used()?.[0] ?? [];
    const on = () => (used()?.[1] ?? []).map((key) => `ctx.on.${key}`).filter((key) => key in en).map((key) => t(key as Key));
    return (
      <Show when={used() !== undefined}>
        <section class="ctx-tools" aria-labelledby="ctx-used-head">
          <h3 class="ctx-head" id="ctx-used-head">{t('ctx.used')}</h3>
          <Show when={rows().length} fallback={<p class="ctx-none">{t(used() === null ? 'ctx.usedError' : 'ctx.usedNone')}</p>}>
            <ul class="ctx-used"><For each={rows().slice(0, FIRST)}>{(row) => <UsedRow row={row} onCatalog={(id) => { shut(false); props.onCatalog?.(id); }} />}</For></ul>
            <Show when={rows().length > FIRST}>
              <details class="disclosure"><summary>{t('ctx.usedOthers', { n: rows().length - FIRST })}</summary><ul class="ctx-used"><For each={rows().slice(FIRST)}>{(row) => <UsedRow row={row} onCatalog={(id) => { shut(false); props.onCatalog?.(id); }} />}</For></ul></details>
            </Show>
          </Show>
          <Show when={on().length}>
            <p class="ctx-why ctx-on"><b>{t('ctx.on')}</b> {on().join(' · ')}</p>
          </Show>
        </section>
      </Show>
    );
  };
  const Activity = (panel: { close: (back: boolean) => void }) => {
    createEffect(on([() => props.id, () => props.busy], refresh, { defer: true }));
    return (
      <Show when={tools() === null || tools()?.length}>
        <section class="ctx-tools" aria-labelledby="ctx-tools-head">
          <h3 class="ctx-head" id="ctx-tools-head">{t('ctx.tools')}</h3>
          <Show when={tools()?.length} fallback={<p class="ctx-none">{t('ctx.toolsError')}</p>}>
            <ul class="ctx-kit">
              <For each={tools() ?? []}>
                {([id, job, used]) => (
                  <li>
                    <button type="button" class="link ctx-tool" title={t('ctx.toolsOpen', { name: catalogName(id) })} onClick={() => { panel.close(false); props.onCatalog?.(id); }}>
                      {catalogName(id)}
                    </button>
                    <span class="ctx-why">{why(job, used)}</span>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </section>
      </Show>
    );
  };
  return (
    <TopMeter
      panel="ctx-panel"
      title={t('ctx.title')}
      tip={[tip(), t('ctx.tipTools')].filter(Boolean).join(' ')}
      testid="context"
      near={!!props.fill && near(props.fill)}
      onOpen={read}
      face={<Show when={props.fill} fallback={<span class="ctx-pct">{t('ctx.face')}</span>}>
        <span class="ctx-track" aria-hidden="true"><span style={{ width: `${pct()}%` }} /></span>
        <span class="ctx-pct">{t('ctx.share', { pct: pct() })}</span>
      </Show>}
    >
      {(close) => <>
        <Show when={tip()}><p class="ctx-sum">{tip()}</p></Show>
        <Show when={partsOf(props.id)?.length}>
          <dl class="ctx-parts">
            <For each={partsOf(props.id)}>
              {(part) => (
                <div>
                  <dt>{t(part.key as Key)}</dt>
                  <dd>{amount(part.tokens, 0)}</dd>
                </div>
              )}
            </For>
          </dl>
        </Show>
        <UsedTools close={close} />
        <Activity close={close} />
        <Show when={canCompact() && props.fill}>
          <div class="ctx-act">
            <button type="button" class="btn" disabled={props.busy} onClick={() => { close(true); void api.compactNow(props.id).catch(props.onFail); }}>
              {t('ctx.compact')}
            </button>
            <span class="ctx-hint">{t(props.busy ? 'ctx.compactBusy' : 'ctx.compactHint')}</span>
          </div>
        </Show>
      </>}
    </TopMeter>
  );
}
