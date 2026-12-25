// A value as a file a later Faber wrote would give it: with a field this one does not know.
import { type Codec, keepingUnknown } from '../../src/shared/codec/codec.ts';
import { decode, encode } from '../../src/shared/codec/json.ts';

const LATER = '"laterField":"stays"';
export const later = <T extends object>(codec: Codec<T>, value: T): T => decode(keepingUnknown(codec), encode(codec, value).replace(/\}$/, `,${LATER}}`));
/** How many such fields a file would keep of it. */
export const laterKept = <T>(codec: Codec<T>, value: T): number => encode(keepingUnknown(codec), value).split(LATER).length - 1;
