// Settings, the state of the app, and what the screen asks of Faber itself.
// contract: a stub until its lane fills it. Keep the exported name and type.
import type { LeafFactory } from '../contract/ports.ts';

export const app: LeafFactory<'app'> = () => ({ handlers: {} });
