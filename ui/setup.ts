import type { Profile, Settings, Vendor } from './api.ts';

export type Subscription = 'claude' | 'codex' | 'gemini' | 'none';

export type AccountStatus = 'signedIn' | 'signedOut' | 'unknown';
/** What the model menu says of each AI: its account, or that its program is not on this computer. */
export type ComposerAccounts = Partial<Record<Vendor, AccountStatus | 'notInstalled'>>;

export interface Check {
  vendor: Vendor;
  installed: boolean;
  account: AccountStatus;
  canInstall: boolean;
}

export interface SetupProgress {
  type: 'setup';
  vendor: Vendor;
  step: string;
  error?: string;
  detail?: string;
}

export interface CardInput {
  check?: Check;
  progress?: SetupProgress;
  waiting?: boolean;
  error?: { key: string; detail?: string } | string;
}

export interface Card {
  status: string;
  actions: string[];
  error?: { message: string; detail?: string };
}

export const OFFICIAL_PAGES: Record<Exclude<Vendor, 'local'>, string> = {
  claude: 'https://docs.anthropic.com/en/docs/agents-and-tools/claude-code/overview',
  codex: 'https://github.com/openai/codex',
  gemini: 'https://antigravity.google/docs/cli/install',
};

/**
 * The setup guide opens automatically only when there is no saved setup decision
 * (neither 'done' nor 'skipped') and there are no saved conversations.
 */
export function shouldOpenSetup(
  settings: { setup?: 'done' | 'skipped' } | undefined,
  conversations: readonly unknown[],
): boolean {
  if (settings?.setup === 'done' || settings?.setup === 'skipped') {
    return false;
  }
  return conversations.length === 0;
}

/** `manage` is the account cards with a Close button: it saves `setup` and nothing else, so reconnecting an account later can
 * neither restart the first run nor reset the tutorial. `firstRun` is the same cards inside the first run's "Customize
 * installation", where Continue saves. */
export type SetupMode = 'firstRun' | 'manage';

/** What the account cards' Close saves. Nothing else about the first run changes with it. */
export function setupPatch(result: 'done' | 'skipped'): Settings {
  return { setup: result };
}

/** What Continue on the first run saves, in one call (board F01): the setup decision and the profile picked. Going on with
 * no AI connected (`connected` 0) is the old Skip, so the sidebar later reminds the person to connect another AI.
 * `tutorialDone` is left out when it is already true, so an install that finished the tutorial is not taught again. */
export function firstPatch(profile: Profile, tutorialDone: boolean | undefined, connected: number): Settings {
  const patch: Settings = { setup: connected > 0 ? 'done' : 'skipped', profile };
  if (tutorialDone !== true) patch.tutorialDone = false;
  return patch;
}

/**
 * Pure selection logic:
 * Choosing 'none' deselects both subscriptions.
 * Choosing a subscription clears 'none' and toggles the subscription.
 */
export function toggleSubscription(
  selected: readonly Subscription[],
  option: Subscription,
): Subscription[] {
  if (option === 'none') {
    return selected.includes('none') ? [] : ['none'];
  }
  const withoutNone = selected.filter((s) => s !== 'none');
  if (withoutNone.includes(option)) {
    return withoutNone.filter((s) => s !== option);
  }
  return [...withoutNone, option];
}

/**
 * Computes the card state according to the setup contract:
 * - checking: check is not yet available
 * - notInstalled: not installed, action is ['install'] or ['officialPage'] based on canInstall, both after a failed install
 * - installing: installation in progress
 * - noAnswer: installed, but its program did not say in time whether it is signed in
 * - signedOut: installed but not signed in, action is ['signIn']
 * - waiting: the terminal may have closed, so sign-in stays available alongside Check again
 * - connected: installed and signed in, no actions
 * Technical errors are translated with error.detail preserved for disclosure.
 */
export function setupCard(
  input: CardInput,
  translate: (key: string) => string,
): Card {
  let error: { message: string; detail?: string } | undefined;
  if (input.progress?.error) {
    error = {
      message: translate(input.progress.error),
      detail: input.progress.detail,
    };
  } else if (input.progress?.step === 'failed') {
    error = {
      message: translate('error.setup.install'),
      detail: input.progress.detail,
    };
  } else if (input.error) {
    const key = typeof input.error === 'string' ? input.error : input.error.key;
    const detail = typeof input.error === 'string' ? undefined : input.error.detail;
    error = { message: translate(key), detail };
  }

  const { check, progress, waiting } = input;

  if (progress && progress.step !== 'done' && progress.step !== 'failed') {
    return { status: 'installing', actions: [], error };
  }

  if (!check) {
    // A check that failed leaves no answer to act on: the card offers to ask again.
    return { status: 'checking', actions: error ? ['checkAgain'] : [], error };
  }

  if (!check.installed) {
    // After a failed install, trying again stays first and the official page is the way around it.
    const actions = !check.canInstall ? ['officialPage'] : error ? ['install', 'officialPage'] : ['install'];
    return { status: 'notInstalled', actions, error };
  }

  if (check.account === 'signedIn') {
    return { status: 'connected', actions: [], error };
  }

  if (waiting) {
    return { status: 'waiting', actions: ['signIn', 'checkAgain'], error };
  }

  // A program that did not answer in time is not signed out: the card can ask it again.
  if (check.account === 'unknown') return { status: 'noAnswer', actions: ['signIn', 'checkAgain'], error };

  return { status: 'signedOut', actions: ['signIn'], error };
}
