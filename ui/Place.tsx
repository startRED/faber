import { createSignal, type JSX, onCleanup, onMount, Show } from 'solid-js';
import { api, type PlacePlan, type PlaceStatus } from './api.ts';
import { Opt, Segmented } from './controls.tsx';
import { bytes, failureText, t } from './i18n.ts';
import { en, type Key } from './locales/en.ts';

// Where Faber itself is, in General > Storage: moving it to another disk, going back to the usual place, and deleting what the
// last move left behind. The move runs with Faber closed (src/desktop/place/mode.ts); here the person picks the folder, sees what
// goes and whether it fits, and says go.
type Target = { usual: boolean; folder: string | null };

/** The question opens at the end of the page: its buttons come into view, also once the size is there. */
const inView = (el: HTMLElement) => {
  const show = () => el.scrollIntoView({ block: 'nearest' });
  const watch = new ResizeObserver(show);
  watch.observe(el);
  onCleanup(() => watch.disconnect());
};

/** `children`: what depends on whether this Faber can move. */
export function FaberPlace(props: { children: (movable: () => boolean) => JSX.Element }) {
  const [place, setPlace] = createSignal<PlaceStatus>();
  const [target, setTarget] = createSignal<Target>();
  const [along, setAlong] = createSignal(true);
  const [plan, setPlan] = createSignal<PlacePlan>();
  const [busy, setBusy] = createSignal<'pick' | 'move' | 'remove'>();
  const [removing, setRemoving] = createSignal(false);
  const [left, setLeft] = createSignal<string[]>([]);
  const [error, setError] = createSignal<unknown>();
  let request = 0;
  const load = () => api.placeStatus().then(setPlace, setError);
  onMount(() => void load());
  onCleanup(() => { request++; });

  const measure = () => {
    const to = target();
    if (!to) return;
    const mine = ++request;
    setPlan(undefined);
    setError(undefined);
    api.placePlan(to.usual, along()).then(
      (found) => { if (mine === request) setPlan(found); },
      (failure) => { if (mine === request) setError(failure); },
    );
  };
  const act = async (what: NonNullable<ReturnType<typeof busy>>, work: () => Promise<unknown>) => {
    if (busy()) return;
    setBusy(what);
    setError(undefined);
    try {
      await work();
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(undefined);
    }
  };
  const aim = (to: Target | undefined) => {
    request++;
    setPlan(undefined);
    setError(undefined);
    setRemoving(false);
    setTarget(to);
    measure();
  };
  const pick = () => void act('pick', async () => {
    const folder = await api.placePick();
    if (folder !== null) aim({ usual: false, folder });
  });
  const go = () => {
    const to = target();
    if (to && plan()?.enough) void act('move', () => api.placeMove(to.usual, along()));
  };
  const remove = () => void act('remove', async () => {
    setLeft([]);
    setLeft(await api.placeRemoveOld());
    setRemoving(false);
    await load();
  });
  const old = () => place()?.old ?? [];
  const oldBytes = () => old().reduce((sum, one) => sum + one.bytes, 0);
  const why = () => {
    const { stopped, detail } = place()?.last ?? {};
    const key = `reason.place.${stopped}`;
    return stopped && key in en ? t(key as Key, { detail: detail ?? '' }) : '';
  };
  return (
    <>
      <Show when={place()?.movable}>
        <div class="storage-location store-move" aria-busy={!!busy()}>
          <Opt id="set-place" label={t('set.place')} hint={place()?.folder} more={t('set.place.more')}>
            <button type="button" class="btn" aria-disabled={!!busy()} aria-expanded={!!target()} onClick={pick}>{t('set.place.change')}</button>
            <Show when={place()?.custom}>
              <button type="button" class="btn" aria-disabled={!!busy()} onClick={() => { if (!busy()) aim({ usual: true, folder: null }); }}>{t('set.place.usual')}</button>
            </Show>
          </Opt>
          <Show when={target()}>
            {(to) => (
              <div class="store-ask" role="group" aria-label={t('set.place.change')} ref={inView}>
                <Show when={to().folder ?? plan()?.folder}>{(folder) => <p class="store-to">{t('set.place.to', { folder: folder() })}</p>}</Show>
                <Show when={place()?.program}>
                  <Segmented
                    id="set-place-take"
                    label={t('set.place.take')}
                    value={along() ? 'all' : 'data'}
                    options={[['all', t('set.place.takeAll')], ['data', t('set.place.takeData')]]}
                    onPick={(what) => { if (busy()) return; setAlong(what === 'all'); measure(); }}
                  />
                  <Show when={along() && !to().usual}><p class="hint">{t('set.place.programAway')}</p></Show>
                </Show>
                <Show when={!error()}>
                  <p role="status" classList={{ 'note err': plan()?.enough === false }}>
                    {plan() ? t(plan()!.enough ? 'set.place.fits' : 'set.place.tight', { size: bytes(plan()!.bytes), free: bytes(plan()!.free) }) : t('set.place.measuring')}
                  </p>
                </Show>
                <p class="hint">{t('set.place.note')}</p>
                <span class="store-ask-actions">
                  <button type="button" class="btn primary" aria-disabled={!!busy() || !plan()?.enough} onClick={go}>{t('set.place.go')}</button>
                  <button type="button" class="btn" aria-disabled={!!busy()} onClick={() => { if (!busy()) aim(undefined); }}>{t('set.storage.moveBack')}</button>
                </span>
              </div>
            )}
          </Show>
          <Show when={error()}>{(failure) => <p class="note err store-note" role="alert">{failureText(failure())}</p>}</Show>
          <Show when={why()}>
            <div class="store-note" role="status"><p class="hint">{t('set.place.stopped')} {why()}</p></div>
          </Show>
          <Show when={old().length > 0}>
            <Opt id="set-place-old" label={t('set.place.old')} hint={t('set.place.oldHint', { size: bytes(oldBytes()), folder: old().map((one) => one.folder).join(', ') })}>
              <button type="button" class="btn" aria-disabled={!!busy()} aria-expanded={removing()} onClick={() => { if (!busy()) { aim(undefined); setRemoving(true); } }}>{t('set.place.oldRemove')}</button>
            </Opt>
            <Show when={removing()}>
              <div class="store-ask" role="group" aria-label={t('set.place.old')} ref={inView}>
                <p class="hint" role="status">{busy() === 'remove' ? t('set.place.oldRemoving') : t('set.place.oldConfirm', { size: bytes(oldBytes()) })}</p>
                <span class="store-ask-actions">
                  <button type="button" class="btn danger" aria-disabled={!!busy()} onClick={remove}>{t('set.place.oldRemove')}</button>
                  <button type="button" class="btn" aria-disabled={!!busy()} onClick={() => { if (!busy()) setRemoving(false); }}>{t('set.storage.moveBack')}</button>
                </span>
              </div>
            </Show>
          </Show>
          <Show when={left().length > 0}><p class="note err store-note" role="alert">{t('set.place.oldLeft', { files: left().join(', ') })}</p></Show>
        </div>
      </Show>
      {props.children(() => place()?.movable === true)}
    </>
  );
}
