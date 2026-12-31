import { createMemo, createResource, createSignal, createUniqueId, For, onCleanup, onMount, Show, type JSX } from 'solid-js';
import { api, type FileChange } from './api.ts';
import { Breakable, Delta } from './AgentChat.tsx';
import { CommitBox, keptFor } from './CommitBox.tsx';
import { PAGE_PICK, type PagePick } from './Composer.tsx';
import { Icon } from './Glyphs.tsx';
import { failureText, t } from './i18n.ts';

/** One line of a patch. A `@@` line carries the block it opens: the lines it covers after the change and what git printed beside it. */
type PatchLine = { text: string; kind: string; before?: number; after?: number; block?: { first: number; last: number; context: string } };

/** What the Changes pane knows of the conversation for saving a commit and comparing: absent for a conversation with no copy. */
export interface CommitSetup {
  /** The branch the copy was made from, named in the "everything since" label. */
  base?: string;
  /** The project's folder name, named on the GitHub side of the commit box. */
  repo?: string;
  /** The last reply's id, whose changes "this request" shows. */
  message?: string;
  /** The conversation's own branch, named once a commit is saved. */
  branch?: string;
  /** A commit was saved: the file list is read again. */
  onSaved: () => void;
}

const rangeOf = (block: { first: number; last: number }) => (block.first === block.last ? t('file.line', { line: block.first }) : t('file.lines', { from: block.first, to: block.last }));
const labelOf = (block: { first: number; last: number; context: string }) => (block.context ? `${rangeOf(block)} · ${block.context}` : rangeOf(block));

/** Above this many lines a patch is drawn in a window; below it every line is mounted. */
const WINDOWED = 400;
/** Lines kept mounted beyond each edge of the visible ones. */
const SPARE = 60;

