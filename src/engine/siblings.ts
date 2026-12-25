// Conversations an agent starts, and their reports.
// contract: a stub until its lane fills it. Keep the exported name and type.
import type { ModuleFactory } from '../contract/ports.ts';
import { notPorted } from './not_ported.ts';

export const siblings: ModuleFactory<'siblings'> = () => ({ port: notPorted('siblings') });
