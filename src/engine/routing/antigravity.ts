// Antigravity counts as connected only once it said who is signed in: there is no command to ask, only the answer to an empty
// session. The person's own check of it (Settings, the first steps) runs this.
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Services } from '../../contract/ports.ts';
import { type AccountStatus, antigravityAccount, type AntigravityAccount } from '../../drivers/account.ts';
import type { ModelInfo } from '../../shared/engine.ts';
import { planDetected, planFailed, planMissing } from '../../store/ledger.ts';
import type { Accounts } from './books.ts';

export interface Antigravity {
  check(withinMs: number): Promise<AccountStatus>;
  /** The models it listed at that check. */
  models(): readonly ModelInfo[] | undefined;
}
export const antigravityOf = (s: Services, accounts: Accounts, signedOut: () => void, changed: () => void): Antigravity => {
  let models: readonly ModelInfo[] | undefined;

  const note = ({ status, plan, models: listed }: AntigravityAccount): void => {
    const held = accounts.account('gemini');
    if (status === 'signedIn' && plan) {
      // Connected even when its tier names no plan: a name kept from an earlier one would show a plan it may not have.
      planDetected(held, plan.plan ?? null, accounts.now());
      if (plan.plan === undefined) {
        held.saved.plan = null;
        planMissing(held);
      }
      const { plan: _, ...facts } = plan;
      accounts.signals('gemini', facts);
    } else if (status === 'signedOut') {
      held.live.planSeenAt = null;
      signedOut();
      accounts.signals('gemini', { billing: 'unknown' });
    } else planFailed(held);
    if (status !== 'unknown') models = listed;
    accounts.save(true);
    changed();
  };
  return {
    models: () => models,
    async check(withinMs) {
      const cli = s.launcher.cli('gemini');
      if (!cli) {
        // Gone since the last check: its limits and billing are not shown or trusted any more.
        note({ status: 'signedOut' });
        return 'unknown';
      }
      // The CLI lists the empty session under this folder: it stays inside Faber's own.
      const cwd = join(s.dataDir, 'agy-check');
      const found = await mkdir(cwd, { recursive: true }).then(
        () => antigravityAccount({ launcher: s.launcher, clock: s.clock, cli, cwd, withinMs }, s.version),
        (): AntigravityAccount => ({ status: 'unknown' }),
      );
      note(found);
      return found.status;
    },
  };
};
