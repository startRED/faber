// The conversations' records: open, change, save, list, search, archive, move, remove.
// contract: a stub until its lane fills it. Keep the exported name and type.
import type { ModuleFactory } from '../contract/ports.ts';
import { notPorted } from './not_ported.ts';

export const conversations: ModuleFactory<'conversations'> = () => ({ port: notPorted('conversations') });
