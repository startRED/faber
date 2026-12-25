// A conversation's own copy of the project.
// contract: a stub until its lane fills it. Keep the exported name and type.
import type { ModuleFactory } from '../contract/ports.ts';
import { notPorted } from './not_ported.ts';

export const copies: ModuleFactory<'copies'> = () => ({ port: notPorted('copies') });
