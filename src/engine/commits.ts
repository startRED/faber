// What the files of a conversation changed, and committing it. (`changes` is the module that can take changes back.)
// contract: a stub until its lane fills it. Keep the exported name and type.
import type { LeafFactory } from '../contract/ports.ts';

export const commits: LeafFactory<'commits'> = () => ({ handlers: {} });
