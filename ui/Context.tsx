import { createSignal, For, Show } from 'solid-js';
import { api, type ContextFill, type Vendor } from './api.ts';
import { near, partsOf, percentOf } from './context.ts';
import { amount, catalogName, t } from './i18n.ts';
import { en, type Key } from './locales/en.ts';
import { TopMeter } from './TopMeter.tsx';

/** A thin bar and a percent: how full the open conversation's own agent's context is (the caller shows it once the CLI has
 * said both numbers). A click opens what fills it, as far as the CLI counts it, and "Compact now", which hands the
 * conversation to the CLI's own compaction (task 190). Under them, the catalog tools the agent has now, each opening its Catalog
 * detail. The panel is in the page only while open, and reads the tools once each time it opens: no timer, no new process.
 * `vendor` is that agent's: Antigravity has no compaction Faber can start, so its panel says what to do instead. */
export function ContextMeter(props: { id: string; vendor?: Vendor; fill: ContextFill; busy: boolean; onFail: (err: unknown) => void; onCatalog?: (id: string) => void }) {
  // Unread until the engine answers, so the empty line never flashes before a list.
  const [tools, setTools] = createSignal<[string, string][]>();
  const pct = () => percentOf(props.fill);
  const canCompact = () => props.vendor !== 'gemini';
  const tip = () => t(canCompact() ? 'ctx.tip' : 'ctx.tipNoSum', { used: amount(props.fill.used, 0), window: amount(props.fill.window, 0) });
  const read = () => {
    // Only Claude Code counts the parts; they arrive as an event and fill the list in place.
    void api.contextParts(props.id).catch(() => {});
    const id = props.id;
    setTools();
    void api.toolsInUse(id).then((list) => props.id === id && setTools(list), () => setTools([]));
  };
  // The job group the item was picked for, in the Catalog's own words; a part the catalog does not group says nothing.
  const why = (job: string) => {
    const key = `catalog.job.${job}`;
    return key in en ? t('ctx.toolsWhy', { job: t(key as Key) }) : '';
  };
  return (
    <TopMeter
      panel="ctx-panel"
      title={t('ctx.title')}
      tip={tip()}
      testid="context"
      near={near(props.fill)}
      onOpen={read}
      face={<>
        <span class="ctx-track" aria-hidden="true"><span style={{ width: `${pct()}%` }} /></span>
        <span class="ctx-pct">{t('ctx.share', { pct: pct() })}</span>
      </>}
    >
      {(close) => <>
        <p class="ctx-sum">{tip()}</p>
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
        <Show when={tools()}>
          {(list) => (
            <section class="ctx-tools" aria-labelledby="ctx-tools-head">
              <h3 class="ctx-head" id="ctx-tools-head">{t('ctx.tools')}</h3>
              <Show when={list().length} fallback={<p class="ctx-none">{t('ctx.toolsNone')}</p>}>
                <ul class="ctx-kit">
                  <For each={list()}>
                    {([id, job]) => (
                      <li>
                        <button type="button" class="link ctx-tool" title={t('ctx.toolsOpen', { name: catalogName(id) })} onClick={() => { close(false); props.onCatalog?.(id); }}>
                          {catalogName(id)}
                        </button>
                        <Show when={why(job)}>{(text) => <span class="ctx-why">{text()}</span>}</Show>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
            </section>
          )}
        </Show>
        <Show when={canCompact()}>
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
