import { createEffect, createMemo, createResource, createSignal, For, type JSX, Show } from 'solid-js';
import { api, type FileView, type VisualAnswer } from './api.ts';
import { Breakable } from './AgentChat.tsx';
import { Segmented } from './controls.tsx';
import { Icon } from './Glyphs.tsx';
import { fromEngine, t } from './i18n.ts';
import { Markdown, openLinks } from './markdown.tsx';
import { mediaKind, ReplyMedia, ReplyMediaContext, type MediaRef, type MediaSession } from './Media.tsx';
import { colouredLines } from './code-colours.ts';
import { attempt } from './refused.ts';
import { VisualPane } from './VisualAnswer.tsx';
import { opensOutside } from '../src/shared/opens.ts';

// A file a reply named (parity P2), opened in the running column like the changes view: read only, at most 4,000 lines around
// the line the agent pointed at, that line marked and scrolled into the middle. The engine reads it, in the conversation's
// folder or, for this click, in another one of this PC; nothing is kept once it closes. A document (.md) reads as a page, a
// table file (.csv, .tsv) as a table, and a page or a drawing (.html, .svg, .mmd) shows as it is, isolated; the lines stay one press away, and come first when the reply named a line or the file is longer than what is shown.

// What a table shows at most, under the row that names the columns; a wide one shows fewer rows, so the page never holds more
// than CELLS cells, and no more than that is kept.
const ROWS = 500;
const COLUMNS = 100;
const CELLS = 10_000;
// A page longer than this (a whole book) takes seconds to draw, so it opens in Source.
const PAGE = 300_000;

/** The first `limit` records of a table file: a quoted cell may hold the separator, a line break and doubled quotes. A row
 * keeps one cell more than is shown, which says that it goes on. */
function records(text: string, separator: string, limit: number): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let filled = false;
  let at = 0;
  const add = (cell: string) => {
    if (row.length <= COLUMNS) row.push(cell);
    filled ||= !!cell.trim();
  };
  while (at < text.length && rows.length < limit) {
    let cell = '';
    if (text[at] === '"') {
      for (at++; at < text.length; at++) {
        if (text[at] !== '"') cell += text[at];
        else if (text[at + 1] === '"') cell += text[at++];
        else { at++; break; }
      }
    }
    while (at < text.length && text[at] !== separator && text[at] !== '\n') cell += text[at++];
    add(cell);
    if (text[at] === separator && at + 1 < text.length) { at++; continue; }
    if (text[at] === separator) add('');
    at++;
    if (filled) rows.push(row);
    row = [];
    filled = false;
  }
  return rows;
}

interface Grid { rows: string[][]; moreRows: boolean; moreColumns: boolean }

/** The part of a table file that is shown, every row with the same number of cells. Spreadsheets write a semicolon where the
 * comma marks decimals, so a .csv is read with the separator that gives most of its first rows the same number of cells,
 * unless its first line names one (`sep=;`). */
function tableOf(path: string, written: string): Grid {
  const named = /^sep=(.)\n/i.exec(written);
  const text = named ? written.slice(named[0].length) : written;
  const fit = (separator: string) => {
    const widths = records(text, separator, 20).map((row) => row.length);
    return Math.max(0, ...widths.map((width) => (width < 2 ? 0 : 1000 * widths.filter((each) => each === width).length / widths.length + width)));
  };
  const separator = named?.[1] ?? (/\.tsv$/i.test(path) ? '\t' : [';', ',', '\t'].reduce((best, each) => (fit(each) > fit(best) ? each : best)));
  const found = records(text, separator, ROWS + 2);
  const widest = found.slice(0, ROWS + 1).reduce((most, row) => Math.max(most, row.length), 0);
  const width = Math.min(widest, COLUMNS);
  const rows = found.slice(0, Math.min(ROWS + 1, Math.floor(CELLS / width))).map((row) => Array.from({ length: width }, (_, i) => row[i] ?? ''));
  return { rows, moreRows: found.length > rows.length, moreColumns: widest > width };
}

// The settings some tools keep at the top of a document are not part of its text: they show as they are written.
const settingsAsCode = (text: string) => text.replace(/^---\n(?=[\w-]+:)([\s\S]*?)\n---(?=\n|$)/, '```\n$1\n```\n');

function Table(props: { grid: Grid }) {
  const note = () => {
    const { rows: [names, ...rest], moreRows, moreColumns } = props.grid;
    if (moreRows && moreColumns) return t('file.rowsColumns', { rows: rest.length, columns: names!.length });
    if (moreRows) return t('file.rows', { count: rest.length });
    return moreColumns ? t('file.columns', { count: names!.length }) : '';
  };
  return (
    <>
      <Show when={note()}><p class="side-meta">{note()}</p></Show>
      <div class="md" style={{ 'min-width': 0 }}>
        {/* A narrow panel scrolls the table sideways instead of breaking its words. */}
        <table style={{ 'overflow-wrap': 'normal', 'white-space': 'pre-line' }}>
          <thead><tr><For each={props.grid.rows[0]}>{(cell) => <th scope="col">{cell}</th>}</For></tr></thead>
          <tbody><For each={props.grid.rows.slice(1)}>{(row) => <tr><For each={row}>{(cell) => <td>{cell}</td>}</For></tr>}</For></tbody>
        </table>
      </div>
    </>
  );
}

