import { createEffect, createMemo, createSignal, createUniqueId, For, on, onCleanup, onMount, Show } from 'solid-js';
import { createStore, unwrap } from 'solid-js/store';
import { api, failureOf, type SkillDraft, type SkillProposal, type ToolRow } from './api.ts';
import { Segmented } from './controls.tsx';
import { Icon } from './Glyphs.tsx';
import { pressed } from './keys.ts';
import { StateGlyph } from './icons/kinds.tsx';
import { findWords } from './find-words.ts';
import { catalogName, failureText, LANGUAGES, lang, t } from './i18n.ts';
import { glyph, isSkill, lineOf, retired, written } from './catalog-rows.tsx';
import { Markdown, openLinks } from './markdown.tsx';
import { askAi, asks, CREATE, dropAsk, keepRequest, keepSkill, keptRequest, keptSkill, NEW, type SkillText, stopAsking } from './skill-draft.ts';
import { fileName, MAIN, SkillChanges, SkillFacing } from './SkillReader.tsx';

/** The first words of "when" are what the AI has in view while it chooses. */
const SEEN = 120;
type Look = 'write' | 'read' | 'changed';

/** One place to say what an AI should do to the skill on screen; what it proposes is read in the page beside it. */
export function AskPanel(props: { working: boolean; error?: string; answered?: { request: string; note: string }; ask: (request: string) => void; stop: () => void; talk?: () => void }) {
  const id = createUniqueId();
  const [request, setRequest] = createSignal('');
  let field: HTMLTextAreaElement | undefined;
  const send = (text: string) => { if (!text.trim()) field?.focus(); else if (!props.working) props.ask(text.trim()); };
  const ideas = () => [t('skill.idea.shorter'), t('skill.idea.language', { language: LANGUAGES.find((one) => one.code === lang())?.name ?? '' }), t('skill.idea.example'), t('skill.idea.check')];
  createEffect(on(() => props.answered, (answered) => { if (answered) setRequest(''); }, { defer: true }));
  return <aside class="skill-ask" aria-labelledby={id} data-skill-ask>
    <h2 id={id}>{t('skill.ask')}</h2>
    <p class="hint">{t('skill.ask.how')}</p>
    <Show when={props.answered}>{(said) => <><Show when={said().request}><p class="skill-said">{said().request}</p></Show><p class="skill-answer" role="status">{said().note || t('skill.ask.ready')}</p></>}</Show>
    <form onSubmit={(e) => { e.preventDefault(); send(request()); }}>
      <textarea ref={(el) => (field = el)} rows={props.answered ? 2 : 3} aria-label={t('skill.ask')} placeholder={t(props.answered ? 'skill.ask.adjustExample' : 'skill.ask.example')} value={request()} onInput={(e) => setRequest(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(request()); } }} />
      <div class="skill-ask-foot"><span class="hint">{t('skill.ask.cost')}</span><Show when={props.working} fallback={<button type="submit" class="btn" classList={{ primary: !!request().trim(), secondary: !request().trim() }} data-skill-propose>{t(props.answered ? 'skill.ask.adjust' : 'skill.ask.send')}</button>}>
        <p class="skill-working" role="status"><StateGlyph state="working" small />{t('skill.ask.working')}<button type="button" class="btn ghost" data-skill-ask-stop onClick={() => props.stop()}>{t('catalog.batchStop')}</button></p>
      </Show></div>
    </form>
    <Show when={props.error}>{(error) => <p class="skill-bad" role="alert">{error()}</p>}</Show>
    <Show when={!props.answered && !props.working}><h3>{t('skill.ideas')}</h3><ul class="skill-ideas"><For each={ideas()}>{(idea) => <li><button type="button" onClick={() => send(idea)}>{idea}</button></li>}</For></ul></Show>
    <Show when={props.talk}><button type="button" class="link skill-talk" onClick={() => props.talk?.()}><Icon name="chat" small />{t('skill.talk')}</button></Show>
  </aside>;
}

