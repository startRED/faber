// The four CLIs Faber drives, each behind the one shape of src/drivers/contract.ts.
import { Fail } from '../shared/failure.ts';
import type { Driver, Vendor } from './contract.ts';
import { claudeDriver, type ClaudeParts } from './claude/open.ts';

/** A driver whose lane has not brought its start yet: it opens nothing, so its vendor answers with the reason. */
const waiting = (vendor: Vendor): Driver => ({
  vendor,
  open: () => {
    throw new Fail('error.host.notPorted', `drivers.${vendor}`);
  },
  canFork: () => false,
  runs: (mode) => mode,
  probe: async () => {},
  close: async () => {},
});

export const drivers = (parts: ClaudeParts): Readonly<Record<Vendor, Driver>> => ({
  claude: claudeDriver('claude', parts),
  local: claudeDriver('local', parts),
  codex: waiting('codex'),
  gemini: waiting('gemini'),
});
