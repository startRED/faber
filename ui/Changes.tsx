import { createMemo, createResource, createSignal, For, onCleanup, onMount, Show, type JSX } from 'solid-js';
import { api, type FileChange } from './api.ts';
import { Breakable, Delta } from './AgentChat.tsx';
import { Icon } from './Glyphs.tsx';
import { t } from './i18n.ts';

type PatchLine = { text: string; kind: string; before?: number; after?: number };

/** Above this many lines a patch is drawn in a window; below it every line is mounted. */
const WINDOWED = 400;
/** Lines kept mounted beyond each edge of the visible ones. */
const SPARE = 60;

function rows(lines: PatchLine[], from: number, to: number) {
  const fragment = document.createDocumentFragment();
  for (const line of lines.slice(from, to)) {
    const row = document.createElement('span');
    row.className = line.kind ? `patch-line ${line.kind}` : 'patch-line';
    if (line.before !== undefined) row.dataset.before = String(line.before);
    if (line.after !== undefined) row.dataset.after = String(line.after);
    row.textContent = line.text || ' ';
    fragment.append(row);
  }
  return fragment;
}

/** The ancestors that clip the patch vertically: what is visible is the part inside all of them. */
function clips(from: HTMLElement) {
  const found: HTMLElement[] = [];
  for (let el = from.parentElement; el; el = el.parentElement) if (/auto|scroll|hidden|clip/.test(getComputedStyle(el).overflowY)) found.push(el);
  return found;
}

/** The patch lines are static, so they are made once as plain nodes (no effect or closure per line). A long patch keeps only the
 * lines in or near the view mounted, between two paddings that stand for the rest: 4,000 lines stay light on memory (R125).
 * shortcut: the browser's own find sees only the mounted lines, and rows are one fixed height, so a line never wraps. */
function fill(pre: HTMLElement, lines: PatchLine[]) {
  if (lines.length <= WINDOWED) return void pre.append(rows(lines, 0, lines.length));
  pre.classList.add('windowed');
  pre.append(rows(lines, 0, 1));
  // The view is only measured once the patch is in the page, so it needs its place in the tree.
  onMount(() => windowed(pre, lines));
}

function windowed(pre: HTMLElement, lines: PatchLine[]) {
  const parents = clips(pre);
  let from = 0;
  let to = 0;
  let row = 0;
  const place = (a: number, b: number) => {
    pre.replaceChildren(rows(lines, a, b));
    pre.style.paddingTop = `${a * row}px`;
    pre.style.paddingBottom = `${(lines.length - b) * row}px`;
    [from, to] = [a, b];
  };
  const update = () => {
    let [top, bottom] = [0, innerHeight];
    for (const el of parents) { const box = el.getBoundingClientRect(); top = Math.max(top, box.top); bottom = Math.min(bottom, box.bottom); }
    const away = top - pre.getBoundingClientRect().top;
    const first = Math.max(0, Math.floor(away / row));
    const last = Math.min(lines.length, Math.ceil((away + Math.max(0, bottom - top)) / row));
    if (first < from || last > to || (from > 0 && first < from + SPARE / 4) || (to < lines.length && last > to - SPARE / 4)) place(Math.max(0, first - SPARE), Math.min(lines.length, last + SPARE));
  };
  row = pre.firstElementChild!.getBoundingClientRect().height || 18;
  place(0, Math.min(lines.length, 2 * SPARE));
  update();
  const watch = new ResizeObserver(update);
  for (const el of [...parents, document.body]) watch.observe(el);
  addEventListener('scroll', update, { capture: true, passive: true });
  onCleanup(() => { watch.disconnect(); removeEventListener('scroll', update, { capture: true }); });
}