/** Writes one skill by hand or with an AI's help: a new one, another version of the person's, or their version of a catalog one. */
export function SkillEditor(props: {
  /** Missing for a new one. */
  row?: ToolRow;
  /** What an agent left in a conversation: it opens as a proposal over what the skill says now. */
  draft?: SkillDraft;
  /** The original is another now: an AI joins both, with nothing lost. */
  join?: boolean;
  back: () => void; backTo: string;
  heading: (el: HTMLHeadingElement) => void;
  saved: (id: string) => void;
  dropped: (draft: SkillDraft) => void;
  talk?: (text: string) => void;
}) {
  /** Mostly somebody else's words, often in English: the spelling of the person's language would underline all of it. */
  const theirs = () => !!props.row && !written(props.row);
  const id = props.row?.id, key = props.draft ? `draft-${props.draft.id}` : id ?? NEW;
  const base = props.row?.own?.versions[0]?.digest ?? null;
  const named = !props.row || !props.row.own?.copy && !!props.row.own;
  const ids = { name: createUniqueId(), use: createUniqueId(), body: createUniqueId(), bad: createUniqueId() };
  let gone = false, form: HTMLElement | undefined;
  onCleanup(() => (gone = true));
  const empty = (): SkillText => ({ name: id ? catalogName(id) : '', use: '', body: '', files: {}, base });
  const [now, setNow] = createStore<SkillText>(empty());
  /** What is saved: the text before anything the person or the AI did here. */
  const [first, setFirst] = createSignal<SkillText | undefined>(id ? undefined : empty());
  /** The Catalog's own text under a version of it. While the person only writes above it, it stays folded. */
  const [original, setOriginal] = createSignal<{ use: string; body: string }>();
  const [whole, setWhole] = createSignal(false);
  const [useOpen, setUseOpen] = createSignal(false);
  const above = () => {
    const under = original()?.body, body = now.body;
    if (!under || whole() || !body.endsWith(under)) return undefined;
    const mine = body.slice(0, body.length - under.length);
    return !mine ? '' : mine.endsWith('\n\n') ? mine.slice(0, -2) : undefined;
  };
  const [files, setFiles] = createSignal<string[]>([]);
  const [failed, setFailed] = createSignal<string>();
  const [look, setLook] = createSignal<Look>('write');
  const [path, setPath] = createSignal(MAIN);
  const [saving, setSaving] = createSignal(false);
  const [bad, setBad] = createSignal<{ at: 'name' | 'use' | 'body' | 'page'; text: string; stale?: boolean }>();
  const [adding, setAdding] = createSignal<string>();
  const dirty = createMemo(() => {
    const was = first();
    return !!was && (now.name !== was.name || now.use !== was.use || now.body !== was.body || Object.keys(now.files).length > 0);
  });
  const load = async () => {
    if (!id) return;
    setFailed(undefined);
    try {
      const [{ use = '', body = '', files }, under] = await Promise.all([api.skillRead(id), props.row?.own?.copy ? api.skillRead(id, undefined, 'original').catch(() => undefined) : undefined]);
      if (gone) return;
      const saved = { name: catalogName(id), use, body, files: {}, base };
      if (theirs()) setOriginal(props.row?.own ? under && { use: under.use ?? '', body: under.body ?? '' } : { use, body });
      setFiles(files.map((file) => file.path));
      setNow({ ...saved, ...keptSkill(key), files: { ...keptSkill(key)?.files } });
      setFirst(saved);
    } catch (error) { if (!gone) setFailed(failureText(error)); }
  };
  if (!id) { const waiting = keptSkill(key); if (waiting) setNow(waiting); }
  onMount(() => void load());
  createEffect(() => {
    const text: SkillText = { name: now.name, use: now.use, body: now.body, files: { ...now.files }, base: now.base };
    if (first()) keepSkill(key, dirty() ? text : undefined);
  });

  // ---- What an AI proposes ----
  const [offered, setOffered] = createSignal<{ request: string; proposal: SkillProposal } | undefined>(props.draft ? { request: '', proposal: props.draft } : undefined);
  const asked = () => asks[key];
  createEffect(() => { const ask = asked(); if (ask?.state === 'ready' && ask.proposal) { setOffered({ request: ask.request, proposal: unwrap(ask.proposal) }); setPath(MAIN); } });
  const ask = (request: string, original = false) => {
    setBad(undefined);
    const about = offered()?.proposal ?? now;
    void askAi(key, { ...(id ? { id } : {}), name: about.name || t('skill.new'), use: about.use, body: about.body, ...(original ? { original } : {}) }, request);
  };
  // The page was opened to join both versions: asked once, and only when nothing waits here already.
  createEffect(on(first, (ready) => { if (ready && props.join && !asked() && !offered()) ask(t('skill.join.request'), true); }));
  /** A whole new skill: nothing to compare it with, so it is read as text. */
  const fresh = () => !id && !now.body.trim() ? offered()?.proposal : undefined;
  const refuse = () => { setOffered(undefined); dropAsk(key); if (props.draft) props.dropped(props.draft); };
  const take = () => {
    const { name, use, body } = offered()!.proposal;
    setNow({ ...(named && name ? { name } : {}), use, body });
    setOffered(undefined); dropAsk(key); setLook('write');
  };

  const save = async () => {
    if (saving()) return;
    setBad(undefined);
    const missing = named && !now.name.trim() ? 'name' : !now.use.trim() ? 'use' : !now.body.trim() ? 'body' : undefined;
    if (missing) {
      setPath(MAIN); setLook('write'); setBad({ at: missing, text: t(`error.tools.own.${missing}`) });
      queueMicrotask(() => form?.querySelector<HTMLElement>(`[data-skill-field="${missing}"]`)?.focus());
      return;
    }
    setSaving(true);
    try {
      const { name, use, body, files, base } = unwrap(now);
      const done = await api.skillSave({ ...(id ? { id } : {}), base, name: name.trim(), use: use.trim(), body, ...(Object.keys(files).length ? { files: { ...files } } : {}) });
      keepSkill(key, undefined); setFirst(undefined); dropAsk(key);
      if (props.draft) await api.skillDraftDrop(props.draft.id).catch(() => {});
      props.saved(done);
    } catch (error) {
      if (gone) return;
      const said = failureOf(error).key;
      setBad({ at: said === 'error.tools.own.name' || said === 'error.tools.own.nameTaken' ? 'name' : said === 'error.tools.own.use' ? 'use' : said === 'error.tools.own.body' ? 'body' : 'page', text: failureText(error), stale: said === 'error.tools.own.changed' });
    } finally { if (!gone) setSaving(false); }
  };
  const discard = () => {
    keepSkill(key, undefined); setBad(undefined);
    if (!id) { setFirst(undefined); props.back(); return; }
    setNow({ ...first()!, files: {} }); setPath(MAIN); setLook('write');
  };

  // ---- Its other files ----
  const shown = () => [...files().filter((file) => file !== MAIN && now.files[file] !== null), ...Object.keys(now.files).filter((file) => now.files[file] !== null && !files().includes(file))];
  const [other, setOther] = createSignal<{ path: string; text?: string; failed?: string }>();
  const openFile = async (file: string) => {
    setPath(file); setBad(undefined);
    if (file === MAIN || typeof now.files[file] === 'string') return;
    setOther(undefined);
    try { const { text } = await api.skillRead(id!, file); if (!gone && path() === file) setOther({ path: file, text }); }
    catch (error) { if (!gone && path() === file) setOther({ path: file, failed: failureText(error) }); }
  };
  const fileText = () => now.files[path()] ?? (other()?.path === path() ? other()!.text : undefined);
  const addFile = () => {
    const file = adding()?.trim().replaceAll('\\', '/');
    if (!file) return setAdding(undefined);
    const named = /\.[a-z0-9]+$/i.test(file) ? file : `${file}.md`;
    if (named !== MAIN && !shown().includes(named)) setNow('files', named, '');
    setAdding(undefined); void openFile(named);
  };
  const dropFile = () => { const file = path(); if (files().includes(file)) setNow('files', file, null); else setNow('files', file, undefined!); setPath(MAIN); };

  const title = () => !id ? fresh()?.name || now.name || t('skill.new') : named ? catalogName(id) : t('skill.yoursOf', { name: catalogName(id) });
  const state = () => offered() ? t(props.draft?.conversation && !asked() ? 'skill.offer.left' : 'skill.offer') : saving() ? t('catalog.working') : dirty() ? t('skill.unsaved') : id && !props.row?.own ? t('skill.copyNote') : '';
  const wrong = (at: 'name' | 'use' | 'body') => <Show when={bad()?.at === at}><p class="skill-bad" id={ids.bad} role="alert">{bad()!.text}</p></Show>;
  const marks = (at: 'name' | 'use' | 'body') => ({ 'aria-invalid': bad()?.at === at ? true : undefined, 'aria-describedby': bad()?.at === at ? ids.bad : undefined }) as const;
  return <article class="catalog-page skill-editor" data-skill-editor ref={(el) => (form = el)}
    onKeyDown={(e) => { if (pressed(e, 'save')) { e.preventDefault(); if (dirty() && !offered()) void save(); } }}>
    <div class="catalog-return"><button type="button" class="btn ghost" onClick={() => props.back()}><Icon name="left" small />{props.backTo}</button>
      <div class="catalog-hero-actions"><Show when={offered()} fallback={<>
        <Show when={dirty()}><button type="button" class="btn secondary" data-skill-discard disabled={saving()} onClick={discard}>{t('skill.discard')}</button></Show>
        <button type="button" class="btn primary" data-skill-save disabled={saving() || !dirty()} onClick={() => void save()}>{t(theirs() ? 'skill.save.mine' : 'skill.save')}</button>
      </>}>
        <button type="button" class="btn secondary" data-skill-refuse onClick={refuse}>{t('skill.offer.no')}</button>
        <button type="button" class="btn primary" data-skill-take onClick={take}>{t(fresh() ? 'skill.offer.take' : 'skill.offer.yes')}</button>
      </Show></div>
    </div>
    <header class="catalog-hero">
      <div class="catalog-hero-text"><h1 class="display" ref={props.heading} tabindex="-1">{title()}</h1><p class="catalog-meta" role="status">{state()}</p></div>
    </header>
    <Show when={bad()?.at === 'page'}><div class="catalog-notice" role="alert"><span>{bad()!.text}</span><Show when={bad()!.stale}><button type="button" class="btn secondary" onClick={() => { keepSkill(key, undefined); setFirst(undefined); props.back(); }}>{t('skill.openSaved')}</button></Show></div></Show>
    <Show when={first()} fallback={<Show when={failed()} fallback={<p role="status">{t('skill.reading')}</p>}><div class="catalog-notice" role="alert"><span>{failed()}</span><button type="button" class="btn secondary" onClick={() => void load()}>{t('catalog.retry')}</button></div></Show>}>
      <div class="skill-desk">
        <div class="skill-write" inert={saving()} aria-busy={saving()}><Show when={offered()} fallback={<>
          <Show when={named}><div class="skill-field"><label for={ids.name}>{t('skill.name')}</label>
            <input id={ids.name} class="field" data-skill-field="name" autocomplete="off" maxlength="80" placeholder={t('skill.name.example')} value={now.name} {...marks('name')} onInput={(e) => setNow('name', e.currentTarget.value)} />{wrong('name')}</div></Show>
          <div class="skill-field"><div><label for={ids.use}>{t('skill.when')}</label><Show when={now.use.length <= SEEN && (useOpen() || now.use !== original()?.use)}><span class="hint">{t('skill.when.count', { n: now.use.length, total: SEEN })}</span></Show></div>
            <Show when={useOpen() || now.use !== original()?.use} fallback={<div class="skill-folded"><p>{lineOf({ ...props.row!, own: undefined })}</p><button type="button" class="btn ghost" data-skill-use-open onClick={() => { setUseOpen(true); queueMicrotask(() => document.getElementById(ids.use)?.focus()); }}>{t('skill.when.open')}</button></div>}>
            <textarea id={ids.use} class="field" data-skill-field="use" rows="1" spellcheck={!theirs()} maxlength="1024" placeholder={t('skill.when.example')} value={now.use} {...marks('use')} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} onInput={(e) => setNow('use', e.currentTarget.value.replace(/\s*\n\s*/g, ' '))} />
            <Show when={now.use.length > SEEN}><p class="hint">{t('skill.when.long')}</p><p class="skill-seen" data-skill-seen>{now.use.slice(0, SEEN)}…</p></Show></Show>{wrong('use')}</div>
          <div class="skill-field grow"><div><label for={ids.body}>{path() !== MAIN ? fileName(path()) : t(look() === 'write' && above() !== undefined ? 'skill.mine' : 'skill.body')}</label>
            <Show when={path() === MAIN} fallback={<button type="button" class="btn ghost" data-skill-file-drop onClick={dropFile}>{t('skill.file.drop')}</button>}>
              {/* Over a folded original the field holds only the person's own lines: there is nothing else to look at yet. */}
              <Show when={look() !== 'write' || above() === undefined}><Segmented<Look> id="skill-editor-look" bare label={t('skill.look')} value={look()} options={[['write', t('skill.look.write')], ['read', t('skill.look.read')], ...(id ? [['changed', t('skill.changed')] as [Look, string]] : [])]} onPick={setLook} /></Show>
            </Show></div>
            <Show when={path() === MAIN} fallback={<Show when={fileText() !== undefined} fallback={<p class="hint">{other()?.failed ?? (other() ? t('skill.notText') : t('skill.reading'))}</p>}>
              <textarea id={ids.body} class="field" data-skill-field="file" spellcheck={false} value={fileText()} onInput={(e) => setNow('files', path(), e.currentTarget.value)} /></Show>}>
              <Show when={look() === 'write' && above() !== undefined}>
                <textarea id={ids.body} class="field" data-skill-field="mine" placeholder={t('skill.ask.example')} value={above()} onInput={(e) => setNow('body', e.currentTarget.value ? `${e.currentTarget.value}\n\n${original()!.body}` : original()!.body)} />
                <p class="hint">{t('skill.mine.note')}</p>
                <div class="skill-folded"><p>{t('skill.original')}<Show when={lang() !== 'en'}><small>{t('skill.glance.english')}</small></Show></p><button type="button" class="btn ghost" data-skill-original-open onClick={() => { setWhole(true); queueMicrotask(() => document.getElementById(ids.body)?.focus()); }}>{t('skill.original.open')}</button></div>
              </Show>
              <Show when={look() === 'write' && above() === undefined}><textarea id={ids.body} class="field" data-skill-field="body" spellcheck={!theirs()} placeholder={t('skill.body.example')} value={now.body} {...marks('body')} onInput={(e) => setNow('body', e.currentTarget.value)} /></Show>
              <Show when={look() === 'read'}><div class="skill-text" onClick={openLinks} tabindex="0" role="region" aria-label={t('skill.body')}><Show when={now.body.trim()} fallback={<p class="hint">{t('skill.empty')}</p>}><Markdown text={now.body} /></Show></div></Show>
              <Show when={look() === 'changed'}><SkillChanges before={first()!.body} after={now.body} none={t('skill.same')} /></Show>
              {wrong('body')}
            </Show></div>
          {/* A catalog skill can bring dozens of files, and hardly anyone changes them: a long list stays folded. */}
          <details class="catalog-fold" data-skill-files open={shown().length < 6}><summary><Icon name="right" small /><span>{t('skill.files')}</span><span class="hint">{t('skill.files.note')}</span></summary>
          <div class="skill-chips" role="group" aria-label={t('skill.files')}>
            <For each={[MAIN, ...shown()]}>{(file) => <button type="button" class="chip" aria-pressed={path() === file} data-skill-chip={file} title={file} onClick={() => void openFile(file)}>{fileName(file)}</button>}</For>
            <Show when={adding() !== undefined} fallback={<button type="button" class="chip" data-skill-file-add onClick={() => setAdding('')}><Icon name="plus" small />{t('skill.file.add')}</button>}>
              <input class="field sm" aria-label={t('skill.file.name')} placeholder={t('skill.file.example')} value={adding()} ref={(el) => queueMicrotask(() => el.focus())} onInput={(e) => setAdding(e.currentTarget.value)} onBlur={addFile}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addFile(); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setAdding(undefined); } }} />
            </Show>
          </div>
          </details>
        </>}>{(offer) => <div class="skill-offer" data-skill-offer>
          <Show when={props.draft?.skill && props.draft.base !== undefined && props.draft.base !== base}><p class="skill-bad">{t('skill.offer.older')}</p></Show>
          <Show when={named && !fresh() && offer().proposal.name !== now.name}><p class="skill-field"><b>{t('skill.name')}</b><span>{offer().proposal.name}</span></p></Show>
          <Show when={offer().proposal.use !== now.use}><p class="skill-field"><b>{t('skill.when')}</b><span>{offer().proposal.use}</span></p></Show>
          <Show when={fresh()} fallback={<><h2>{t('skill.changed.title')}</h2><SkillChanges before={now.body} after={offer().proposal.body} none={t('skill.offer.same')} /></>}>
            {(whole) => <div class="skill-field"><b>{t('skill.body')}</b><div class="skill-text" onClick={openLinks} tabindex="0" role="region" aria-label={t('skill.body')}><Markdown text={whole().body} /></div></div>}</Show>
        </div>}</Show></div>
        <AskPanel working={asked()?.state === 'working'} error={asked()?.error} answered={offered() && { request: offered()!.request, note: offered()!.proposal.note }} ask={ask} stop={() => stopAsking(key)}
          talk={props.talk && id ? () => props.talk!(t('skill.talk.text', { name: catalogName(id), id })) : undefined} />
      </div>
    </Show>
  </article>;
}

