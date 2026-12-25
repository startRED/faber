// Small readings of a JSON field that only Codex's messages need, beside those of `../json.ts`.
import { isObject } from '../json.ts';
import { trim } from '../text.ts';

/** The text when it is not empty. */
export const filled = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
/** The text when it holds more than white space. */
export const said = (v: unknown): string | undefined => (typeof v === 'string' && trim(v) !== '' ? v : undefined);
export const int = (v: unknown): number | undefined => (typeof v === 'number' && Number.isInteger(v) ? v : undefined);
/** Keys in the order the engine always wrote and walked them (a sorted map). */
export const keys = (v: unknown): string[] => (isObject(v) ? Object.keys(v).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)) : []);
/** A request id as the map key both sides agree on: 5 and "5" are the same request. */
export const idText = (id: unknown): string => (typeof id === 'string' ? id : JSON.stringify(id));
