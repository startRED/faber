// Dictation on this PC.
// contract: a stub until its lane fills it. Keep the exported name and type.
import type { LeafFactory } from '../contract/ports.ts';

export const dictation: LeafFactory<'dictation'> = () => ({ handlers: {} });