const failed = (key: string): FileView => ({ path: '', first: 1, text: '', total: 0, tooLarge: false, binary: false, error: key });

export function FilePane(props: { conversationId: string; at: string; onBack: () => void; onClose: () => void }) {
  return <FileReader {...props} head={(path) => {
    const name = () => path().split(/[\\/]/).pop() || path();
    return <div class="rc-head side-head">
      <button class="iconbtn back" aria-label={t('agent.back')} title={t('agent.back')} onClick={props.onBack}><Icon name="left" /></button>
      <h2 id="running-title" class="display" title={path()}>{name()}</h2>
      <button class="iconbtn pane-close" aria-label={t('run.close')} title={t('run.close')} onClick={props.onClose}><Icon name="close" /></button>
    </div>;
  }} />;
}

/** The file itself under a head of the caller's own. With `session` its pictures, sounds and videos show too: the project map reads
 * that way, where `offline` also keeps a page from asking the web for anything; a diagram still loads what draws it, as in a reply. */
export function FileReader(props: {
  conversationId: string; at: string; onBack: () => void; onClose: () => void; head: (path: () => string) => JSX.Element;
  /** Another value reads the same file again. */
  edited?: string; session?: MediaSession; offline?: boolean; words?: (text: string, path: string) => string;
}) {
  // One value, so a picture goes away whole when a text opens after it, and never asks for the kind of a file that is not one.
  /** The map knows the name the disk has; the engine reads `%20` in one as a space. */
  const exact = (at: string) => (props.session ? at.replace(/%/g, '%25') : at);
  const media = createMemo((): MediaRef | undefined => {
    const kind = props.session && mediaKind(props.at);
    void props.edited;
    if (kind) props.session!.forget(props.at);
    return kind ? { path: props.at, name: props.at.split('/').pop()!, kind } : undefined;
  });
  // One string, so the file is read again only when another one opens, never on a change elsewhere in the conversation.
  const [view, { refetch }] = createResource(
    () => (media() ? undefined : JSON.stringify([props.conversationId, props.at, props.edited])),
    (key) => {
      const [id, at] = JSON.parse(key) as [string, string];
      return api.readFileAt(id, exact(at)).catch(() => failed('error.file.read'));
    },
  );
  const lines = createMemo(() => (view()?.text ? view()!.text.split('\n') : []));
  const colours = createMemo(() => { const v = view(); return v?.text && !reading() ? colouredLines(v.text, v.path) : undefined; });
  const path = () => (!media() && !view.loading && view()?.path) || props.at;
  const marked = (n: number) => {
    const v = view();
    return !!v?.line && n >= v.line && n <= (v.end ?? v.line);
  };
  // What a person can read without its marks: a page, or the rows of a table (with its first line, which names the columns).
  const readable = createMemo((): { page: string } | { drawn: VisualAnswer } | Grid | undefined => {
    const v = view();
    if (!v || !lines().length) return;
    const text = v.text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
    if (/\.(?:md|markdown)$/i.test(v.path)) return { page: settingsAsCode(props.words?.(text, v.path) ?? text) };
    const kind = /\.html?$/i.test(v.path) ? 'html' : /\.svg$/i.test(v.path) ? 'svg' : /\.(?:mmd|mermaid)$/i.test(v.path) ? 'mermaid' : undefined;
    // Half a page is no page: one cut at the last line shown stays as its lines.
    if (kind) return v.total > lines().length ? undefined : { drawn: { id: 'file', name: v.path, kind, versions: [{ messageId: '', block: 0, start: 0, end: 0, kind, source: text, file: exact(v.path) }] } };
    if (!/\.[ct]sv$/i.test(v.path) || v.first > 1) return;
    const grid = tableOf(v.path, text);
    return grid.rows.length ? grid : undefined;
  });
  const cut = () => !!view() && view()!.total > lines().length;
  const long = () => {
    const read = readable();
    return cut() || (!!read && 'page' in read && read.page.length > PAGE);
  };
  // The person's choice belongs to the file on screen: the next one opens its own way.
  const [picked, setPicked] = createSignal<{ of?: FileView; side: 'read' | 'source' }>();
  const side = () => (picked() && picked()!.of === view() ? picked()!.side : view()?.line || long() ? 'source' : 'read');
  const reading = () => (side() === 'read' ? readable() : undefined);
  const drawn = () => { const read = reading(); return !!read && 'drawn' in read; };
  let body: HTMLDivElement | undefined;
  createEffect(() => {
    if (!lines().length || !view()?.line || reading()) return;
    queueMicrotask(() => body?.querySelector('.file-line.mark')?.scrollIntoView({ block: 'center' }));
  });
  const where = () => {
    const v = view();
    if (!v?.line) return '';
    return v.end ? t('file.lines', { from: v.line, to: v.end }) : t('file.line', { line: v.line });
  };
  const part = () => {
    const v = view();
    const read = reading();
    // The table says itself how many of its rows are here.
    if (!v || (read && 'rows' in read && read.moreRows)) return '';
    return [
      cut() && t('file.part', { from: v.first, to: v.first + lines().length - 1, total: v.total }),
      long() && readable() && !v.line && !read && t('file.longSource'),
    ].filter(Boolean).join(' ');
  };
  /** In another folder of this PC: its whole path is what names it. */
  const away = () => props.offline || /^(?:[a-z]:)?\//i.test(view()?.path ?? '');
  const outside = (reveal: boolean) => attempt(async () => {
    if (!(await api.openLinkedFile(props.conversationId, exact(path()), reveal))) throw 'error.file.missing';
  });
  return (
    <>
      {props.head(path)}
      {/* The path and its action stay above the lines, which scroll to the marked one. */}
      <Show when={media() || (view() && !view.loading && !view()!.error)}>
        <div class="file-meta">
          <Show when={path().includes('/')}><span class="side-meta change-path"><Breakable text={path()} /></span></Show>
          <Show when={where()}><span class="side-meta">{where()}</span></Show>
          <Show when={readable()}>
            <Segmented id="file-side" bare label={t('file.side')} value={side()} options={[['read', t(!('drawn' in readable()!) ? 'file.read' : /\.html?$/i.test(view()!.path) ? 'visual.page' : 'visual.drawing')], ['source', t('file.source')]]}
              onPick={(next) => setPicked({ of: view(), side: next })} />
          </Show>
          <span class="file-acts">
            <Show when={opensOutside(path())}><button class="btn ghost" title={t('file.openHint')} onClick={() => outside(false)}>{t('file.open')}</button></Show>
            <button class="btn ghost" onClick={() => outside(true)}>{t('files.show')}</button>
          </span>
        </div>
      </Show>
      <div class="rc-body side-body file-view" tabindex={-1} classList={{ 'file-drawn': !!drawn() }} ref={(el) => (body = el)}>
        <Show when={!media()} fallback={<Show keyed when={media()}>{(one) => <ReplyMedia session={props.session!} media={one} />}</Show>}>
        {/* The same file read again stays on the screen until the new words are here. */}
        <Show when={view() && (!view.loading || view()!.path === props.at)} fallback={<p class="side-meta" role="status">{t('file.loading')}</p>}>
          <Show
            when={!view()?.error}
            fallback={<>
              <p class="side-meta" role="status">{fromEngine(view()?.error ?? 'error.file.read')}</p>
              <Show when={view()?.error === 'error.file.read'}><button class="btn ghost" onClick={() => void refetch()}>{t('changes.retry')}</button></Show>
            </>}
          >
            <Show when={!view()!.tooLarge} fallback={<p class="side-meta">{t('file.tooLarge')}</p>}>
              <Show when={!view()!.binary} fallback={<p class="side-meta">{t('file.binary')}</p>}>
                <Show when={lines().length} fallback={<p class="side-meta">{t('file.empty')}</p>}>
                  <Show when={part()}><p class="side-meta">{part()}</p></Show>
                  <Show keyed when={reading()} fallback={
                    <pre class="file-text" aria-label={view()!.path}>
                      <For each={lines()}>{(line, i) => <span class="file-line" classList={{ mark: marked(view()!.first + i()) }} data-n={view()!.first + i()}>{line ? colours()?.[i()] ?? line : ' '}</span>}</For>
                    </pre>
                  }>
                    {(what) => 'drawn' in what
                      ? <VisualPane bare offline={props.offline ? what.drawn.kind !== 'mermaid' : away()} answer={what.drawn} open={{ conversationId: props.conversationId, answerId: 'file', messageId: '', block: 0, file: exact(view()!.path) }} onBack={props.onBack} onClose={props.onClose} />
                      : 'rows' in what ? <Table grid={what} />
                      : <div class="md" style={{ 'min-width': 0 }} onClick={openLinks}>
                        <Show when={props.session} fallback={<Markdown text={what.page} file={view()!.path} />}>{(session) => <ReplyMediaContext.Provider value={session}><Markdown text={what.page} file={view()!.path} /></ReplyMediaContext.Provider>}</Show>
                      </div>}
                  </Show>
                </Show>
              </Show>
            </Show>
          </Show>
        </Show>
        </Show>
      </div>
    </>
  );
}