/** Mounted only while the file is open, so closing it releases its patch and its lines. */
function Patch(props: { id: string; file: FileChange }) {
  const [patch, { refetch }] = createResource(() => props.file.path, (path) => api.changePatch(props.id, path).catch(() => ({ text: '', tooLarge: false, binary: false, error: 'error.changes.read' })));
  const lines = createMemo(() => {
    const text = patch()?.text ?? '';
    const start = /^@@ /m.exec(text)?.index ?? -1;
    if (start < 0) return [];
    let before = 0;
    let after = 0;
    return text.slice(start).replace(/\n$/, '').split('\n').map((text) => {
      const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
      if (hunk) {
        before = Number(hunk[1]);
        after = Number(hunk[2]);
      }
      const kind = hunk ? 'hunk' : text.startsWith('+') ? 'add' : text.startsWith('-') ? 'del' : '';
      const numbered = !hunk && !text.startsWith('\\');
      return { text, kind, before: numbered && kind !== 'add' ? before++ : undefined, after: numbered && kind !== 'del' ? after++ : undefined };
    });
  });
  return (
    <Show when={!patch.loading} fallback={<p class="side-meta" role="status">{t('changes.loading')}</p>}>
      <Show when={!patch()?.error} fallback={<><p class="side-meta" role="status">{t('error.changes.read')}</p><button class="btn ghost" onClick={() => void refetch()}>{t('changes.retry')}</button></>}>
        <Show when={!patch()?.tooLarge} fallback={<p class="side-meta">{t('changes.tooLarge')}</p>}>
          <Show when={!props.file.binary && !patch()?.binary} fallback={<p class="side-meta">{t('changes.binary')}</p>}>
            <Show when={lines().length} fallback={<p class="side-meta">{t('changes.empty')}</p>}>
              <pre class="change-patch numbered-patch" tabindex="0" ref={(pre) => fill(pre, lines())} />
            </Show>
          </Show>
        </Show>
      </Show>
    </Show>
  );
}

/** The same one-file-at-a-time preview for Changes and a restore confirmation. Closed files hold no content. */
export function ChangesPreview<T extends { path: string }>(props: { files: T[]; summary: (file: T) => JSX.Element; children: (file: T) => JSX.Element }) {
  const [open, setOpen] = createSignal<string>();
  return (
    <For each={props.files}>{(file) => (
      <details class="disclosure change-file" open={open() === file.path} onToggle={(event) => setOpen((path) => event.currentTarget.open ? file.path : path === file.path ? undefined : path)}>
        <summary><span class="change-path"><Breakable text={file.path} /></span>{props.summary(file)}</summary>
        <Show when={open() === file.path}><div class="change-content">{props.children(file)}</div></Show>
      </details>
    )}</For>
  );
}

/** The conversation's whole change, in the running column's existing side view. */
export function Changes(props: { id: string; files: FileChange[]; loading: boolean; incomplete?: boolean; loadingMore?: boolean; onMore?: () => void; onReview?: (security: boolean) => void; onClose: () => void }) {
  return (
    <>
      <div class="rc-head side-head changes-head">
        <h2 id="running-title" class="display">{t('changes.title')}</h2>
        <button class="iconbtn pane-close" aria-label={t('run.close')} title={t('run.close')} onClick={props.onClose}><Icon name="close" /></button>
        <Show when={props.files.length && props.onReview}>
          <div class="changes-review">
            <button class="btn primary" onClick={() => props.onReview?.(false)}>{t('changes.review')}</button>
            <button class="btn ghost" onClick={() => props.onReview?.(true)}>{t('changes.reviewSecurity')}</button>
          </div>
        </Show>
      </div>
      <div class="rc-body side-body changes-view">
        <ChangesSplit {...props} />
      </div>
    </>
  );
}

