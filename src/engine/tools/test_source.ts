import type { Services } from '../../contract/ports.ts';

/**
 * The one server a test run downloads from (`FABER_SETUP_SOURCE`). It gives both a program and its checksum, so the installed app
 * takes it out of the engine's environment (desktop/testmode.ts): nothing the person's PC sets changes where a program comes from.
 */
export const testSource = (s: Pick<Services, 'test'>): string | undefined => (s.test ? process.env['FABER_SETUP_SOURCE']?.replace(/(?<!\/)\/+$/, '') : undefined);
