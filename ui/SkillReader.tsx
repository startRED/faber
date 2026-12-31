import { createEffect, createMemo, createResource, createSignal, For, on, Show } from 'solid-js';
import { api, type SkillReading } from './api.ts';
import { Segmented } from './controls.tsx';
import { Icon } from './Glyphs.tsx';
import { bytes, failureText, t } from './i18n.ts';
import { countChanges, facing, lineDiff, nearChanges } from './line-diff.ts';
import { Markdown, openLinks } from './markdown.tsx';

export const MAIN = 'SKILL.md';
/** A file by what a person would call it: the skill's own sheet by its job, the others by their own path. */
export const fileName = (path: string) => (path === MAIN ? t('skill.main') : path);
const isMarkdown = (path: string) => /\.(?:md|markdown)$/i.test(path);

/** What the AI reads of a skill, file by file: drawn for reading, or its text exactly as it is. */
export function SkillReader(props: { id: string; version?: string }) {
  const [path, setPath] = createSignal(MAIN);
  const [raw, setRaw] = createSignal(false);
  createEffect(on(() => [props.id, props.version], () => setPath(MAIN), { defer: true }));
  const [read, { refetch }] = createResource(() => ({ id: props.id, version: props.version, path: path() }), async (asked): Promise<{ path: string; reading?: SkillReading; failed?: string }> => {
    try { return { path: asked.path, reading: await api.skillRead(asked.id, asked.path, asked.version) }; }
    catch (error) { return { path: asked.path, failed: failureText(error) }; }
  });
  const seen = () => read.latest;
  const files = () => seen()?.reading?.files ?? [];
  const text = () => seen()?.reading?.text;
  const total = () => files().reduce((all, file) => all + file.size, 0);
  return <div class="skill-reader" data-skill-reader aria-busy={read.loading}>
    <Show when={seen()} fallback={<p class="skill-reader-note" role="status">{t('skill.reading')}</p>}>
      <Show when={!seen()!.failed} fallback={<div class="skill-reader-note" role="alert"><p>{seen()!.failed}</p><button type="button" class="btn secondary" onClick={() => void refetch()}>{t('catalog.retry')}</button></div>}>
        <nav class="skill-files" aria-label={t('skill.files')}>
          <For each={files()}>{(file) => <button type="button" data-skill-file={file.path} aria-current={file.path === path() ? 'true' : undefined} title={file.path} onClick={() => setPath(file.path)}><Icon name="file" small /><span>{fileName(file.path)}</span></button>}</For>
          <p class="hint">{t('skill.filesTotal', { n: files().length, size: bytes(total()) })}</p>
        </nav>
        <div class="skill-sheet">
          <header><span>{fileName(path())}</span>
            <Show when={isMarkdown(path()) && text() !== undefined}><Segmented id="skill-look" bare label={t('skill.look')} value={raw() ? 'raw' : 'read'} options={[['read', t('skill.look.read')], ['raw', t('skill.look.raw')]]} onPick={(value) => setRaw(value === 'raw')} /></Show>
          </header>
          <div class="skill-text" onClick={openLinks} tabindex="0" role="region" aria-label={fileName(path())}>
            <Show when={text() !== undefined} fallback={<p class="hint">{t('skill.notText')}</p>}>
              <Show when={isMarkdown(path()) && !raw()} fallback={<pre>{text()}</pre>}><Markdown text={seen()!.reading!.body ?? text()!} /></Show>
            </Show>
          </div>
        </div>
      </Show>
    </Show>
  </div>;
}

