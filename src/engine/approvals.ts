// The mode of a conversation, the grants, and the cards that wait for the person.
// contract: a stub until its lane fills it. Keep the exported name and type.
import type { ModuleFactory } from '../contract/ports.ts';
import { notPorted } from './not_ported.ts';

export const approvals: ModuleFactory<'approvals'> = () => ({ port: notPorted('approvals') });
