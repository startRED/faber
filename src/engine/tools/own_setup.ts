// What the setup guide needs in the running app: the accounts of the routing, the start reports the store keeps, the person's
// terminal and the installers' downloads.
import { mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import type { Services } from '../../contract/ports.ts';
import { broken } from '../../core/sentinels.ts';
import { loginArgs } from '../../drivers/account.ts';
import { openTerminalWindow } from '../../host/terminal.ts';
import { defaultDownload, defaultFetch, type Reach, registerPath } from '../../store/install.ts';
import type { RoutingPlus } from '../routing.ts';
import type { SetupParts } from './setup.ts';
import { checksOf } from './start_reports.ts';
import { testSource } from './test_source.ts';

/** Short on purpose: the screen waits for this answer to show Connected, and a plan missed here is read again later. */
const PLAN_LIMIT = 5000;
/** The key of the person's own environment, under `HKEY_CURRENT_USER`. */
const PERSON = 'Environment';
/** Every Faber of this person, whatever its data folder or its TEMP, finds the same one: the PATH is one too. */
async function lockPath(native: Services['native']): Promise<{ close(): void } | null> {
  const given = process.env['LOCALAPPDATA'];
  const local = given !== undefined && isAbsolute(given) ? given : join(homedir(), 'AppData', 'Local');
  await mkdir(local, { recursive: true });
  return native.lockFile(join(local, 'faber-user-path.lock'));
}

/** `openTerminal`: for a test. */
export function ownSetup(s: Services, openTerminal: SetupParts['terminal'] = openTerminalWindow): SetupParts {
  const source = testSource(s);
  const reach: Reach = { version: s.version, loopback: source ?? null };
  // contract-request: `account`, `checkPlans` and `renewModels` belong in the port.
  const routing = (): RoutingPlus => s.routing as RoutingPlus;
  let dropped = false;
  return {
    accounts: {
      check: (vendor) => routing().account(vendor),
      // Antigravity's plan came with its check.
      async signedIn(vendor) {
        if (vendor === 'gemini') return;
        if (routing().snap(vendor).billing === 'unknown') {
          let cancel = (): void => {};
          await Promise.race([routing().checkPlans(), new Promise<void>((done) => void (cancel = s.clock.after(PLAN_LIMIT, done)))]).finally(() => cancel());
        }
        // The guide checks again on every focus and step, so the models are asked for only when they are missing or old.
        routing().renewModels();
      },
      // The routing drops what it knew of an Antigravity that is not there, and says so to the screen: once, until it knows
      // something of it again. The others are asked nothing.
      gone(vendor) {
        if (vendor !== 'gemini' || (dropped && !routing().vendors().includes(vendor) && !routing().antigravityModels())) return;
        dropped = true;
        void routing().account(vendor).catch(() => {});
      },
      loginArgs,
    },
    breaks(vendor) {
      const kept = checksOf(s);
      return kept ? broken(kept.now(), vendor) : [];
    },
    terminal: openTerminal,
    install: {
      ...(source === undefined ? {} : { source }),
      fetch: (url) => defaultFetch(url, reach),
      download: (url, dest) => defaultDownload(url, dest, reach),
      register: (dir) =>
        registerPath(dir, {
          read: () => s.native.readUserPath(PERSON),
          change: (seen, value) => s.native.changeUserPath(PERSON, seen, value),
          lock: () => lockPath(s.native),
        }),
    },
  };
}
