// Faber's browser: the agent's tab, the person's tabs and their rules.
// contract: a stub until its lane fills it. Keep the exported name and type.
import type { ModuleFactory } from '../contract/ports.ts';
import { notPorted } from './not_ported.ts';

export const browser: ModuleFactory<'browser'> = () => ({ port: notPorted('browser') });