/** The person's version beside the original that changed: keep theirs, go back to it, or have an AI join both. */
export function SkillCompare(props: { row: ToolRow; back: () => void; backTo: string; heading: (el: HTMLHeadingElement) => void; keep: () => void; original: () => void; join: () => void; edit: () => void; busy: boolean }) {
  const question = createUniqueId();
  const [bodies, setBodies] = createSignal<{ mine: string; theirs: string }>();
  const [failed, setFailed] = createSignal<string>();
  let gone = false;
  onCleanup(() => (gone = true));
  const load = () => {
    setFailed(undefined);
    void Promise.all([api.skillRead(props.row.id), api.skillRead(props.row.id, undefined, 'original')])
      .then(([mine, theirs]) => { if (!gone) setBodies({ mine: mine.body ?? '', theirs: theirs.body ?? '' }); }, (error) => { if (!gone) setFailed(failureText(error)); });
  };
  onMount(load);
  const news = () => props.row.own?.original === 'changed';
  return <article class="catalog-page skill-editor" data-skill-compare>
    <div class="catalog-return"><button type="button" class="btn ghost" onClick={() => props.back()}><Icon name="left" small />{props.backTo}</button></div>
    <header class="catalog-hero">
      <div class="catalog-hero-text"><h1 class="display" ref={props.heading} tabindex="-1">{t('skill.compare.title', { name: catalogName(props.row.id) })}</h1><p class="catalog-meta">{t(news() ? 'skill.compare.changed' : 'skill.compare.how')}</p></div>
      <div class="catalog-hero-actions"><button type="button" class="btn secondary" data-compare-edit disabled={props.busy} onClick={() => props.edit()}><Icon name="edit" small />{t('skill.edit')}</button></div>
    </header>
    <Show when={bodies()} fallback={<Show when={failed()} fallback={<p role="status">{t('skill.reading')}</p>}><div class="catalog-notice" role="alert"><span>{failed()}</span><button type="button" class="btn secondary" onClick={load}>{t('catalog.retry')}</button></div></Show>}>
      {(both) => <><SkillFacing mine={both().mine} original={both().theirs} used={props.row.enabled !== false} />
        <section class="skill-decide" aria-labelledby={question}><div><h2 id={question}>{t('skill.compare.which')}</h2><p>{t(news() ? 'skill.join.note' : 'skill.compare.note')}</p></div>
          <div class="catalog-hero-actions">
            <button type="button" class="btn secondary" data-compare-original disabled={props.busy} onClick={() => props.original()}>{t('skill.original.use')}</button>
            <Show when={news()}><button type="button" class="btn secondary" data-compare-join disabled={props.busy} onClick={() => props.join()}>{t('skill.join')}</button></Show>
            <button type="button" class="btn primary" data-compare-keep disabled={props.busy} onClick={() => (news() ? props.keep() : props.back())}>{t('skill.keep')}</button>
          </div></section></>}
    </Show>
  </article>;
}

