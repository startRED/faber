// The tool servers a CLI says it has, as each driver reads them (engine-projects/src/mcp_servers.rs, `reported`).
import { byteLength } from '../lib/text.ts';
import type { Reported } from './contract.ts';
import { at, str } from './json.ts';

const CONTROL = /\p{Cc}/u;
/** The servers a CLI lists, without Faber's own; a name or status too long or with control characters is left out. */
export const reported = (rows: readonly unknown[], field: string): Reported[] =>
  rows.slice(0, 256).flatMap((row) => {
    const name = str(at(row, 'name'));
    if (!name || name === 'faber' || byteLength(name) > 256 || CONTROL.test(name)) return [];
    const status = str(at(row, field));
    return [{ name, ...(status !== undefined && byteLength(status) <= 64 && !CONTROL.test(status) && { status }) }];
  });
