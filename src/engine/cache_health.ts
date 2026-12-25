// A local line for each turn whose prompt cache was hardly used, in `cache-health.jsonl`: numbers only, never words. It is
// what tells apart a slow or dear turn that Faber caused from one the CLI did. Nothing on the screen reads it.
import type { DoneEvent } from '../contract/driver.ts';
import type { LiveSession, Services } from '../contract/ports.ts';
import { cacheShare, worthLogging } from '../core/usage.ts';
import type { Vendor } from '../shared/model.ts';

// contract-request: `logCacheHealth` on the store's port, which the store already has.
type Log = { logCacheHealth?(line: unknown): Promise<void> };
// contract-request: `resumed` on `LiveSession`; `sessions` already holds it.
type Held = LiveSession & { readonly resumed?: boolean };

export const cacheHealth = (s: Services) => {
  /** Sessions a turn already ended on. */
  const served = new WeakSet<LiveSession>();
  return (conversation: string, vendor: Vendor, model: string, live: Held | undefined, event: DoneEvent): void => {
    const first = live !== undefined && !served.has(live);
    if (live) served.add(live);
    // The first turn after a resume starts from what the CLI's cache still holds, which is what an idle close or a change of
    // effort costs. The first of a fresh process is always cold, and says nothing.
    const resumed = first && live.resumed === true;
    const { inputTokens: input, cacheReadTokens: read, cacheWriteTokens: written, cacheWrite1hTokens: written1h } = event;
    if (!worthLogging(input, read, first && !resumed)) return;
    const share = cacheShare(input, read);
    const line = { at: s.clock.now(), conv: conversation, vendor, model, effort: live?.effort ?? null, input, read, written, written1h, share: share === null ? null : Math.round(share * 1000) / 1000, resumed };
    void (s.store as Log).logCacheHealth?.(line).catch(() => s.log('the cache use of a turn could not be written down'));
  };
};
