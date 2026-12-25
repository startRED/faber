// The four CLIs Faber drives, each behind the one shape of src/drivers/contract.ts.
import { Fail } from '../shared/failure.ts';
import type { Driver, Vendor } from './contract.ts';
import { antigravityDriver, type AntigravityParts } from './agy/open.ts';
import { claudeDriver, type ClaudeParts } from './claude/open.ts';
import { codexDriver, type CodexParts } from './codex/open.ts';

/** Codex and Antigravity need modules still on their way (`contract-request` in their parts): without them they stay closed. */
export interface DriverParts extends ClaudeParts {
  readonly codex?: Omit<CodexParts, 'launcher' | 'dataDir'>;
  readonly gemini?: Omit<AntigravityParts, 'launcher' | 'dataDir' | 'server'>;
}

/** A driver whose parts are not here yet: it opens nothing, so its vendor answers with the reason. */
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

export const drivers = (parts: DriverParts): Readonly<Record<Vendor, Driver>> => {
  const { launcher, dataDir, server, codex, gemini } = parts;
  return {
    claude: claudeDriver('claude', parts),
    local: claudeDriver('local', parts),
    codex: codex ? codexDriver({ launcher, dataDir, ...codex }) : waiting('codex'),
    gemini: gemini ? antigravityDriver({ launcher, dataDir, server, ...gemini }) : waiting('gemini'),
  };
};
