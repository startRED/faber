// The person's own terminals.
// contract: a stub until its lane fills it. Keep the exported name and type.
import type { LeafFactory } from '../contract/ports.ts';

export const terminals: LeafFactory<'terminals'> = () => ({ handlers: {} });
