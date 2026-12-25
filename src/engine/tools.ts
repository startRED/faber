// The catalog, the person's own servers, skills and what a start gets of them.
// contract: a stub until its lane fills it. Keep the exported name and type.
import type { ModuleFactory } from '../contract/ports.ts';
import { notPorted } from './not_ported.ts';

export const tools: ModuleFactory<'tools'> = () => ({ port: notPorted('tools') });