/** The board's split view: the files on the left with a filter, the selected file's diff on the right. Only that one diff is mounted. */
function ChangesSplit(props: { id: string; files: FileChange[]; loading: boolean; incomplete?: boolean; loadingMore?: boolean; onMore?: () => void }) {
  const [query, setQuery] = createSignal('');
  const [picked, setPicked] = createSignal<string>();
  const selected = createMemo(() => (props.files.find((file) => file.path === picked()) ?? props.files[0])?.path);
  const current = createMemo(() => props.files.find((file) => file.path === selected()));
  const shown = createMemo(() => { const word = query().trim().toLowerCase(); return word ? props.files.filter((file) => file.path.toLowerCase().includes(word)) : props.files; });
  const tabbable = () => (shown().some((file) => file.path === selected()) ? selected() : shown()[0]?.path);
  // The list sits beside the diff only when the pane is 560 px or wider (a size observer, not a container query: the query's style tracking cost memory on 4,000 lines).
  const wide = (box: HTMLElement) => { const watch = new ResizeObserver(([entry]) => box.toggleAttribute('data-wide', entry!.contentRect.width >= 560)); watch.observe(box); onCleanup(() => watch.disconnect()); };
  let list!: HTMLUListElement;
  const keys = (event: KeyboardEvent) => {
    const rows = [...list.querySelectorAll<HTMLButtonElement>('button')];
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    const to = event.key === 'ArrowDown' ? at + 1 : event.key === 'ArrowUp' ? at - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1 : -1;
    if (to < 0 || at < 0) return;
    event.preventDefault();
    const row = rows[Math.min(Math.max(to, 0), rows.length - 1)]!;
    row.focus();
    row.click();
  };
  return (
    <Show when={!props.loading} fallback={<p class="side-meta" role="status">{t('changes.loading')}</p>}>
      <Show when={props.files.length} fallback={!props.incomplete && <p class="side-meta">{t('changes.empty')}</p>}>
        <div class="changes-split" ref={wide}><div class="changes-split-in">
          <div class="change-side">
            <input class="field change-filter" type="search" placeholder={t('changes.filter')} aria-label={t('changes.filter')} value={query()} onInput={(event) => setQuery(event.currentTarget.value)} />
            <Show when={shown().length} fallback={<p class="side-meta" role="status">{t('changes.noMatch')}</p>}>
              <ul class="change-list" ref={list} onKeyDown={keys}>
                <For each={shown()}>{(file) => (
                  <li><button class="item change-row" aria-current={file.path === selected() ? 'true' : undefined} tabindex={file.path === tabbable() ? 0 : -1} title={file.path} onClick={() => setPicked(file.path)}>
                    <span class="change-path"><Breakable text={file.path} /></span>
                    <Show when={file.status === 'added'}><span class="change-new">{t('changes.new')}</span></Show>
                    <Show when={file.countsKnown !== false && !file.binary} fallback={<span class="change-counts">{t(file.binary ? 'changes.binary' : 'changes.countsUnknown')}</span>}><Delta change={file} /></Show>
                  </button></li>
                )}</For>
              </ul>
            </Show>
          </div>
          <Show when={selected()} keyed>{(path) => (
            <div class="change-view" role="region" aria-label={path}>
              <p class="change-view-path"><Breakable text={path} /></p>
              <Show when={current()}>{(file) => <Show when={!file().tooLarge} fallback={<p class="side-meta">{t('changes.tooLarge')}</p>}><Patch id={props.id} file={file()} /></Show>}</Show>
            </div>
          )}</Show>
        </div></div>
      </Show>
      <Show when={props.incomplete}><p class="side-meta" role="status">{t('changes.incomplete')}</p><button class="btn ghost changes-more" disabled={props.loadingMore} onClick={props.onMore}>{t(props.loadingMore ? 'changes.loading' : 'changes.more')}</button></Show>
    </Show>
  );
}

/** Technical details' accordion of files; only the mounted view owns a patch. */
export function ChangesFiles(props: { id: string; files: FileChange[]; loading: boolean; incomplete?: boolean; loadingMore?: boolean; onMore?: () => void }) {
  return (<>
        <Show when={!props.loading} fallback={<p class="side-meta" role="status">{t('changes.loading')}</p>}>
          <Show when={props.files.length} fallback={!props.incomplete && <p class="side-meta">{t('changes.empty')}</p>}>
            <ChangesPreview files={props.files} summary={(file) => <Show when={file.countsKnown !== false && !file.binary} fallback={<span class="change-counts">{t(file.binary ? 'changes.binary' : 'changes.countsUnknown')}</span>}><Delta change={file} /></Show>}>
              {(file) => <Show when={!file.tooLarge} fallback={<p class="side-meta">{t('changes.tooLarge')}</p>}><Patch id={props.id} file={file} /></Show>}
            </ChangesPreview>
          </Show>
          <Show when={props.incomplete}><p class="side-meta" role="status">{t('changes.incomplete')}</p><button class="btn ghost changes-more" disabled={props.loadingMore} onClick={props.onMore}>{t(props.loadingMore ? 'changes.loading' : 'changes.more')}</button></Show>
        </Show>
  </>);
}
