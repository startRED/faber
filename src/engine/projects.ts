// The projects, their rules, notes, limits and environments.
// contract: a stub until its lane fills it. Keep the exported name and type.
import type { ModuleFactory } from '../contract/ports.ts';
import { notPorted } from './not_ported.ts';

export const projects: ModuleFactory<'projects'> = () => ({ port: notPorted('projects') });
