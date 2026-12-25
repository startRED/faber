// What Faber remembers: the global preferences, the notes of a project and the rules learned from work that ended well.
// contract: a stub until its lane fills it. Keep the exported name and type.
import type { LeafFactory } from '../contract/ports.ts';

export const memory: LeafFactory<'memory'> = () => ({ handlers: {} });
