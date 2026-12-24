// The part of Settings, Local models that brings a model to this PC: the search, the version that suits it and how far each
// download is. Nothing is asked of the site before the person presses a button.
import { createMemo, createSignal, For, Show } from 'solid-js';
import { api, type LocalModelsView, type LocalOffer, type LocalVersion } from './api.ts';
import { Group, Opt } from './controls.tsx';
import { Icon } from './Glyphs.tsx';
import { bytes, compact, failureText, fromEngine, t } from './i18n.ts';
import { attempt } from './refused.ts';
import { localDownloadLine, localDownloads } from './local-model.ts';

type Run = (id: string, work: () => Promise<unknown>) => Promise<boolean>;

export function LocalDownloads(props: { view?: LocalModelsView; busy: boolean; run: Run }) {
  const [words, setWords] = createSignal('');
  const [offers, setOffers] = createSignal<LocalOffer[]>();
  const [asking, setAsking] = createSignal<string>();
  const [failed, setFailed] = createSignal<string>();
  const [open, setOpen] = createSignal<string>();
  const [versions, setVersions] = createSignal<LocalVersion[]>();
  const [all, setAll] = createSignal(false);
  // The page's list is read when something starts or ends; every change of a download is said as it happens.
  const downloads = () => (props.view?.downloads ?? []).map((d) => localDownloads()[d.id] ?? d).filter((d) => d.state !== 'done' && d.state !== 'gone');

  /** The last question asked wins: an answer to an older one is dropped. */
  let turn = 0;
  const ask = async (what: string, work: () => Promise<unknown>) => {
    const mine = ++turn;
    setAsking(what);
    setFailed(undefined);
    try {
      const answer = await work();
      return mine === turn ? answer : undefined;
    } catch (error) {
      if (mine === turn) setFailed(failureText(error));
      return undefined;
    } finally {
      if (mine === turn) setAsking(undefined);
    }
  };
  const look = async (repo: string) => {
    if (open() === repo) { setOpen(undefined); return; }
    setOpen(repo);
    setVersions(undefined);
    setAll(false);
    const found = await ask(repo, () => api.localModelVersions(repo)) as LocalVersion[] | undefined;
    if (found) setVersions(found);
  };
  const search = async (text: string) => {
    setOpen(undefined);
    const found = await ask('search', () => api.searchLocalModels(text)) as LocalOffer[] | undefined;
    if (!found) return;
    setOffers(found);
    if (found.length === 1) void look(found[0]!.repo);
  };
  const best = createMemo(() => versions()?.find((v) => v.best) ?? versions()?.at(-1));
  const others = () => versions()?.filter((v) => v !== best()) ?? [];
  const act = (id: string, action: 'pause' | 'resume' | 'cancel') => props.run(id, () => api.localDownload(id, action));

  const version = (repo: string, v: LocalVersion) => (
    <div class="local-version" data-version={v.name}>
      <span class="st-text">
        <span class="st-name">{v.name}<Show when={v.best}><span class="local-best">{t('local.best')}</span></Show></span>
        <span class="st-hint" classList={{ 'local-problem': v.fit !== 'good' }}>{bytes(v.size)} · {t(`local.fit.${v.fit}`)}</span>
      </span>
      <button type="button" class="btn" classList={{ primary: v.best }} disabled={props.busy || v.fit === 'no'} aria-label={t('local.downloadOf', { name: repo, version: v.name })} onClick={() => void props.run(repo, () => api.downloadLocalModel(repo, v.name)).then((went) => { if (went) setOpen(undefined); })}>{t('local.download')}</button>
    </div>
  );

  return (
    <Group title={t('local.get')}>
      <For each={downloads().map((d) => d.id)}>
        {(id) => {
          const d = () => downloads().find((one) => one.id === id)!;
          return (
            <Show when={downloads().some((one) => one.id === id)}>
              <div class="local-head" data-download={id}>
                <span class="st-text">
                  <span class="st-name">{d().engine ? t('local.engineProgram') : d().name}</span>
                  <progress class="local-bar" max={d().size} value={d().done} aria-label={d().name} />
                  <span class="st-hint">{localDownloadLine(d())}</span>
                  <Show when={d().error}>{(why) => <span class="st-hint local-problem" role="alert">{fromEngine(why())}</span>}</Show>
                </span>
                <Show when={d().state !== 'installing'}>
                  <Show when={d().state === 'paused'} fallback={<button type="button" class="btn" disabled={props.busy} aria-label={t('local.pauseOf', { name: d().name })} onClick={() => void act(id, 'pause')}>{t('local.pause')}</button>}>
                    <button type="button" class="btn" disabled={props.busy} aria-label={t('local.resumeOf', { name: d().name })} onClick={() => void act(id, 'resume')}>{t('local.resume')}</button>
                  </Show>
                  <button type="button" class="btn ghost" disabled={props.busy} aria-label={t('local.cancelOf', { name: d().name })} onClick={() => void act(id, 'cancel')}>{t('local.cancel')}</button>
                </Show>
              </div>
            </Show>
          );
        }}
      </For>
      <Opt id="set-local-search" label={t('local.search')} hint={t('local.search.line')} htmlFor="local-search">
        <form class="local-search" onSubmit={(e) => { e.preventDefault(); void search(words()); }}>
          <input id="local-search" class="field" type="search" maxLength={300} spellcheck={false} autocomplete="off" placeholder={t('local.search.hint')} value={words()} onInput={(e) => setWords(e.currentTarget.value)} />
          <button type="submit" class="btn" disabled={asking() === 'search'}>{t(asking() === 'search' ? 'local.searching' : words().trim() ? 'local.searchDo' : 'local.popular')}</button>
        </form>
      </Opt>
      <Show when={failed()}><p class="hint local-problem local-empty" role="alert">{failed()}</p></Show>
      <Show when={offers()?.length === 0}><p class="hint local-empty" role="status">{t('local.noResults')}</p></Show>
      <For each={offers()}>
        {(offer) => {
          const [owner, name] = offer.repo.split('/') as [string, string];
          return (
            <div class="local-offer" data-offer={offer.repo}>
              <button type="button" class="local-offer-head" aria-expanded={open() === offer.repo} onClick={() => void look(offer.repo)}>
                <span class="st-text">
                  <span class="st-name">{name}</span>
                  <span class="st-hint">{offer.downloads ? t('local.offer.line', { owner, n: compact(offer.downloads) }) : owner}</span>
                </span>
                <Icon name={open() === offer.repo ? 'down' : 'right'} small />
              </button>
              <Show when={open() === offer.repo}>
                <div class="local-versions">
                  <Show when={asking() === offer.repo}><p class="hint" role="status">{t('local.versions.looking')}</p></Show>
                  <Show when={versions() && best()}>
                    {version(offer.repo, best()!)}
                    <Show when={!props.view?.engine && props.view?.ownEngine}>{(own) => <p class="hint">{t('local.withEngine', { size: bytes(own().size) })}</p>}</Show>
                    <Show when={all()} fallback={<Show when={others().length}><button type="button" class="btn ghost" onClick={() => setAll(true)}>{t('local.otherVersions', { n: others().length })}</button></Show>}>
                      <For each={others()}>{(v) => version(offer.repo, v)}</For>
                    </Show>
                    <button type="button" class="btn ghost" onClick={() => attempt(() => api.openLink(`https://huggingface.co/${offer.repo}`))}>{t('local.page')}</button>
                  </Show>
                </div>
              </Show>
            </div>
          );
        }}
      </For>
      <Opt id="set-local-folder" label={t('local.folder')} hint={props.view?.folder}>
        <button type="button" class="btn ghost" disabled={props.busy} onClick={() => void props.run('folder', () => api.chooseLocalFolder())}>{t('local.folderChange')}</button>
      </Opt>
    </Group>
  );
}
