import { createEffect, createMemo, createResource, createSignal, For, on, Show } from 'solid-js';
import { api, type Project } from './api.ts';
import { McpServers } from './McpServers.tsx';
import { vendorName } from './models.ts';
import { matches as holds } from './sidebar.ts';
import { catalogName, failureText, fromEngine, t } from './i18n.ts';

/** File discovery, not an invented live CLI report. External installs stay read-only. */
export function CatalogInventory(props: { revision: number; projectId?: string; projects: Project[]; query?: string; catalogMatches?: number; status?: (id: string) => string | undefined; serverStatus?: (name: string) => string | undefined; available?: (name: string) => boolean; onProject: (id: string) => void; onOpen: (id: string) => void; onBrowse: () => void }) {
  const [retry, setRetry] = createSignal(0);
  const [error, setError] = createSignal<string>();
  const [lists] = createResource(() => ({ project: props.projectId, revision: props.revision, retry: retry() }), async ({ project }) => { setError(undefined); try { return await api.toolsInventory(project); } catch (err) { setError(failureText(err)); return []; } });
  const [page, setPage] = createSignal(0);
  const [servers, setServers] = createSignal({ total: 0, matching: 0, ready: false });
  createEffect(on(() => [props.query, props.projectId, props.revision], () => setPage(0)));
  const filtered = createMemo(() => {
    const query = props.query?.trim() ?? '';
    return (lists() ?? []).map((list) => ({ ...list, rows: list.rows.filter((row) => !query ||
      holds(`${row.name} ${row.catalogId ? catalogName(row.catalogId) : ''} ${t(`catalog.kind.${row.kind}`)} ${t(`set.mcp.source.${row.source}`)} ${row.location === 'pluginRecord' ? t('catalog.pluginRecord') : row.location}`, query)) }));
  });
  const count = () => Math.max(0, ...filtered().map((list) => list.rows.length));
  const matches = () => (props.catalogMatches ?? 0) + filtered().reduce((n, list) => n + list.rows.length, 0) + (props.projectId ? servers().matching : 0);
  // A source that could not be read is named and offers another try; what a folder list can never show is one line at the end.
  const broken = (issue: { reason: string }) => issue.reason === 'unavailable' || issue.reason === 'unreadable';
  const some = (list: { rows: unknown[]; issues: { reason: string }[] }) => list.rows.length > 0 || list.issues.some(broken);
  /** The AIs with nothing to list share one line. */
  const empty = () => filtered().filter((list) => !some(list)).map((list) => vendorName(list.vendor));
  const unavailable = () => lists()?.some((list) => list.issues.some(broken));
  const ready = () => !lists.loading && (!props.projectId || servers().ready);
  return <section class="catalog-inventory" data-catalog-inventory>
    <Show when={ready() && !error() && !unavailable() && !matches()}><div class="catalog-empty" role="status"><p>{t(props.query?.trim() ? 'catalog.noMatch' : 'catalog.emptyInstalled')}</p><Show when={!props.query?.trim()}><button type="button" class="btn primary" onClick={props.onBrowse}>{t('catalog.browse')}</button></Show></div></Show>
    <h2>{t('catalog.cliSees')}</h2>
    <p class="hint">{t('catalog.discovery')}</p>
    <label class="catalog-project">{t('catalog.project')}<select class="field" aria-label={t('catalog.project')} value={props.projectId ?? ''} onChange={(e) => { props.onProject(e.currentTarget.value); setPage(0); }}>
      <option value="">{t('catalog.personOnly')}</option><For each={props.projects}>{(project) => <option value={project.id}>{project.name}</option>}</For>
    </select></label>
    <Show when={lists.loading}><p role="status">{t('catalog.loading')}</p></Show>
    <Show when={error()}><p role="alert">{error()}</p><button class="btn" onClick={() => setRetry(retry() + 1)}>{t('catalog.retry')}</button></Show>
    <Show when={unavailable() && !error()}><button class="btn" onClick={() => setRetry(retry() + 1)}>{t('catalog.retry')}</button></Show>
    <For each={filtered().filter(some)}>{(list) => <section data-inventory-vendor={list.vendor}>
      <h3>{vendorName(list.vendor)}</h3>
      <ul class="catalog-source-list"><For each={list.rows.slice(page() * 48, (page() + 1) * 48)}>{(row) => <li data-inventory-source={row.source}>
        <div><Show when={row.catalogId} fallback={<span>{row.name}</span>}>{(id) => <button class="link" onClick={() => props.onOpen(id())}>{catalogName(id())}</button>}</Show><span class="hint">{t(`catalog.kind.${row.kind}`)} · {t(`set.mcp.source.${row.source}`)}</span></div>
        <span class="catalog-location">{row.location === 'pluginRecord' ? t('catalog.pluginRecord') : row.location}</span><Show when={row.linked}><span class="hint" data-inventory-linked>{t('catalog.linked')}</span></Show><Show when={row.status || (row.catalogId && props.status?.(row.catalogId))} fallback={<Show when={row.enabled !== undefined}><span class="hint">{t(row.enabled ? 'catalog.on' : 'catalog.off')}</span></Show>}>{(status) => <span class="hint">{fromEngine(status())}</span>}</Show>
      </li>}</For></ul>
      <For each={list.issues.filter(broken)}>{(issue) => <p class="hint" data-inventory-issue>{t(`set.mcp.source.${issue.source}`)} · {t(`catalog.kind.${issue.kind}`)}: {t(`catalog.issue.${issue.reason as 'unavailable' | 'unreadable'}`)}</p>}</For>
    </section>}</For>
    <Show when={!props.query?.trim() && empty().length}><p class="hint" data-inventory-none>{t('catalog.noneFound', { names: empty().join(', ') })}</p></Show>
    <Show when={lists()?.some((list) => list.issues.some((issue) => !broken(issue)))}><p class="hint" data-inventory-issue>{t('catalog.issue.unsupported')}</p></Show>
    <Show when={count() > 48}><nav class="catalog-pages" aria-label={t('catalog.pages')}><button class="btn" disabled={!page()} onClick={() => setPage(page() - 1)}>{t('catalog.previous')}</button><span>{t('catalog.page', { n: page() + 1, total: Math.ceil(count() / 48) })}</span><button class="btn" disabled={(page() + 1) * 48 >= count()} onClick={() => setPage(page() + 1)}>{t('catalog.next')}</button></nav></Show>
    <Show when={props.projectId}><h3>{t('catalog.reportedServers')}</h3><McpServers query={props.query} status={props.serverStatus} available={props.available} onCount={setServers} revision={props.revision + retry()} projectId={props.projectId} projects={props.projects} fixedProject onError={(err) => setError(failureText(err))} /></Show>
  </section>;
}
