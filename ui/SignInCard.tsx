import { createResource, createSignal, Match, Show, Switch } from 'solid-js';
import { api, errorText, type Message } from './api.ts';
import { failureText, t } from './i18n.ts';
import { vendorName } from './models.ts';
import { attempt } from './refused.ts';

/** Where the maker of Claude Code says how to update it. Faber's own install does not replace a copy that came from npm
 * or another package manager and is found first on PATH, so the card links the page instead. */
export const CLAUDE_UPDATE_PAGE = 'https://code.claude.com/docs/en/setup#update-claude-code';

/**
 * Under the last reply, the way out of a stop only the person's account or CLI can clear. Auto refused an account that
 * never confirmed a subscription (`error.billingUnknown`): on a fresh install that is an AI installed but never signed
 * in to (2026-11-27), so the card checks it once and offers sign-in when it is signed out. A sign-in that expired
 * (`reason.fail.signIn`) offers the button at once and keeps it: the CLI's own status can still read signed in, so it is
 * never read here and the card never says the sign-in worked. A Claude Code too old for the model
 * (`reason.fail.cliTooOld`) links how to update it.
 */
export function SignInCard(props: { m: Message }) {
  const expired = () => props.m.error === 'reason.fail.signIn';
  const vendor = () => {
    const v = props.m.vendor;
    return v !== 'local' && (expired() || props.m.error === 'error.billingUnknown') ? v : undefined;
  };
  const [asked, setAsked] = createSignal(false);
  const [check, { refetch }] = createResource(
    () => (expired() ? undefined : vendor()),
    (v) => api.setupCheck(v).catch(() => undefined),
  );
  const [error, setError] = createSignal<string>();
  const signIn = async (v: NonNullable<ReturnType<typeof vendor>>) => {
    setError(undefined);
    try {
      await api.setupSignIn(v);
      setAsked(true);
    } catch (e) {
      setError(failureText(errorText(e)));
    }
  };
  const state = () => (check()?.installed ? check()!.account : undefined);
  const done = () => asked() && state() === 'signedIn';
  return (
    <Switch>
      <Match when={props.m.error === 'reason.fail.cliTooOld'}>
        <div class="quota-card sign-in-card" role="status">
          <p>{t('signIn.update')}</p>
          <button type="button" class="btn primary" onClick={() => attempt(() => api.openLink(CLAUDE_UPDATE_PAGE))}>{t('signIn.howToUpdate')}</button>
        </div>
      </Match>
      <Match when={vendor() && (expired() || state() === 'signedOut' || done())}>
        <div class="quota-card sign-in-card" role="status">
          <Show when={!done()} fallback={<p>{t('signIn.done', { vendor: vendorName(vendor()!) })}</p>}>
            <p>{t(asked() ? (expired() ? 'signIn.thenSend' : 'signIn.waiting') : expired() ? 'signIn.expired' : 'signIn.needed', { vendor: vendorName(vendor()!) })}</p>
            <Show
              when={expired() || !asked()}
              fallback={<button type="button" class="btn" onClick={() => void refetch()}>{t('setup.checkAgain')}</button>}
            >
              <button type="button" class="btn" classList={{ primary: !asked() }} onClick={() => void signIn(vendor()!)}>{t('setup.signIn')}</button>
            </Show>
          </Show>
          <Show when={error()}><p class="err">{error()}</p></Show>
        </div>
      </Match>
    </Switch>
  );
}
