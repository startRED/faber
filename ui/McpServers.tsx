import { createEffect, createResource, createSignal, For, onCleanup, Show } from 'solid-js';
import { createStore, reconcile } from 'solid-js/store';
import { api, type McpServerList, type McpServerRow, type OwnServer, type OwnServerDraft, type Project } from './api.ts';
import { ModeSelect } from './catalog-rows.tsx';
import { Opt, Segmented, Toggle } from './controls.tsx';
import { setAppsOff } from './McpApp.tsx';
import { failureText, fromEngine, lang, t } from './i18n.ts';
import type { Key } from './locales/en.ts';

const statuses: Record<string, Key> = {
  connected: 'set.mcp.status.connected',
  failed: 'set.mcp.status.failed',
  pending: 'set.mcp.status.pending',
  starting: 'set.mcp.status.starting',
  'needs-auth': 'set.mcp.status.authenticationRequired',
  authenticationRequired: 'set.mcp.status.authenticationRequired',
  disabled: 'set.mcp.status.disabled',
  notStarted: 'set.mcp.status.notStarted',
  cancelled: 'set.mcp.status.cancelled',
};

/** Mounted only while the catalog is open: one snapshot, no timer or CLI launch. */
export function McpServers(props: { revision: number; projects?: Project[]; projectId?: string; serverName?: string; serverNames?: string[]; fixedProject?: boolean; globallyEnabled?: boolean; available?: (name: string) => boolean; status?: (name: string) => string | undefined; query?: string; onCount?: (value: { total: number; matching: number; ready: boolean }) => void; onError?: (error: unknown) => void }) {
  let gone = false;
  onCleanup(() => (gone = true));
  const [projects] = createResource(() => props.projects ? Promise.resolve(props.projects) : api.state().then((state) => state.projects).catch((error) => {
    if (!gone) props.onError?.(error);
    return [];
  }));
  const [selected, setSelected] = createSignal('');
  const projectId = () => selected() || props.projectId || projects()?.[0]?.id;
  const [lists] = createResource(
    () => projectId() ? { id: projectId()!, revision: props.revision } : undefined,
    ({ id }) => api.mcpServers(id).catch((error) => {
      if (!gone && projectId() === id) props.onError?.(error);
      return [];
    }),
  );
  const [groups, setGroups] = createStore<McpServerList[]>([]);
  createEffect(() => setGroups(lists() ?? []));
  const [busy, setBusy] = createSignal<string>();
  const flip = async (row: McpServerRow, vendor: McpServerList['vendor'], enabled: boolean): Promise<boolean> => {
    const { name, source } = row;
    if (busy() !== undefined || off(row)) return false;
    const id = projectId()!;
    setBusy(name);
    try {
      // The CLI's own are named with whose they are (src/core/own_servers.ts).
      await api.setMcpServer(id, source === 'catalog' ? name : `${vendor}/${name}`, enabled);
      if (!gone && projectId() === id) setGroups((group) => source === 'catalog' || group.vendor === vendor, 'rows', (row) => row.name === name && row.enabled !== undefined && (row.source === 'catalog') === (source === 'catalog'), 'enabled', enabled);
      return true;
    } catch (error) {
      if (!gone) props.onError?.(error);
      return false;
    } finally {
      if (!gone) setBusy(undefined);
    }
  };
  const hint = (row: McpServerRow) => `${t(`set.mcp.source.${row.source}`)} · ${row.source === 'catalog' && props.status?.(row.name) ? fromEngine(props.status(row.name)!) : t(statuses[row.status ?? ''] ?? 'set.mcp.status.unknown')}`;
  const off = (row: McpServerRow) => row.source === 'catalog' && (props.globallyEnabled === false || props.available?.(row.name) === false);
  const matching = (row: McpServerRow) => (!props.serverName || row.name === props.serverName) && (!props.serverNames || props.serverNames.includes(row.name)) && (!props.query?.trim() || `${row.name} ${hint(row)}`.toLocaleLowerCase().includes(props.query.trim().toLocaleLowerCase()));
  createEffect(() => props.onCount?.({ total: groups.reduce((n, group) => n + group.rows.length, 0), matching: groups.reduce((n, group) => n + group.rows.filter(matching).length, 0), ready: lists() !== undefined && !lists.loading }));
  return (
    <div data-mcp-servers>
      <Show when={projects()?.length} fallback={<Show when={!projects.loading}><p class="hint st-note">{t('set.projects.none')}</p></Show>}>
        <Show when={!props.fixedProject}><Opt id="set-mcp-project" label={t('set.mcp.project')} htmlFor="set-mcp-project-select">
          <select id="set-mcp-project-select" class="pill" value={projectId()} onChange={(event) => setSelected(event.currentTarget.value)}>
            <For each={projects()}>{(project) => <option value={project.id}>{project.name}</option>}</For>
          </select>
        </Opt></Show>
        <Show when={lists.loading}><p class="hint st-note">{t('set.mcp.loading')}</p></Show>
        <Show when={!lists.loading}>
          <For each={groups}>{(group) => (
            <section data-mcp-vendor={group.vendor}>
              <h3 class="st-title">{t(group.vendor === 'claude' ? 'setup.claude' : group.vendor === 'gemini' ? 'setup.antigravity' : 'setup.chatgpt')}</h3>
              <p class="hint st-note">{group.readAt === undefined ? t('set.mcp.unread') : t('set.mcp.readAt', { at: new Date(group.readAt * 1000).toLocaleString(lang()) })}</p>
              <For each={group.rows.filter(matching)}>{(row, index) => (
                <div data-mcp-row={row.name} data-global-off={off(row) || undefined} aria-busy={busy() === row.name}>
                  <Show when={row.enabled !== undefined} fallback={<Opt id={`set-mcp-${group.vendor}-${index()}`} label={row.name} hint={hint(row)} />}>
                    <Toggle id={`set-mcp-${group.vendor}-${index()}`} label={row.name} hint={off(row) ? `${hint(row)} · ${t('catalog.off')}` : hint(row)} checked={!off(row) && (row.enabled ?? true)} disabled={off(row) || (busy() !== undefined && busy() !== row.name)} onChange={(next) => flip(row, group.vendor, next)} />
                    <p class="hint st-note">{t('set.mcp.nextLaunch')}</p>
                  </Show>
                </div>
              )}</For>
            </section>
          )}</For>
        </Show>
      </Show>
    </div>
  );
}

