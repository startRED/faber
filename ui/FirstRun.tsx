import { createEffect, createSignal, For, type JSX, onCleanup, onMount, Show } from 'solid-js';
import themes from '../assets/themes.json';
import { api, type Look, type PermissionMode, type Profile, type Settings, type Vendor } from './api.ts';
import { applyLook } from './appearance.ts';
import { Collapse } from './controls.tsx';
import { Icon, VendorMark } from './Glyphs.tsx';
import { failureText, lang, t } from './i18n.ts';
import { vendorName } from './models.ts';
import type { Section } from './Settings.tsx';
import type { Key } from './locales/en.ts';
import { Mark } from './Mark.tsx';
import { FaberPlace } from './Place.tsx';
import { Setup } from './Setup.tsx';

// The first run (board F01): one screen with no sidebar that asks one question, how much opens beside the chat, and starts the
// first conversation. The account cards (ui/Setup.tsx) wait inside its "Customize installation". The stage is a modal dialog:
// nothing else is on screen.

const PROFILES: readonly Profile[] = ['chat', 'browser', 'tools'];

export function StorageQuestion(props: { onDone: () => void; onError: (error: unknown) => void }) {
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<unknown>();
  // Faber itself goes to the other disk; where it cannot, only new copies and tools do.
  const [movable, setMovable] = createSignal(false);
  onMount(() => void api.placeStatus().then((place) => setMovable(place.movable), () => {}));
  const save = async (reset: boolean) => {
    if (busy()) return;
    setBusy(true);
    setError(undefined);
    try {
      if (await api.storageChoose(reset)) props.onDone();
    } catch (failure) {
      if (reset) {
        props.onError(failure);
        props.onDone();
      } else {
        setError(failure);
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <Stage labelledby="first-storage-title">
      <Title id="first-storage-title" text={t(movable() ? 'set.place' : 'set.storage.location')} />
      <p class="sub">{t(movable() ? 'first.place.low' : 'first.storage.low')}</p>
      <Show when={movable()}><FaberPlace>{() => null}</FaberPlace></Show>
      <div class="setup-card-actions">
        <Show when={!movable()}><button type="button" class="btn" aria-disabled={busy()} onClick={() => void save(false)}>{t('set.storage.change')}</button></Show>
        <button type="button" class="btn" aria-disabled={busy()} onClick={() => void save(true)}>{t('first.storage.keep')}</button>
      </div>
      <Show when={error()}>{(failure) => <p class="note err" role="alert">{failureText(failure())}</p>}</Show>
    </Stage>
  );
}

/** The window's title bar names the screen, as on the boards. It is placed over the bar, so the bar's own layout is untouched. */
function TitleLabel() {
  const label = document.createElement('span');
  label.className = 'top-label';
  label.setAttribute('data-tauri-drag-region', '');
  createEffect(() => { label.textContent = t('first.label'); });
  onMount(() => {
    document.querySelector('.top')?.append(label);
    onCleanup(() => label.remove());
  });
  return null;
}

/** The window of the first run. `first` is the first run's own question; the cards that only reconnect an account, and the
 * storage question, are plain. */
export function Stage(props: { first?: boolean; labelledby: string; children: JSX.Element }) {
  return (
    <div class="fr-stage" data-screen={props.first ? 'first' : 'setup'} classList={{ plain: !props.first }} role="dialog" aria-modal="true" aria-labelledby={props.labelledby}>
      <Show when={props.first}>
        <TitleLabel />
      </Show>
      <div class="firstrun">{props.children}</div>
    </div>
  );
}

/** The heading takes focus so keyboard and screen-reader users start at the new question. */
export function Title(props: { id: string; text: string }) {
  return <h1 id={props.id} class="display fr-title" tabindex="-1" ref={(el) => queueMicrotask(() => el.focus())}>{props.text}</h1>;
}

/** What Faber decided for the person, as the boards show it: the AIs it found and the three defaults it starts with, each a way
 * into the page of Settings where it is changed. Nothing here is a choice made on the way: those were saved by the steps. */
/** `away`: the tutorial's card is over the screen. It keeps the receipt's place and hides it, so the two never print over each other. */
export function FirstReceipt(props: { saved: Settings; vendors?: Vendor[]; away?: boolean; onSettings: (section: Section) => void; onSeeOtherWindows: (on: boolean) => void }) {
  const connected = () => new Intl.ListFormat(lang(), { type: 'conjunction' }).format((props.vendors ?? []).map((v) => (v === 'gemini' ? t('setup.antigravity') : vendorName(v))));
  const model = () => {
    const choice = props.saved.defaultModel;
    return !choice || choice.vendor === 'auto' ? t('model.autoShort') : [vendorName(choice.vendor), choice.model].filter(Boolean).join(' ');
  };
  const rows = (): [string, string, Section][] => [
    [t('first.receipt.profile'), t(`first.profile.${props.saved.profile ?? 'browser'}` as Key), 'general'],
    [t('composer.model'), model(), 'accounts'],
    [t('first.receipt.access'), t(`access.level.${props.saved.permissions ?? 'dontAsk'}`), 'access'],
    [t('area.projects'), t('first.copies'), 'projects'],
  ];
  return (
    <section class="first-receipt" classList={{ away: props.away }} aria-hidden={props.away || undefined} aria-labelledby="first-receipt-title">
      <header>
        <Icon name="check" small />
        <h2 id="first-receipt-title">{t('first.ready')}</h2>
        <Show when={connected()}>
          <span class="first-connected">{t((props.vendors ?? []).length === 1 ? 'first.connected.one' : 'first.connected', { names: connected() })}</span>
        </Show>
        <button type="button" class="btn ghost" data-restore="first-receipt-settings" onClick={() => props.onSettings('general')}>{t('first.adjustProfile')}</button>
      </header>
      <dl>
        <For each={rows()}>
          {([label, value, section]) => (
            <div>
              <dt>{label}</dt>
              <dd><button type="button" class="first-adjust" title={t('first.adjust')} onClick={() => props.onSettings(section)}>{value}</button></dd>
            </div>
          )}
        </For>
      </dl>
      <div class="first-other">
        <div>
          <span id="first-other-title">{t('set.otherWindows')}</span>
          <p id="first-other-hint">{t(props.saved.seeOtherWindows === true ? 'first.otherWindows.on' : 'first.otherWindows.off')}</p>
        </div>
        <input
          type="checkbox"
          role="switch"
          class="sw2"
          aria-labelledby="first-other-title"
          aria-describedby="first-other-hint"
          checked={props.saved.seeOtherWindows === true}
          onChange={(e) => props.onSeeOtherWindows(e.currentTarget.checked)}
        />
      </div>
    </section>
  );
}

/** One small live render of the app, drawn with the tokens of its own look. It is a picture: nothing in it can be used.
 * A `base` asks the shell for that theme as designed; a `look` is drawn as given (the preview of Settings). */
export function Mini(props: { base?: string; look?: Look }) {
  let el: HTMLSpanElement | undefined;
  onMount(() => {
    if (props.base) {
      void api
        .previewLook({ base: props.base })
        .then((look) => el && applyLook(look, el))
        .catch(() => undefined);
    }
  });
  createEffect(() => {
    const look = props.look;
    if (look && el) applyLook(look, el);
  });
  const title = () => t('first.mini.title');
  const at = () => title().lastIndexOf(' ');
  return (
    <span class="mini" ref={(node) => (el = node)} aria-hidden="true">
      <span class="m-side">
        <Mark size={16} />
        <i class="on" />
        <i style={{ width: '80%' }} />
        <i style={{ width: '60%' }} />
        <i style={{ width: '72%' }} />
      </span>
      <span class="m-main">
        <span class="grain" />
        <span class="m-amb m-beam" />
        <span class="m-amb m-loom" />
        <span class="m-amb m-flow" />
        <span class="m-h display">
          {title().slice(0, at())} <em>{title().slice(at() + 1)}</em>
        </span>
        <span class="m-bar">
          <i />
        </span>
        <span class="m-ask">
          <Icon name="ask" small />
          {t('run.needsYou')}
        </span>
        <span class="m-row">
          <span class="vm claude">
            <VendorMark vendor="claude" />
            {t('first.mini.claude')} <span class="verb">{t('run.working')}</span>
          </span>
        </span>
        <span class="m-row">
          <span class="vm codex">
            <VendorMark vendor="codex" />
            {t('first.mini.codex')} <span class="verb">{t('run.working')}</span>
          </span>
        </span>
        <span class="m-foot">
          <span class="m-in">{t('first.mini.input')}</span>
          <span class="m-btn">{t('composer.send')}</span>
        </span>
      </span>
    </span>
  );
}

/** One look to choose, in both places that offer one. `sm` is Settings: a small picture with its name and its kind under it.
 * `lg` is the first run: a larger card with the description beside a radio. The ids start with `prefix`, so a screen can
 * hold both. */
export function LookCard(props: { id: string; prefix: string; size: 'sm' | 'lg'; selected: boolean; onPick: () => void }) {
  const large = () => props.size === 'lg';
  const name = () => t(`look.${props.id}.name` as Key);
  const desc = () => t(`look.${props.id}.desc` as Key);
  const ids = (part: string) => `${props.prefix}-${props.id}-${part}`;
  const kind = () => t(props.id === themes.default ? 'set.kindDefault' : themes['user-controls'].themes.includes(props.id) ? 'set.kindTheme' : 'set.kindPreset');
  return (
    <button
      type="button"
      class={large() ? 'tcard' : 'preset'}
      aria-pressed={props.selected}
      aria-labelledby={ids('name')}
      aria-describedby={ids('desc')}
      title={large() ? undefined : desc()}
      onClick={() => props.onPick()}
    >
      <Show
        when={large()}
        fallback={
          <>
            <span class="thumb" aria-hidden="true">
              <Mini base={props.id} />
            </span>
            <span class="nm" id={ids('name')}>
              {name()}
            </span>
            <span class="kind">{kind()}</span>
            <span class="sr" id={ids('desc')}>
              {desc()}
            </span>
          </>
        }
      >
        <Mini base={props.id} />
        <span class="meta">
          <span class="radio" aria-hidden="true" />
          <span class="txt">
            <span class="nm" id={ids('name')}>
              {name()}
              <Show when={props.id === themes.default}>
                <small>{t('look.default')}</small>
              </Show>
            </span>
            <span class="ds" id={ids('desc')}>
              {desc()}
            </span>
          </span>
        </span>
      </Show>
    </button>
  );
}

/** The first run's one question (board F01): how much opens beside the chat, as three radio cards with "Chat and browser"
 * picked. Arrows move between the cards, Enter continues from a card or the heading. The default access is said, not asked;
 * the account cards wait folded in "Customize installation". */
export function FirstStart(props: {
  /** The access new conversations start with. */
  access: PermissionMode;
  /** Saves the answer. Resolves to false when the save failed, and the screen stays open. */
  onContinue: (profile: Profile) => Promise<boolean>;
}) {
  const [profile, setProfile] = createSignal<Profile>('browser');
  const [open, setOpen] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  let group: HTMLDivElement | undefined;
  const go = async () => {
    if (busy()) return;
    setBusy(true);
    try {
      await props.onContinue(profile());
    } finally {
      setBusy(false);
    }
  };
  const onKey = (event: KeyboardEvent) => {
    const target = event.target;
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || !(target instanceof HTMLElement)) return;
    const step = ({ ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 } as Record<string, number>)[event.key];
    if (step && target.matches('.profiles .pick')) {
      event.preventDefault();
      const next = PROFILES[(PROFILES.indexOf(profile()) + step + PROFILES.length) % PROFILES.length]!;
      setProfile(next);
      group?.querySelector<HTMLElement>(`[data-profile=${next}]`)?.focus();
    } else if (event.key === 'Enter' && !event.repeat && !event.shiftKey && target.matches('.fr-title, .profiles .pick')) {
      event.preventDefault();
      void go();
    }
  };
  return (
    <Stage first labelledby="fr-title">
      <div class="fr-col fr-start" onKeyDown={onKey}>
        <Title id="fr-title" text={t('first.start.title')} />
        <p class="sub">{t('first.start.sub')}</p>
        <div class="picks profiles" role="radiogroup" aria-labelledby="fr-title" inert={busy()} ref={(el) => (group = el)}>
          <For each={PROFILES}>
            {(id) => (
              <button
                type="button"
                role="radio"
                class="pick"
                data-profile={id}
                aria-checked={profile() === id}
                tabindex={profile() === id ? 0 : -1}
                aria-describedby={`profile-line-${id}`}
                onClick={() => setProfile(id)}
              >
                <span class="radio" aria-hidden="true" />
                <span class="pick-txt">
                  <span class="pick-name">
                    {t(`first.profile.${id}` as Key)}
                    <Show when={id === 'browser'}>
                      <small>{t('first.profile.recommended')}</small>
                    </Show>
                  </span>
                  <small id={`profile-line-${id}`}>{t(`first.profile.${id}.line` as Key)}</small>
                </span>
              </button>
            )}
          </For>
        </div>
        <div class="first-foot">
          <div class="first-left">
            <p>{t('first.access', { mode: t(`access.level.${props.access}`) })}</p>
            <p class="first-access-line">{t('first.accessLine', { line: t(`set.permissions.${props.access}.line`) })}</p>
            <button type="button" class="btn ghost first-more" aria-expanded={open()} aria-controls="first-install" onClick={() => setOpen(!open())}>
              {t('first.customize')}
              <Icon name="down" small />
            </button>
          </div>
          <button type="button" class="btn primary big" disabled={busy()} onClick={() => void go()}>
            {t('first.continue')}
            <kbd class="key-chip" aria-hidden="true">{t('key.enter')}</kbd>
          </button>
        </div>
        <Collapse open={open()}>
          <div id="first-install">
            <Setup mode="firstRun" />
          </div>
        </Collapse>
      </div>
    </Stage>
  );
}
