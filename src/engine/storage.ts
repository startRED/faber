// The data folder: what it holds and moving it.
// contract: a stub until its lane fills it. Keep the exported name and type.
import type { LeafFactory } from '../contract/ports.ts';

export const storage: LeafFactory<'storage'> = () => ({ handlers: {} });