/** How much of a text its page shows before "Read it all". */
const GLANCE = 1200;
/** On the skill's page, the person's own words: what their version has over the original, or the start of one they wrote. */
export function SkillGlance(props: { id: string; copy: boolean; version: string | undefined }) {
  const [read, { refetch }] = createResource(() => ({ id: props.id, copy: props.copy, version: props.version }), async ({ id, copy }) => {
    try {
      const [mine, original] = await Promise.all([api.skillRead(id), copy ? api.skillRead(id, undefined, 'original') : undefined]);
      return { mine: mine.body ?? mine.text ?? '', original: original?.body };
    } catch (error) { return { failed: failureText(error) }; }
  });
  const seen = () => read.latest;
  const lines = () => { const now = seen(); return now?.original === undefined ? [] : lineDiff(now.original, now.mine!); };
  const yours = () => (props.copy ? lines().filter((line) => line.kind === 'add').map((line) => line.text).join('\n') : seen()?.mine ?? '').trim().slice(0, GLANCE);
  return <div class="skill-glance" data-skill-glance aria-busy={read.loading}>
    <Show when={seen()} fallback={<p class="hint" role="status">{t('skill.reading')}</p>}>
      <Show when={!seen()!.failed} fallback={<div class="skill-reader-note" role="alert"><p>{seen()!.failed}</p><button type="button" class="btn secondary" onClick={() => void refetch()}>{t('catalog.retry')}</button></div>}>
        <Show when={props.copy}><p>{t('skill.glance.yours')}</p></Show>
        <Show when={yours()} fallback={<p class="hint">{t('skill.changed.count', countChanges(lines()))}</p>}><div class="skill-text" onClick={openLinks}><Markdown text={yours()} /></div></Show>
      </Show></Show>
  </div>;
}

/** What leaves one text and comes in another, near each change. */
export function SkillChanges(props: { before: string; after: string; none: string }) {
  const lines = () => lineDiff(props.before, props.after);
  const near = () => nearChanges(lines());
  return <Show when={near().length} fallback={<p class="hint skill-same">{props.none}</p>}>
    <p class="hint" data-skill-count>{t('skill.changed.count', countChanges(lines()))}</p>
    <pre class="skill-diff" tabindex="0" aria-label={t('skill.changed')}><For each={near()}>{(line) => <span data-line={line.kind || undefined}>{line.kind === 'gap' ? '⋯' : `${line.kind === 'add' ? '+' : line.kind === 'del' ? '−' : ' '} ${line.text}`}</span>}</For></pre>
  </Show>;
}

/** The person's text and the original side by side: only what differs, until the person asks for the equal lines too. */
export function SkillFacing(props: { mine: string; original: string; used: boolean }) {
  const [whole, setWhole] = createSignal(false);
  const lines = createMemo(() => lineDiff(props.mine, props.original));
  const near = createMemo(() => facing(nearChanges(lines(), 0)));
  const both = () => (whole() ? facing(lines()) : near());
  /** The rows of one passage joined, so each side reads as the page it is and not as its marks. */
  const passages = createMemo(() => {
    const all: { gap?: number; same: boolean; left?: string; right?: string }[] = [];
    const join = (a: string | undefined, b: string | undefined) => (a === undefined ? b : b === undefined ? a : `${a}\n${b}`);
    for (const row of both().rows) {
      const last = all.at(-1);
      if (row.gap || !last || last.gap || last.same !== !!row.same) all.push({ ...row, same: !!row.same });
      else { last.left = join(last.left, row.left); last.right = join(last.right, row.right); }
    }
    return all;
  });
  /** A side alone in having a passage says so: colour is never the only sign. */
  const side = (row: { same: boolean }, text: string | undefined, other: string | undefined, mine: boolean) => <td data-side={row.same ? 'same' : text === undefined ? 'none' : 'differs'}>
    <Show when={text !== undefined} fallback={t('skill.compare.nothing')}><Show when={mine && !row.same && other === undefined}><p class="skill-only">{t('skill.glance.yours')}</p></Show><Markdown text={text!} /></Show></td>;
  return <Show when={both().places} fallback={<p class="hint skill-same">{t('skill.compare.same')}</p>}>
    <p class="skill-places"><b data-skill-places>{t(both().places === 1 ? 'skill.compare.place' : 'skill.compare.places', { n: both().places })}</b></p>
    <table class="skill-facing">
      <thead><tr><th scope="col">{t('skill.compare.mine')}<Show when={props.used}><span class="skill-used"><Icon name="check" small />{t('skill.version.now')}</span></Show></th><th scope="col">{t('skill.original')}</th></tr></thead>
      <tbody><For each={passages()}>{(row) => <Show when={row.gap} fallback={<tr>{side(row, row.left, row.right, true)}{side(row, row.right, row.left, false)}</tr>}>
        <tr><td colSpan={2} data-side="gap"><button type="button" class="link" data-compare-whole onClick={() => setWhole(true)}>{t('skill.compare.equal')}</button></td></tr></Show>}</For></tbody>
    </table>
  </Show>;
}