/** Four ways to a skill of one's own: say it and an AI writes, write it, start from one of the Catalog, or bring a folder. */
export function SkillCreate(props: { rows: readonly ToolRow[]; back: () => void; backTo: string; heading: (el: HTMLHeadingElement) => void; write: () => void; from: (id: string) => void; bring: () => void; busy: boolean }) {
  const id = createUniqueId();
  const [request, setRequest] = createSignal(keptRequest());
  const [picking, setPicking] = createSignal(false);
  const [query, setQuery] = createSignal('');
  const [started, setStarted] = createSignal(keptSkill(NEW));
  const asked = () => asks[CREATE];
  const found = () => findWords(props.rows.filter((row) => isSkill(row) && !retired(row)), query(), (row) => `${catalogName(row.id)} ${lineOf(row)}`).slice(0, 8);
  let field: HTMLTextAreaElement | undefined;
  const send = () => { if (!request().trim()) field?.focus(); else if (!started() && asked()?.state !== 'working') void askAi(CREATE, { name: '', use: '', body: '' }, request().trim()); };
  const way = (icon: 'edit' | 'folder', name: string, note: string, run: () => void) => <li><button type="button" class="skill-way" data-skill-way={icon} disabled={props.busy} onClick={run}>
    <Icon name={icon} /><b>{name}</b><span>{note}</span></button></li>;
  return <article class="catalog-page skill-create" data-skill-create>
    <div class="catalog-return"><button type="button" class="btn ghost" onClick={() => props.back()}><Icon name="left" small />{props.backTo}</button></div>
    <h1 class="display" ref={props.heading} tabindex="-1">{t('skill.create.title')}</h1>
    <p class="catalog-intro">{t('skill.create.what')}</p>
    <Show when={started()}>{(text) => <div class="catalog-strip" data-skill-started><Icon name="edit" small /><p>{t('skill.started', { name: text().name || t('skill.new') })}</p>
      <button type="button" class="btn ghost" onClick={() => { keepSkill(NEW, undefined); setStarted(undefined); }}>{t('skill.discard')}</button><button type="button" class="btn secondary" onClick={() => props.write()}>{t('skill.started.go')}</button></div>}</Show>
    <form class="skill-tell" onSubmit={(e) => { e.preventDefault(); send(); }}>
      <label for={id}>{t('skill.create.ask')}</label>
      <textarea id={id} ref={(el) => (field = el)} class="field" rows={5} placeholder={t('skill.create.example')} value={request()} readOnly={asked()?.state === 'working'} onInput={(e) => { setRequest(e.currentTarget.value); keepRequest(e.currentTarget.value); }} onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } }} />
      <Show when={asked()?.state === 'failed'}><p class="skill-bad" role="alert">{asked()!.error}</p></Show>
      <div><p class="hint">{t(started() ? 'skill.started.first' : asked()?.state === 'working' ? 'skill.create.leave' : 'skill.create.how')} <Show when={!started() && asked()?.state !== 'working'}>{t('skill.ask.cost')}</Show></p>
        <Show when={asked()?.state === 'working'} fallback={<button type="submit" class="btn primary" data-skill-write disabled={!!started()}>{t('skill.create.go')}</button>}>
          <p class="skill-working" role="status"><StateGlyph state="working" small />{t('skill.create.working')}<button type="button" class="btn ghost" onClick={() => stopAsking(CREATE)}>{t('catalog.batchStop')}</button></p></Show></div>
    </form>
    <h2>{t('skill.ways')}</h2>
    <ul class="skill-ways">
      {way('edit', t('skill.way.hand'), t('skill.way.hand.note'), () => props.write())}
      <li><button type="button" class="skill-way" data-skill-way="copy" aria-expanded={picking()} disabled={props.busy} onClick={() => setPicking(!picking())}><Icon name="copy" /><b>{t('skill.way.copy')}</b><span>{t('skill.way.copy.note')}</span></button></li>
      {way('folder', t('skill.way.folder'), t('skill.way.folder.note'), () => props.bring())}
    </ul>
    <Show when={picking()}><div class="skill-pick"><input class="field" type="search" aria-label={t('skill.way.copy')} placeholder={t('skill.way.copy.search')} value={query()} ref={(el) => queueMicrotask(() => el.focus())} onInput={(e) => setQuery(e.currentTarget.value)} />
          <Show when={found().length} fallback={<p class="hint" role="status">{t('skill.way.copy.none')}</p>}><ul><For each={found()}>{(row) => <li><button type="button" data-skill-from={row.id} onClick={() => props.from(row.id)}><Icon name={glyph(row)} small /><b>{catalogName(row.id)}</b><span>{lineOf(row)}</span></button></li>}</For></ul></Show></div></Show>
  </article>;
}
