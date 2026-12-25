// Sending, the queue, the reply as it streams, the end of a turn and the running list.
// contract: a stub until its lane fills it. Keep the exported name and type.
import type { ModuleFactory } from '../contract/ports.ts';
import { notPorted } from './not_ported.ts';

export const turns: ModuleFactory<'turns'> = () => ({ port: notPorted('turns') });
