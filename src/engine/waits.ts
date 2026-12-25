// What goes on by itself after a turn: Keep going, waits, carrying on.
// contract: a stub until its lane fills it. Keep the exported name and type.
import type { ModuleFactory } from '../contract/ports.ts';
import { notPorted } from './not_ported.ts';

export const waits: ModuleFactory<'waits'> = () => ({ port: notPorted('waits') });
