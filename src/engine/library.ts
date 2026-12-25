// What is read from finished conversations and kept beside them: search, results, versions, pieces, groups, export.
// contract: a stub until its lane fills it. Keep the exported name and type.
import type { LeafFactory } from '../contract/ports.ts';

export const library: LeafFactory<'library'> = () => ({ handlers: {} });