/** One `name<sep>value` per line; a line with no separator is a name with no value. */
function pairs(text: string, separator: string): Record<string, string> {
  return Object.fromEntries(text.split('\n').filter((line) => line.trim()).map((line) => {
    const at = line.indexOf(separator);
    return at < 0 ? [line.trim(), ''] : [line.slice(0, at).trim(), line.slice(at + 1).trim()];
  }));
}

/** The person's own servers: add, edit, remove, and a switch for the chosen project. Values are typed here and never read back. */
export function OwnServers(props: { projects: Project[]; projectId?: string; query?: string; draft?: OwnServerDraft; onDone?: () => void }) {
  let gone = false;
  onCleanup(() => (gone = true));
  const [selected, setSelected] = createSignal('');
  /** One project, or every one while none is picked. */
  const projectId = () => selected() || undefined;
  const [error, setError] = createSignal<string>();
  // By name, so a switch keeps its row, and the keyboard its place, when the list is read again.
  const [rows, setRows] = createStore<{ all: OwnServer[] }>({ all: [] });
  const read = async () => {
    const id = projectId();
    try {
      const found = await api.ownMcpServers(id);
      if (!gone && projectId() === id) setRows('all', reconcile(found, { key: 'name' }));
    } catch (err) {
      if (!gone) setError(failureText(err));
    }
  };
  createEffect(() => { projectId(); void read(); });
  const [apps, setApps] = createSignal(true);
  void api.state().then((state) => { if (!gone) setApps(state.settings.mcpApps !== false); }).catch(() => {});
  const setMcpApps = async (on: boolean) => {
    try {
      await api.saveSettings({ mcpApps: on });
      setAppsOff(!on);
      if (!gone) setApps(on);
      return true;
    } catch (err) {
      if (!gone) setError(failureText(err));
      return false;
    }
  };

  const [editing, setEditing] = createSignal<{ edit: boolean }>();
  const [web, setWeb] = createSignal(false);
  const [form, setForm] = createStore({ name: '', command: '', args: '', env: '', url: '', headers: '', use: '' });
  const [formError, setFormError] = createSignal<string>();
  const [removing, setRemoving] = createSignal<string>();
  const [busy, setBusy] = createSignal(false);
  const open = (row?: OwnServer) => {
    setForm({
      name: row?.name ?? '', command: row?.command ?? '', args: row?.args.join('\n') ?? '', url: row?.url ?? '', use: row?.use ?? '',
      env: row?.env.map((name) => `${name}=`).join('\n') ?? '', headers: row?.headers.map((name) => `${name}: `).join('\n') ?? '',
    });
    setWeb(!!row?.url);
    setFormError(undefined);
    setRemoving(undefined);
    setEditing({ edit: !!row });
  };
  // One brought from outside Faber, with the blanks the person fills.
  createEffect(() => {
    const { draft } = props;
    if (!draft) return;
    const lines = (values: Record<string, string>, separator: string) => Object.entries(values).map(([name, value]) => `${name}${separator}${value}`).join('\n');
    setForm({ name: draft.name, command: draft.command, args: draft.args.join('\n'), url: draft.url, use: draft.use, env: lines(draft.env, '='), headers: lines(draft.headers, ': ') });
    setWeb(draft.url !== '');
    setFormError(undefined);
    setEditing({ edit: false });
  });
  const act = async (work: () => Promise<void>, failed: (text: string) => void) => {
    if (busy()) return;
    setBusy(true);
    setError(undefined);
    setFormError(undefined);
    try {
      await work();
      await read();
    } catch (err) {
      if (!gone) failed(failureText(err));
    } finally {
      if (!gone) setBusy(false);
    }
  };
  const save = (event: SubmitEvent) => {
    event.preventDefault();
    const draft: OwnServerDraft = web()
      ? { name: form.name, use: form.use, command: '', args: [], env: {}, url: form.url, headers: pairs(form.headers, ':') }
      : { name: form.name, use: form.use, command: form.command, args: form.args.split('\n').filter((line) => line !== ''), env: pairs(form.env, '='), url: '', headers: {} };
    void act(async () => { await api.saveOwnMcpServer(draft, editing()!.edit); if (!gone) setEditing(undefined); props.onDone?.(); }, setFormError);
  };
  const remove = (name: string) => void act(async () => { await api.removeOwnMcpServer(name); if (!gone) { setRemoving(undefined); setEditing(undefined); } }, setError);
  const matching = () => rows.all.filter((row) => !props.query?.trim() || `${row.name} ${row.command} ${row.url}`.toLocaleLowerCase().includes(props.query.trim().toLocaleLowerCase()));
  const field = (key: keyof typeof form, label: Key, lines?: boolean, disabled?: boolean) => (
    <label class="own-server-field"><span>{t(label)}</span>
      <Show when={lines} fallback={<input class="field" data-own-field={key} autocomplete="off" spellcheck={false} disabled={disabled} value={form[key]} onInput={(e) => setForm(key, e.currentTarget.value)} />}>
        <textarea class="field" data-own-field={key} autocomplete="off" spellcheck={false} rows={3} value={form[key]} onInput={(e) => setForm(key, e.currentTarget.value)} />
      </Show>
    </label>
  );
  return (
    <section class="catalog-shelf" data-own-servers>
      <Toggle id="set-mcp-apps" label={t('set.mcp.apps')} hint={t('set.mcp.appsHint')} checked={apps()} onChange={setMcpApps} />
      <h2>{t('set.mcp.own.title')}</h2>
      <Show when={props.projects.length && rows.all.length}><Opt id="set-mcp-own-project" label={t('set.mcp.project')} htmlFor="set-mcp-own-project-select">
        <select id="set-mcp-own-project-select" class="pill" value={projectId() ?? ''} onChange={(event) => setSelected(event.currentTarget.value)}>
          <option value="">{t('set.mcp.own.everywhere')}</option>
          <For each={props.projects}>{(project) => <option value={project.id}>{project.name}</option>}</For>
        </select>
      </Opt></Show>
      <For each={matching()}>{(row) => (
        <div data-own-server={row.name}>
          <Opt id={`set-mcp-own-${row.name}`} label={row.name} hint={`${t('set.mcp.source.own')} · ${row.url || [row.command, ...row.args].join(' ')}`}>
            <ModeSelect label={t('skill.mode.of', { name: row.name })} mode={row.mode ?? 'auto'} project={projectId() ? { own: row.off ? 'off' : row.modes?.[projectId()!] } : undefined} disabled={busy()} onPick={(mode) => act(() => api.skillMode(`mcp/${row.name}`, mode ?? undefined, projectId()), setError)} />
            <button type="button" class="btn ghost" data-own-edit onClick={() => open(row)}>{t('set.mcp.own.edit')}</button>
            <button type="button" class="btn ghost" data-own-remove disabled={busy()} onClick={() => setRemoving(row.name)}>{t('set.mcp.own.remove')}</button>
          </Opt>
          <p class="hint" classList={{ note: !row.use }} data-own-use>{row.use || t('set.mcp.own.noUse')}</p>
          <Show when={removing() === row.name}><div class="own-server-actions" role="group">
            <span class="hint">{t('set.mcp.own.removeAsk', { name: row.name })}</span>
            <button type="button" class="btn danger" data-own-confirm disabled={busy()} onClick={() => remove(row.name)}>{t('set.mcp.own.remove')}</button>
            <button type="button" class="btn" onClick={() => setRemoving(undefined)}>{t('set.mcp.own.cancel')}</button>
          </div></Show>
        </div>
      )}</For>
      <Show when={error()}><p class="hint note err" role="alert">{error()}</p></Show>
      <Show when={editing()} fallback={<div class="own-server-actions"><button type="button" class="btn" data-own-add onClick={() => open()}>{t('set.mcp.own.add')}</button></div>}>
        <form class="own-server-form" onSubmit={save}>
          {field('name', 'set.mcp.own.name', false, editing()!.edit)}
          {field('use', 'set.mcp.own.use')}
          <p class="hint">{t('set.mcp.own.useHint')}</p>
          <Segmented bare id="set-mcp-own-kind" label={t('set.mcp.own.kind')} value={web() ? 'web' : 'program'} options={[['program', t('set.mcp.own.program')], ['web', t('set.mcp.own.web')]]} onPick={(kind) => setWeb(kind === 'web')} />
          <Show when={web()} fallback={<>
            {field('command', 'set.mcp.own.command')}
            {field('args', 'set.mcp.own.args', true)}
            {field('env', 'set.mcp.own.env', true)}
            <p class="hint">{t('set.mcp.own.folder')}</p>
          </>}>
            {field('url', 'set.mcp.own.url')}
            {field('headers', 'set.mcp.own.headers', true)}
          </Show>
          <Show when={editing()!.edit}><p class="hint">{t('set.mcp.own.keep')}</p></Show>
          <p class="hint">{t('set.mcp.own.where')}</p>
          <p class="hint">{t('set.mcp.own.plainText')}</p>
          <Show when={formError()}><p class="hint note err" role="alert">{formError()}</p></Show>
          <div class="own-server-actions">
            <button type="submit" class="btn primary" disabled={busy()}>{t('set.mcp.own.save')}</button>
            <button type="button" class="btn" onClick={() => { setEditing(undefined); props.onDone?.(); }}>{t('set.mcp.own.cancel')}</button>
          </div>
        </form>
      </Show>
    </section>
  );
}
