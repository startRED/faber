// What only the screen's checks may ask.
// contract: a stub until its lane fills it. Keep the exported name and type.
import type { LeafFactory } from '../contract/ports.ts';

export const testing: LeafFactory<'testing'> = () => ({ handlers: {} });
