// What the agent changed: diffs, commits and rewind.
// contract: a stub until its lane fills it. Keep the exported name and type.
import type { ModuleFactory } from '../contract/ports.ts';
import { notPorted } from './not_ported.ts';

export const changes: ModuleFactory<'changes'> = () => ({ port: notPorted('changes') });
