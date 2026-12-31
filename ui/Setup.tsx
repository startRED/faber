import { createSignal, For, onCleanup, onMount, Show } from 'solid-js';
import { api, errorText, type Vendor } from './api.ts';
import { Stage, Title } from './FirstRun.tsx';
import { Icon, VendorMark } from './Glyphs.tsx';
import { StateGlyph } from './icons/kinds.tsx';
import { fromEngine, t } from './i18n.ts';
import { attempt } from './refused.ts';
import { animateList } from './motion.ts';
import {
  OFFICIAL_PAGES,
  setupCard,
  toggleSubscription,
  type Check,
  type SetupMode,
  type SetupProgress,
  type Subscription,
} from './setup.ts';

export interface SetupProps {
  /** `firstRun` is only the picks and cards, inside the first run's "Customize installation". `manage` is the account cards
   * in their own dialog with a Close button. */
  mode: SetupMode;
  /** The AI the person pressed to get here, picked from the start. */
  first?: Vendor;
  /** Close in `manage`: saves the setup decision. Resolving does not close anything: the screen decides what comes next. */
  onFinish?: (result: 'done' | 'skipped') => void;
}

// An install outlives this screen: the shell keeps running it after Close. What it reached lives here, for the whole app,
// so the cards opened again show it still installing (first-user review, 2026-10-19) instead of "Not installed".
const [progresses, setProgresses] = createSignal<Partial<Record<Vendor, SetupProgress>>>({});
let listening = false;

/** Keeps the step an install reached; the shell's setup events land here. */
export function noteSetupProgress(e: SetupProgress) {
  setProgresses((prev) => ({ ...prev, [e.vendor]: e }));
}

const VENDORS = ['claude', 'codex', 'gemini'] as const;
const NAMES = { claude: 'setup.claude', codex: 'setup.chatgpt', gemini: 'setup.antigravity' } as const;

const underway = (v: Vendor) => {
  const step = progresses()[v]?.step;
  return step !== undefined && step !== 'done' && step !== 'failed';
};

/** What Details shows for a refusal: only words from outside, never the shell's own key. */
const detailOf = (err: unknown) => (/^(reason|error)\.[\w.]+$/.test(errorText(err)) ? undefined : errorText(err));

