// The CLI processes behind conversations: start, keep warm, compact, watch, let go.
// contract: a stub until its lane fills it. Keep the exported name and type.
import type { ModuleFactory } from '../contract/ports.ts';
import { notPorted } from './not_ported.ts';

export const sessions: ModuleFactory<'sessions'> = () => ({ port: notPorted('sessions') });
