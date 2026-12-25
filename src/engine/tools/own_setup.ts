// What the setup guide needs in the running app: the accounts of the routing, the start reports the store keeps, the person's
// terminal and the installers' downloads.
import type { Services } from '../../contract/ports.ts';
import { broken } from '../../core/sentinels.ts';
import { loginArgs } from '../../drivers/account.ts';
import { openTerminalWindow } from '../../host/terminal.ts';
import { defaultDownload, defaultFetch, type Reach, registerPath } from '../../store/install.ts';
import type { Store as WholeStore } from '../../store/store.ts';
import type { RoutingPlus } from '../routing.ts';
import type { SetupParts } from './setup.ts';

/** Short on purpose: the screen waits for this answer to show Connected, and a plan missed here is read again later. */
const PLAN_LIMIT = 5000;
/** The key of the person's own environment, under `HKEY_CURRENT_USER`. */
const PERSON = 'Environment';

/** `openTerminal`: for a test. */
export function ownSetup(s: Services, openTerminal: SetupParts['terminal'] = openTerminalWindow): SetupParts {
  const source = process.env['FABER_SETUP_SOURCE']?.replace(/(?<!\/)\/+$/, '');
  const reach: Reach = { version: s.version, loopback: source ?? null };
  // contract-request: `account` and `checkPlans` belong in the port, and `toolChecks` in the store's.
  const routing = (): RoutingPlus => s.routing as RoutingPlus;
  const checks = (): WholeStore['toolChecks'] | undefined => (s.store as Partial<Pick<WholeStore, 'toolChecks'>>).toolChecks;
  return {
    accounts: {
      check: (vendor) => routing().account(vendor),
      // Antigravity's plan came with its check.
      async signedIn(vendor) {
        if (vendor === 'gemini' || routing().snap(vendor).billing !== 'unknown') return;
        let cancel = (): void => {};
        await Promise.race([routing().checkPlans(), new Promise<void>((done) => void (cancel = s.clock.after(PLAN_LIMIT, done)))]).finally(() => cancel());
      },
      // The routing drops what it knew of an Antigravity that is not there. The others are asked nothing.
      gone: (vendor) => void (vendor === 'gemini' && routing().account(vendor).catch(() => {})),
      loginArgs,
    },
    breaks(vendor) {
      const kept = checks();
      return kept ? broken(kept.now(), vendor) : [];
    },
    terminal: openTerminal,
    install: {
      ...(source === undefined ? {} : { source }),
      fetch: (url) => defaultFetch(url, reach),
      download: (url, dest) => defaultDownload(url, dest, reach),
      register: (dir) => registerPath(dir, { read: () => s.native.readUserPath(PERSON), write: (value) => s.native.writeUserPath(PERSON, value) }),
    },
  };
}
