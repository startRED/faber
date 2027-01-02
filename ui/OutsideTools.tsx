import { createMemo, createResource, createSignal, For, Show } from 'solid-js';
import { api, type OutsideTool, type OwnServerDraft } from './api.ts';
import { failureText, t } from './i18n.ts';
import { vendorName } from './models.ts';
import { matches } from './sidebar.ts';

/** What the AI programs have of their own, which no conversation here gets. Each comes in as a copy, by the person's click. */
export function OutsideTools(props: { revision: number; query?: string; onOpen: (id: string) => void; onForm: (draft: OwnServerDraft) => void; onServers: () => void }) {
  const [list, { refetch }] = createResource(() => props.revision, () => api.outsideTools());
  const [busy, setBusy] = createSignal<string>();
  const [said, setSaid] = createSignal<{ text: string; bad?: boolean }>();
  const kind = (row: OutsideTool) => t(row.kind === 'command' ? 'catalog.outside.command' : row.kind === 'hooks' ? 'catalog.outside.hooks' : `catalog.kind.${row.kind}`);
  const shown = createMemo(() => (list.error ? [] : (list() ?? [])).filter((row) => !props.query?.trim() || matches(`${row.name} ${row.note ?? ''} ${row.from ?? ''} ${kind(row)}`, props.query)));
  const facts = (row: OutsideTool) => [
    kind(row), ...row.vendors.map(vendorName), ...(row.from ? [t('catalog.outside.from', { name: row.from })] : []),
    ...(row.programs && row.kind !== 'hooks' && row.kind !== 'plugin' ? [t('catalog.outside.programs')] : []),
    ...(row.needs.length ? [t('catalog.outside.needs', { names: row.needs.join(', ') })] : []),
  ].join(' · ');
  const see = (here: string) => (here.startsWith('own-') ? props.onServers() : props.onOpen(here));
  const bring = async (row: OutsideTool) => {
    if (busy()) return;
    setBusy(row.id);
    setSaid(undefined);
    try {
      const done = await api.outsideBring(row.id);
      if (done.form) return props.onForm({ name: done.form.name, command: done.form.command ?? '', args: done.form.args ?? [], env: done.form.env ?? {}, url: done.form.url ?? '', headers: done.form.headers ?? {}, use: '' });
      await refetch();
      setSaid({ text: t('catalog.outside.brought', { name: row.name }) });
    } catch (error) {
      setSaid({ text: failureText(error), bad: true });
    } finally {
      setBusy(undefined);
    }
  };
  return <section data-outside-tools>
    <p class="hint">{t('catalog.outside.about')}</p>
    <Show when={list.loading && !list.latest}><p role="status">{t('catalog.loading')}</p></Show>
    <Show when={list.error}><p role="alert">{failureText(list.error)}</p><button type="button" class="btn" onClick={() => void refetch()}>{t('catalog.retry')}</button></Show>
    <Show when={said()}>{(one) => <p class="hint" classList={{ note: one().bad, err: one().bad }} role={one().bad ? 'alert' : 'status'} data-outside-said>{one().text}</p>}</Show>
    <Show when={!list.loading && !list.error && !shown().length}><p class="hint" role="status">{t(props.query?.trim() ? 'catalog.noMatch' : 'catalog.outside.none')}</p></Show>
    <ul class="catalog-source-list"><For each={shown()}>{(row) => <li data-outside-tool={row.id}>
      <div><span>{row.name}</span><span class="hint">{facts(row)}</span><Show when={row.note}><span class="hint">{row.note}</span></Show></div>
      <Show when={row.here} fallback={<Show when={row.kind !== 'plugin' && row.kind !== 'hooks'} fallback={<span class="hint">{t('catalog.outside.stays')}</span>}>
        <button type="button" class="btn secondary" data-outside-bring disabled={!!busy()} aria-busy={busy() === row.id} aria-label={`${t('catalog.outside.bring')}: ${row.name}`} onClick={() => void bring(row)}>{t('catalog.outside.bring')}</button>
      </Show>}>{(here) => <><span class="hint">{t('catalog.outside.here')}</span><button type="button" class="btn ghost" data-outside-see aria-label={`${t('catalog.outside.see')}: ${row.name}`} onClick={() => see(here())}>{t('catalog.outside.see')}</button></>}</Show>
    </li>}</For></ul>
  </section>;
}
