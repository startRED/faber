// Rules learned from work that ended well.
// contract: a stub until its lane fills it. Keep the exported name and type.
import type { LeafFactory } from '../contract/ports.ts';

export const lessons: LeafFactory<'lessons'> = () => ({ handlers: {} });