function rows(lines: PatchLine[], from: number, to: number) {
  const fragment = document.createDocumentFragment();
  lines.slice(from, to).forEach((line, i) => {
    const row = document.createElement('span');
    row.className = line.kind ? `patch-line ${line.kind}` : 'patch-line';
    if (line.before !== undefined) row.dataset.before = String(line.before);
    if (line.after !== undefined) row.dataset.after = String(line.after);
    row.textContent = line.block ? labelOf(line.block) : line.text || ' ';
    if (line.block) {
      // The block's bar: its lines, and the one control that puts the block in the message field.
      const comment = document.createElement('button');
      comment.type = 'button';
      comment.className = 'patch-comment';
      comment.dataset.at = String(from + i);
      comment.textContent = t('changes.comment');
      comment.setAttribute('aria-label', `${t('changes.comment')}: ${rangeOf(line.block)}`);
      row.append(comment);
    }
    fragment.append(row);
  });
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
function fill(pre: HTMLElement, lines: PatchLine[], comment: (at: number) => void) {
  // One listener for every bar, mounted or not yet: the rows of a long patch come and go with the window.
  pre.addEventListener('click', (event) => {
    const at = (event.target as Element).closest<HTMLElement>('button[data-at]')?.dataset.at;
    if (at !== undefined) comment(Number(at));
  });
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

/** The numbered lines of a patch from its first block on, each block's bar included. */
function parse(raw: string[]): PatchLine[] {
  const start = raw.findIndex((text) => text.startsWith('@@ '));
  if (start < 0) return [];
  let before = 0;
  let after = 0;
  return raw.slice(start).map((text) => {
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/.exec(text);
    if (hunk) {
      before = Number(hunk[1]);
      after = Number(hunk[3]);
    }
    const kind = hunk ? 'hunk' : text.startsWith('+') ? 'add' : text.startsWith('-') ? 'del' : '';
    const numbered = !hunk && !text.startsWith('\\');
    // A block with no line after the change (a removed or emptied file) is named by the lines it took away, never "line 0".
    const gone = hunk?.[4] === '0';
    const [first, count] = gone ? [before, hunk?.[2]] : [after, hunk?.[4]];
    const block = hunk ? { first, last: Math.max(first, first + (count === undefined ? 1 : Number(count)) - 1), context: hunk[5]!.trim() } : undefined;
    return { text, kind, block, before: numbered && kind !== 'add' ? before++ : undefined, after: numbered && kind !== 'del' ? after++ : undefined };
  });
}

/** A block as the message field takes it: where it is, then its lines as a diff. At most 200 lines, so one block stays small. */
function blockText(path: string, lines: PatchLine[], at: number) {
  const end = lines.findIndex((line, i) => i > at && line.block);
  const body = lines.slice(at, end < 0 ? undefined : end).slice(0, 200).map((line) => line.text).join('\n');
  return `${t('changes.commentAbout', { path, range: rangeOf(lines[at]!.block!) })}\n\`\`\`diff\n${body}\n\`\`\`\n`;
}

/** The patch lines in their pre. A bar's "comment" gives the block to `comment`. */
function Diff(props: { path: string; lines: PatchLine[]; comment: (name: string, block: string) => void }) {
  return <pre class="change-patch numbered-patch" tabindex="0" ref={(pre) => fill(pre, props.lines, (at) => props.comment(`${props.path} · ${rangeOf(props.lines[at]!.block!)}`, blockText(props.path, props.lines, at)))} />;
}

/** Mounted only while the file is open, so closing it releases its patch and its lines. */
function Patch(props: { id: string; file: FileChange; comment: (name: string, block: string) => void }) {
  const [patch, { refetch }] = createResource(() => props.file.path, (path) => api.changePatch(props.id, path).catch(() => ({ text: '', tooLarge: false, binary: false, error: 'error.changes.read' })));
  const lines = createMemo(() => parse((patch()?.text ?? '').replace(/\n$/, '').split('\n')));
  return (
    <Show when={!patch.loading} fallback={<p class="side-meta" role="status">{t('changes.loading')}</p>}>
      <Show when={!patch()?.error} fallback={<><p class="side-meta" role="status">{t('error.changes.read')}</p><button class="btn ghost" onClick={() => void refetch()}>{t('changes.retry')}</button></>}>
        <Show when={!patch()?.tooLarge} fallback={<p class="side-meta">{t('changes.tooLarge')}</p>}>
          <Show when={!props.file.binary && !patch()?.binary} fallback={<p class="side-meta">{t('changes.binary')}</p>}>
            <Show when={lines().length} fallback={<p class="side-meta">{t('changes.empty')}</p>}>
              <Diff path={props.file.path} lines={lines()} comment={props.comment} />
            </Show>
          </Show>
        </Show>
      </Show>
    </Show>
  );
}

/** One file of "this request": the saved differences of the last reply, a page of lines at a time. */
function RequestPatch(props: { id: string; message: string; file: FileChange; comment: (name: string, block: string) => void }) {
  const [lines, setLines] = createSignal<string[]>([]);
  const [offset, setOffset] = createSignal(0);
  const [page, { refetch }] = createResource(offset, async (at) => {
    const data = await api.answerChangePatch(props.id, props.message, props.file.path, at);
    if (!data.notice && !data.tooLarge && !data.binary) setLines((all) => (at === 0 ? data.lines : [...all, ...data.lines]));
    return data;
  });
  const more = () => (page()?.total ?? 0) > lines().length && !!page()?.lines.length;
  return (
    <Show when={!page.error} fallback={<><p class="side-meta" role="status">{failureText(page.error)}</p><button class="btn ghost" onClick={() => void refetch()}>{t('changes.retry')}</button></>}>
      <Show when={page()} fallback={<p class="side-meta" role="status">{t('changes.loading')}</p>}>{(data) => <>
        <Show when={data().notice}>{(key) => <p class="side-meta">{t(key())}</p>}</Show>
        <Show when={data().tooLarge}><p class="side-meta">{t('changes.tooLarge')}</p></Show>
        <Show when={data().binary}><p class="side-meta">{t('changes.binary')}</p></Show>
        <Show when={lines().length}>
          {/* A later page makes a new array: the diff is drawn again from it, keeping the lines already read. */}
          <Show when={lines()} keyed>{(all) => <Diff path={props.file.path} lines={parse(all)} comment={props.comment} />}</Show>
          <Show when={more()}><button class="btn ghost changes-more" disabled={page.loading} onClick={() => setOffset(lines().length)}>{t('changes.more')}</button></Show>
        </Show>
      </>}</Show>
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

/** Gives a block to the composer of the conversation (the way a part picked in the browser comes in); false when no composer took it. */
const commentTo = (id: string) => (name: string, block: string) => {
  const detail: PagePick = { conversationId: id, name, block };
  document.dispatchEvent(new CustomEvent(PAGE_PICK, { detail }));
  return !!detail.taken;
};

type SplitProps = { id: string; files: FileChange[]; loading: boolean; incomplete?: boolean; failed?: boolean | 'gone'; loadingMore?: boolean; onMore?: () => void; commit?: CommitSetup };

/** What follows a list that is not all there: more files to ask for, or, when nothing could be read, the reason and a way to ask again. */
function MoreFiles(props: { incomplete?: boolean; failed?: boolean | 'gone'; loadingMore?: boolean; onMore?: () => void }) {
  return (
    <Show when={props.incomplete}>
      <p class="side-meta" role="status">{t(props.failed === 'gone' ? 'error.copy.gone' : props.failed ? 'error.commit.read' : 'changes.incomplete')}</p>
      <button class="btn ghost changes-more" disabled={props.loadingMore} onClick={props.onMore}>{t(props.loadingMore ? 'changes.loading' : props.failed ? 'changes.retry' : 'changes.more')}</button>
    </Show>
  );
}

/** The conversation's whole change, in the running column's existing side view. */
export function Changes(props: SplitProps & { sending?: boolean; onReview?: (security: boolean) => void; onSend?: () => void; onClose: () => void }) {
  // The board has no title row: the dock's tab names the view. The title stays for a screen reader.
  return (
    <div class="rc-body side-body changes-view">
      <h2 id="running-title" class="sr-only">{t('changes.title')}</h2>
      <ChangesSplit {...props} />
    </div>
  );
}

/** The board's split view: the files on the left with a filter and a tick box each, the selected file's diff on the right, and the
 * commit below. Only that one diff is mounted. "This request" and "everything since" change what is shown, never what is saved. */
function ChangesSplit(props: SplitProps & { sending?: boolean; onReview?: (security: boolean) => void; onSend?: () => void }) {
  const [mode, setMode] = createSignal<'request' | 'all'>('all');
  const group = createUniqueId();
  const [query, setQuery] = createSignal('');
  const [picked, setPicked] = createSignal<string>();
  const [note, setNote] = createSignal('');
  const [menu, setMenu] = createSignal(false);
  const request = () => mode() === 'request' && !!props.commit?.message;
  // The last reply's own changes, read only while "this request" is the view.
  const [asked] = createResource(() => (request() ? ([props.id, props.commit!.message!] as const) : undefined), ([id, message]) =>
    api.answerChanges(id, message, 0).then((page) => ({ files: page.files, error: undefined as string | undefined }), (reason: unknown) => ({ files: [] as FileChange[], error: failureText(reason) })));
  const files = () => (request() ? asked()?.files ?? [] : [...props.files, ...unlisted()]);
  // The files a commit may take, read again whenever the list is.
  const [takeable] = createResource(() => (props.commit ? ([props.id, props.files] as const) : undefined), ([id]) => api.commitFiles(id).then((paths) => {
    // A path that left the list is forgotten.
    const [box, keep] = keptFor(id);
    const still = [...box().left].filter((path) => paths.includes(path));
    if (still.length < box().left.size) keep({ left: new Set(still) });
    return { id, paths, error: '' };
  }, (reason: unknown) => ({ id, paths: [] as string[], error: failureText(reason) || ' ' })));
  // The send to GitHub is offered only where there is a GitHub to send to.
  const [hosted] = createResource(() => (props.commit && props.onSend ? props.id : undefined), (id) => api.commitGitHub(id).then((found) => (found ? id : ''), () => ''));
  const send = () => (hosted() === props.id ? props.onSend : undefined);
  // Never another conversation's list: the resource keeps the last answer while it reads again.
  const read = () => (takeable()?.id === props.id ? takeable() : undefined);
  // A list that could not be read is no list: nothing is then said to be saved.
  const takePaths = () => (read()?.error ? undefined : read()?.paths);
  // What a commit would take and the comparison does not list (saved once and put back since): shown, so nothing is saved unseen.
  const unlisted = createMemo((): FileChange[] => props.incomplete ? [] : (takePaths() ?? []).filter((path) => !props.files.some((file) => file.path === path)).map((path) => ({ path, added: 0, removed: 0, binary: false, countsKnown: false, status: 'modified' })));
  // The line that says a commit was saved belongs here, not to the box: the save empties the list and the box goes with it.
  const [saved, setSaved] = createSignal('');
  // A memo, so typing the message does not work the ticked list out again.
  const left = createMemo(() => keptFor(props.id)[0]().left);
  const included = createMemo(() => (takePaths() ?? []).filter((path) => !left().has(path)));
  const totals = createMemo(() => props.files.filter((file) => included().includes(file.path) && file.countsKnown !== false && !file.binary).reduce((sum, file) => ({ added: sum.added + file.added, removed: sum.removed + file.removed }), { added: 0, removed: 0 }));
  const tick = (path: string, on: boolean) => { const next = new Set(left()); if (on) next.delete(path); else next.add(path); keptFor(props.id)[1]({ left: next }); };
  // The last reply and each ticked file's counts: what a draft of the message was written from.
  const version = createMemo(() => JSON.stringify([props.commit?.message, props.files.filter((file) => included().includes(file.path)).map((file) => [file.added, file.removed])]));
  const selected = createMemo(() => (files().find((file) => file.path === picked()) ?? files()[0])?.path);
  const current = createMemo(() => files().find((file) => file.path === selected()));
  const shown = createMemo(() => { const word = query().trim().toLowerCase(); return word ? files().filter((file) => file.path.toLowerCase().includes(word)) : files(); });
  // The files the next commit can take come first; the ones an earlier commit already saved wait below, under their own words.
  const isSaved = (file: FileChange) => !!props.commit && !!takePaths() && !takePaths()!.includes(file.path);
  const groups = createMemo(() => [shown().filter((file) => !isSaved(file)), shown().filter(isSaved)] as const);
  const tabbable = () => (shown().some((file) => file.path === selected()) ? selected() : shown()[0]?.path);
  const comment = (name: string, block: string) => setNote(commentTo(props.id)(name, block) ? t('changes.commentAdded') : t('changes.commentNone'));
  const base = () => props.commit?.base?.replace(/^refs\/(?:heads|remotes)\//, '') || 'main';
  // The list sits beside the diff only when the pane is 560 px or wider (a size observer, not a container query: the query's style tracking cost memory on 4,000 lines).
  const wide = (box: HTMLElement) => { const watch = new ResizeObserver(([entry]) => box.toggleAttribute('data-wide', entry!.contentRect.width >= 560)); watch.observe(box); onCleanup(() => watch.disconnect()); };
  let list!: HTMLDivElement;
  const keys = (event: KeyboardEvent) => {
    const rows = [...list.querySelectorAll<HTMLButtonElement>('.change-row')];
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    const to = event.key === 'ArrowDown' ? at + 1 : event.key === 'ArrowUp' ? at - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1 : -1;
    if (to < 0 || at < 0) return;
    event.preventDefault();
    const row = rows[Math.min(Math.max(to, 0), rows.length - 1)]!;
    row.focus();
    row.click();
  };
  return (
    <>
    <Show when={saved()}><p class="commit-saved" role="status">{saved()}</p></Show>
    <Show when={!props.loading} fallback={<p class="side-meta" role="status">{t('changes.loading')}</p>}>
      <Show when={props.files.length} fallback={!props.incomplete && <p class="side-meta">{t('changes.empty')}</p>}>
        <div class="changes-split" ref={wide}><div class="changes-split-in">
          <div class="change-side">
            <input class="field change-filter" type="search" placeholder={t('changes.filter')} aria-label={t('changes.filter')} value={query()} onInput={(event) => setQuery(event.currentTarget.value)} />
            <Show when={props.commit}>
              <div class="change-included">
                <p><span>{t('changes.included', { n: included().length })}</span>{' '}<Delta change={totals()} /></p>
                <p class="side-meta">{t('changes.compareNote')}</p>
              </div>
            </Show>
            <Show when={request() && asked.loading}><p class="side-meta" role="status">{t('changes.loading')}</p></Show>
            <Show when={request() && asked()?.error}>{(why) => <p class="side-meta" role="status">{why()}</p>}</Show>
            <Show when={shown().length} fallback={!asked.loading && !asked()?.error && <p class="side-meta" role="status">{t(query().trim() ? 'changes.noMatch' : 'changes.empty')}</p>}>
              <div class="change-lists" ref={list} onKeyDown={keys}><For each={[0, 1] as const}>{(at) => <Show when={groups()[at].length}>
              <Show when={at}><p class="change-group">{t('changes.savedEarlier', { n: groups()[1].length })}</p></Show>
              <ul class="change-list">
                <For each={groups()[at]}>{(file) => (
                  <li>
                    <Show when={props.commit && takePaths()?.includes(file.path)} fallback={<Show when={props.commit && takeable()}><span class="change-tick" aria-hidden="true" /></Show>}>
                      <input type="checkbox" class="change-tick" aria-label={t('changes.include', { path: file.path })} checked={!left().has(file.path)} onChange={(event) => tick(file.path, event.currentTarget.checked)} />
                    </Show>
                    <button class="item change-row" aria-current={file.path === selected() ? 'true' : undefined} tabindex={file.path === tabbable() ? 0 : -1} title={file.path} onClick={() => setPicked(file.path)}>
                      <span class="change-path"><Breakable text={file.path} /></span>
                      <Show when={file.status === 'added'}><span class="change-new">{t('changes.new')}</span></Show>
                      <Show when={file.countsKnown !== false && !file.binary} fallback={<span class="change-counts">{t(file.binary ? 'changes.binary' : 'changes.countsUnknown')}</span>}><Delta change={file} /></Show>
                    </button>
                  </li>
                )}</For>
              </ul>
              </Show>}</For></div>
            </Show>
            <MoreFiles {...props} />
          </div>
          {/* The header (the comparison and the menu) stays while the diff below it is drawn again for each file or comparison, even
              while "this request" is read and no file is selected: the diff never keeps lines of another, and a focused comparison
              button stays the same element. */}
          <div class="change-pane">
            <div class="change-view-head">
              <Icon name="down" small />
              <p class="change-view-path"><Breakable text={selected() ?? ''} /></p>
              <Show when={props.commit?.message}>
                <fieldset class="change-compare">
                  <legend class="sr-only">{t('changes.compare')}</legend>
                  <label><input type="radio" name={group} checked={mode() === 'request'} onChange={() => setMode('request')} /><span>{t('changes.thisRequest')}</span></label>
                  <label><input type="radio" name={group} checked={mode() === 'all'} onChange={() => setMode('all')} /><span>{t('changes.sinceBase', { base: base() })}</span></label>
                </fieldset>
              </Show>
              <Show when={props.onReview}>
                <div class="change-more">
                  <button type="button" class="iconbtn" aria-haspopup="menu" aria-expanded={menu()} aria-label={t('changes.moreActions')} title={t('changes.moreActions')} onClick={() => setMenu(!menu())}><Icon name="more" small /></button>
                  <Show when={menu()}>
                    <div class="change-menu" role="menu">
                      <button type="button" role="menuitem" disabled={props.sending} onClick={() => { setMenu(false); props.onReview?.(false); }}>{t('changes.review')}</button>
                      <button type="button" role="menuitem" disabled={props.sending} onClick={() => { setMenu(false); props.onReview?.(true); }}>{t('changes.reviewSecurity')}</button>
                    </div>
                  </Show>
                </div>
              </Show>
            </div>
            <Show when={[mode(), selected()] as const} keyed>{([, path]) => path && (
              <div class="change-view" role="region" aria-label={path}>
                <Show when={current()}>{(file) => <Show when={!file().tooLarge} fallback={<p class="side-meta">{t('changes.tooLarge')}</p>}>
                  <Show when={request()} fallback={<Patch id={props.id} file={file()} comment={comment} />}><RequestPatch id={props.id} message={props.commit!.message!} file={file()} comment={comment} /></Show>
                </Show>}</Show>
                <p class="side-meta" role="status">{note()}</p>
              </div>
            )}</Show>
          </div>
        </div></div>
        <Show when={props.commit}>{(commit) => <CommitBox id={props.id} paths={included()} version={version()} totals={totals()} anyOpen={!!takePaths()?.length} readError={read()?.error} branch={commit().branch} repo={commit().repo} base={base()} onSend={send()} finding={hosted.loading} alone={!hosted.loading && hosted() === ''} onOpen={() => setSaved('')} onSaved={(line) => { setSaved(line); commit().onSaved(); }} />}</Show>
      </Show>
      <Show when={!props.files.length}><MoreFiles {...props} /></Show>
    </Show>
    </>
  );
}

/** Technical details' accordion of files; only the mounted view owns a patch. */
export function ChangesFiles(props: { id: string; files: FileChange[]; loading: boolean; incomplete?: boolean; failed?: boolean | 'gone'; loadingMore?: boolean; onMore?: () => void }) {
  return (<>
        <Show when={!props.loading} fallback={<p class="side-meta" role="status">{t('changes.loading')}</p>}>
          <Show when={props.files.length} fallback={!props.incomplete && <p class="side-meta">{t('changes.empty')}</p>}>
            <ChangesPreview files={props.files} summary={(file) => <Show when={file.countsKnown !== false && !file.binary} fallback={<span class="change-counts">{t(file.binary ? 'changes.binary' : 'changes.countsUnknown')}</span>}><Delta change={file} /></Show>}>
              {(file) => <Show when={!file.tooLarge} fallback={<p class="side-meta">{t('changes.tooLarge')}</p>}><Patch id={props.id} file={file} comment={commentTo(props.id)} /></Show>}
            </ChangesPreview>
          </Show>
          <MoreFiles {...props} />
        </Show>
  </>);
}
