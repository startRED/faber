// Helpers, reviews and questions on the side.
// contract: a stub until its lane fills it. Keep the exported name and type.
import type { ModuleFactory } from '../contract/ports.ts';
import { notPorted } from './not_ported.ts';

export const helpers: ModuleFactory<'helpers'> = () => ({ port: notPorted('helpers') });
