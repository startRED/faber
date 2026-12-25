// `KeptDecision`: serde tried an object with exactly these fields, then plain text (`untagged`).
import type { KeptDecision } from '../kept.ts';
import { type Codec, bool, list, req, some, str, struct } from './codec.ts';

const item: Codec<Exclude<KeptDecision, string>> = struct<Exclude<KeptDecision, string>>(
  { id: req(str), hash: req(str), files: some(list(str)), stale: some(bool) },
  { strict: true },
);
export const keptDecision: Codec<KeptDecision> = {
  read: (v, at) => (typeof v === 'string' ? v : item.read(v, at)),
  write: (v, to) => (typeof v === 'string' ? str.write(v, to) : item.write(v, to)),
};
