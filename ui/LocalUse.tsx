import { createSignal, For, onCleanup, Show } from 'solid-js';
import { api, type LocalMeasured, type LocalUse } from './api.ts';
import { amount, bytes, percent, t } from './i18n.ts';
import { everyWhileShown } from './idle.ts';
import { localFace, localSpeed, localStateLine, localStatus } from './local-model.ts';
import { TopMeter } from './TopMeter.tsx';

/** Between two looks at the PC. Each takes half a second of its own (`engine/src/engine/local/usage.rs`). */
const EVERY = 2000;

/** How fast the loaded model reads and writes, and how much of this PC it uses now. The PC is only looked at while this is on a
 * screen somebody sees: opening it starts the looks and closing it ends them. `wide` is the panel of Settings: the speeds large, with
 * the ones of the test until it reads or writes, beside the use of the PC. */
export function LocalUseFigures(props: { id: string; wide?: boolean; measured?: LocalMeasured | null }) {
  const [use, setUse] = createSignal<LocalUse>();
  let asking = false;
  let gone = false;
  const look = async () => {
    if (asking) return;
    asking = true;
    // A look that failed leaves nothing on the screen, never an old number that reads as the one of now.
    const now = await api.localUse().catch(() => null);
    asking = false;
    if (!gone) setUse(now?.id === props.id ? now : undefined);
  };
  void look();
  everyWhileShown(EVERY, () => void look());
  onCleanup(() => { gone = true; });
  const speeds = () => {
    const now = localStatus()?.id === props.id ? localStatus() : undefined;
    const [read, write] = [now?.read ?? props.measured?.read, now?.write ?? props.measured?.write];
    return (props.wide ? [['write', write], ['read', read]] as const : [['read', read], ['write', write]] as const).filter(([, speed]) => speed);
  };
  const rows = () => {
    const now = use();
    if (!now) return [];
    const part = (used: number, total: number) => ({ share: total ? used / total : 0, line: t('local.use.of', { used: bytes(used), total: bytes(total) }) });
    return [
      ...(now.card ? [
        { name: t('local.use.card'), share: now.card.percent / 100, line: '' },
        { name: t('local.use.cardMemory'), ...part(now.card.memory, now.card.memoryTotal) },
      ] : []),
      { name: t('local.use.processor'), share: now.processor / 100, line: '' },
      { name: t('local.use.memory'), ...part(now.memory, now.memoryTotal) },
    ];
  };
  return (
    <div class="local-use" classList={{ wide: props.wide }}>
      <Show when={speeds().length}>
        <dl class="ctx-parts local-speeds">
          <For each={speeds()}>{([way, speed]) => <div><dt>{t(`local.use.${way}`)}</dt><dd><Show when={props.wide} fallback={localSpeed(speed!)}><b class="display">{amount(speed!, speed! < 10 ? 1 : 0)}</b> {t('local.perSecond')}</Show></dd></div>}</For>
        </dl>
      </Show>
      <div class="local-using">
      <Show when={props.wide}><p>{t('local.use.now')}</p></Show>
      <Show when={use()} fallback={<p class="ctx-none">{t('local.use.looking')}</p>}>
        <dl class="local-loads">
          {/* By place, so a new reading moves the bar that is there. */}
          <For each={rows().map((row) => row.name)}>
            {(name) => {
              const row = () => rows().find((r) => r.name === name);
              const share = () => Math.min(1, Math.max(0, row()?.share ?? 0));
              return (
                <div>
                  <dt>{name}</dt>
                  <dd><Show when={row()?.line}><span class="local-of">{row()?.line}</span></Show> <Show when={!props.wide || !row()?.line}><span class="local-share">{percent(share())}</span></Show></dd>
                  <span class="meter" aria-hidden="true"><i style={{ 'clip-path': `inset(0 ${100 - Math.round(share() * 100)}% 0 0)` }} /></span>
                </div>
              );
            }}
          </For>
        </dl>
      </Show>
      </div>
    </div>
  );
}

/** The model on this PC in the top bar of a conversation that runs on it: what it does and how fast, there only while it is
 * loaded. A click shows what it uses of the PC and gives its memory back. */
export function LocalMeter(props: { id: string; name: string; busy: boolean; onFail: (err: unknown) => void; onFreed: () => void }) {
  const status = () => (localStatus()?.id === props.id ? localStatus() : undefined);
  const face = () => localFace(status());
  // Between two steps of a reply the model rests, and still cannot go.
  const working = () => props.busy || ['loading', 'reading', 'writing'].includes(status()?.state ?? '');
  return (
    <Show when={face()}>
      <TopMeter panel="local-panel" title={t('local.use.title')} tip={t('local.use.tip', { name: props.name, state: localStateLine(status()) })} testid="local-meter" face={<span class="ctx-pct">{face()}</span>}>
        {(close) => <>
          <p class="ctx-sum"><strong>{props.name}</strong><br />{localStateLine(status())}</p>
          <LocalUseFigures id={props.id} />
          <div class="ctx-act">
            <button type="button" class="btn" disabled={working()} onClick={() => {
              close(true);
              void api.stopLocalModel().then(props.onFreed, props.onFail);
            }}>{t('local.unload')}</button>
            <span class="ctx-hint">{t(working() ? 'local.use.freeBusy' : 'local.use.freeLine')}</span>
          </div>
        </>}
      </TopMeter>
    </Show>
  );
}