export function Setup(props: SetupProps) {
  // An AI still installing from an earlier visit is picked already, so its card shows where the install is; so is the one
  // the person pressed to come here.
  const [selected, setSelected] = createSignal<Subscription[]>(VENDORS.filter((v) => underway(v) || v === props.first));
  const [checks, setChecks] = createSignal<Partial<Record<Vendor, Check>>>({});
  const [waitings, setWaitings] = createSignal<Partial<Record<Vendor, boolean>>>({});
  const [errors, setErrors] = createSignal<Partial<Record<Vendor, { key: string; detail?: string }>>>({});

  const checkVendor = async (v: Vendor) => {
    try {
      const res = await api.setupCheck(v);
      setChecks((prev) => ({ ...prev, [v]: res }));
      setErrors((prev) => ({ ...prev, [v]: undefined }));
      if (res.account === 'signedIn') {
        setWaitings((prev) => ({ ...prev, [v]: false }));
      }
    } catch (err) {
      setErrors((prev) => ({ ...prev, [v]: { key: 'error.setup.check', detail: detailOf(err) } }));
    }
  };

  const installVendor = async (v: Vendor) => {
    noteSetupProgress({ type: 'setup', vendor: v, step: 'prerequisite' });
    setErrors((prev) => ({ ...prev, [v]: undefined }));
    try {
      await api.setupInstall(v);
    } catch (err) {
      if (progresses()[v]?.step !== 'failed') {
        const detail = detailOf(err);
        noteSetupProgress({ type: 'setup', vendor: v, step: 'failed', error: detail === undefined ? errorText(err) : 'error.setup.install', detail });
      }
    }
  };

  const signInVendor = async (v: Vendor) => {
    setWaitings((prev) => ({ ...prev, [v]: true }));
    setErrors((prev) => ({ ...prev, [v]: undefined }));
    try {
      await api.setupSignIn(v);
    } catch (err) {
      setErrors((prev) => ({ ...prev, [v]: { key: 'error.setup.signIn', detail: detailOf(err) } }));
      setWaitings((prev) => ({ ...prev, [v]: false }));
    }
  };

  const onToggle = (option: Subscription) => {
    const next = toggleSubscription(selected(), option);
    setSelected(next);
    // Antigravity was checked when the cards opened: each check opens a session the CLI keeps in its list.
    if (option !== 'none' && next.includes(option) && !(option === 'gemini' && checks().gemini)) {
      void checkVendor(option as Vendor);
    }
  };

  onMount(() => {
    const onFocus = () => {
      // Not Antigravity: each of its checks opens a session in its list, so it is checked again only on Check again.
      for (const v of ['claude', 'codex'] as const) {
        if (selected().includes(v) && waitings()[v]) {
          void checkVendor(v);
        }
      }
    };
    window.addEventListener('focus', onFocus);
    if (!listening) {
      listening = true;
      void api.on((e) => {
        if (e.type === 'setup') noteSetupProgress(e);
      });
    }
    for (const v of selected()) if (v !== 'none') void checkVendor(v);
    const unlisten = api.on((e) => {
      if (e.type === 'setup') {
        if (e.step === 'done') {
          void checkVendor(e.vendor);
        }
      }
    });
    onCleanup(() => {
      window.removeEventListener('focus', onFocus);
      void unlisten.then((u) => u());
    });
  });

  // A card's buttons appear after a pick; on a short window they would sit under the sticky footer, so the step
  // scrolls just enough to show them.
  // Inside the first run the cards sit under its footer, so they only need to be in view.
  const revealAboveFoot = (el: HTMLElement) => onMount(() => requestAnimationFrame(() => {
    if (first()) return (el.closest('.setup-card') ?? el).scrollIntoView({ block: 'nearest' });
    const box = el.closest<HTMLElement>('.firstrun');
    const foot = box?.querySelector('.first-foot');
    if (!box || !foot) return;
    const over = el.getBoundingClientRect().bottom - foot.getBoundingClientRect().top + 12;
    if (over > 0) box.scrollTop += over;
  }));

  const first = () => props.mode === 'firstRun';
  const all: [Subscription, string, string][] = [
    ['claude', t('setup.claude'), t('setup.line.claude')],
    ['codex', t('setup.chatgpt'), t('setup.line.codex')],
    ['gemini', t('setup.antigravity'), t('setup.antigravityPlan')],
  ];

  const cards = (
    <>
        <div class="picks" role="group" aria-label={t('setup.title')}>
          <For each={all}>
            {([option, label, line]) => (
              <button type="button" class="pick" aria-label={label} aria-describedby={`pick-line-${option}`} aria-pressed={selected().includes(option)} onClick={() => onToggle(option)}>
                <Show when={selected().includes(option)} fallback={<span class="radio" aria-hidden="true" />}>
                  <span class="tick" aria-hidden="true">
                    <Icon name="check" small />
                  </span>
                </Show>
                <span class="pick-txt">
                  <span class="pick-name">
                    <VendorMark vendor={option as Vendor} />
                    {label}
                  </span>
                  <small id={`pick-line-${option}`}>{line}</small>
                </span>
              </button>
            )}
          </For>
        </div>

        <div class="setup-cards" ref={animateList}>
          <For each={VENDORS.filter((v) => selected().includes(v))}>
            {(vendor) => {
              const card = () =>
                setupCard(
                  {
                    check: checks()[vendor],
                    progress: progresses()[vendor],
                    waiting: waitings()[vendor],
                    error: errors()[vendor],
                  },
                  fromEngine,
                );

              return (
                <div class="setup-card" data-vendor={vendor} ref={animateList}>
                  <div class="setup-card-header">
                    <h2>{t(NAMES[vendor])}</h2>
                    <span class={`setup-badge ${card().status}`}>
                      {fromEngine(`setup.${card().status}`)}
                    </span>
                  </div>
                  <Show when={vendor === 'gemini'}>
                    <p class="hint">{t('setup.antigravityPlan')}</p>
                  </Show>

                  <Show when={card().status === 'installing' && progresses()[vendor]?.step}>
                    {(step) => (
                      <div class="setup-step">
                        <span class="setup-step-text">
                          <StateGlyph state="working" small />
                          {fromEngine(`setup.step.${step()}`)}
                        </span>
                      </div>
                    )}
                  </Show>

                  <Show when={card().error}>
                    {(err) => (
                      <div class="setup-error" role="alert">
                        <p class="setup-error-msg">{err().message}</p>
                        <Show when={err().detail}>
                          <details class="setup-details">
                            <summary>{t('setup.details')}</summary>
                            <pre>{err().detail}</pre>
                          </details>
                        </Show>
                      </div>
                    )}
                  </Show>

                  <Show when={card().actions.length > 0}>
                    <div class="setup-card-actions" ref={(el) => { animateList(el); revealAboveFoot(el); }}>
                      <Show when={card().actions.includes('install')}>
                        <button
                          type="button"
                          class="btn primary"
                          onClick={() => void installVendor(vendor)}
                        >
                          {t(card().error ? 'setup.retry' : 'setup.install')}
                        </button>
                      </Show>
                      <Show when={card().actions.includes('officialPage')}>
                        <button
                          type="button"
                          class="btn"
                          onClick={() => attempt(() => api.openLink(OFFICIAL_PAGES[vendor]))}
                        >
                          {t('setup.officialPage')}
                        </button>
                      </Show>
                      <Show when={card().actions.includes('signIn')}>
                        <button
                          type="button"
                          class="btn primary"
                          onClick={() => void signInVendor(vendor)}
                        >
                          {t('setup.signIn')}
                        </button>
                      </Show>
                      <Show when={card().actions.includes('checkAgain')}>
                        <button
                          type="button"
                          class="btn"
                          onClick={() => {
                            // Asking a slow program again can take a minute: the card says it is checking meanwhile.
                            if (card().status === 'noAnswer') setChecks((prev) => ({ ...prev, [vendor]: undefined }));
                            void checkVendor(vendor);
                          }}
                        >
                          {t('setup.checkAgain')}
                        </button>
                      </Show>
                    </div>
                  </Show>
                </div>
              );
            }}
          </For>
        </div>
    </>
  );

  if (first()) return <div class="first-install"><p class="hint">{t('setup.body')}</p>{cards}</div>;
  return (
    <Stage labelledby="setup-heading">
      <div class="fr-col">
        <Title id="setup-heading" text={t('setup.title')} />
        <p class="sub">{t('setup.body')}</p>
        {cards}
      </div>
      <div class="first-foot">
        <button type="button" class="btn primary big" onClick={() => props.onFinish?.('done')}>
          {t('setup.close')}
        </button>
      </div>
    </Stage>
  );
}
