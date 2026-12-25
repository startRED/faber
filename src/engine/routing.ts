// Auto, the quota windows, the ledger and moving work to another vendor.
// contract: a stub until its lane fills it. Keep the exported name and type.
import type { ModuleFactory } from '../contract/ports.ts';
import { notPorted } from './not_ported.ts';

export const routing: ModuleFactory<'routing'> = () => ({ port: notPorted('routing') });
