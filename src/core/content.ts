// What a tool returned besides plain words: pictures, resources, structured data. The drivers read the CLI's content blocks
// into `Part`s; the engine keeps a picture's bytes on disk, never in the conversation record.
import { valueText } from '../shared/codec/json.ts';
import type { Part } from '../shared/model.ts';
import { takeChars as take } from '../lib/text.ts';

/** How much of one result is kept. A picture past its size keeps its kind alone. */
export const MAX_PARTS = 16;
export const MAX_PART_TEXT = 16_000;
/** Characters of an address a server names: longer than any a person could read. */
export const MAX_PART_URI = 2048;
/** Characters of a media type: the longest registered ones are under this. */
export const MAX_PART_MIME = 128;
/** Base64 characters of one picture: about 4 MB of image. */
export const MAX_PART_IMAGE = 6 * 1024 * 1024;

/** Where the engine keeps the picture that is part `n` of the call `call`, in the conversation's detail pages. */
export const pictureKey = (call: string, n: number): string => `part:${n}:${call}`;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const field = (value: unknown, key: string): unknown => (isObject(value) && Object.hasOwn(value, key) ? value[key] : undefined);
const string = (v: unknown): string | null => (typeof v === 'string' ? v : null);

/** One content block in the shapes of MCP (Codex, Antigravity) and of Claude Code. */
export function fromBlock(block: unknown): Part | null {
  const kind = string(field(block, 'type'));
  switch (kind) {
    case null:
      return null;
    case 'text': {
      const text = string(field(block, 'text'));
      return text === null ? null : { type: 'text', text: take(text, MAX_PART_TEXT) };
    }
    case 'image': {
      const inner = field(block, 'source');
      const source = isObject(inner) ? inner : block;
      const mime = string(field(source, 'media_type')) ?? string(field(source, 'mimeType'));
      if (mime === null) return null;
      const data = string(field(source, 'data'));
      return { type: 'image', mime, ...(data !== null && Buffer.byteLength(data) <= MAX_PART_IMAGE ? { data } : {}) };
    }
    case 'resource':
    case 'resource_link': {
      const resource = kind === 'resource' ? field(block, 'resource') : block;
      const uri = string(field(resource, 'uri'));
      if (uri === null) return null;
      const mime = string(field(resource, 'mimeType'));
      if (uri.startsWith('ui://')) return { type: 'ui', uri, mime: mime ?? '' };
      const text = string(field(resource, 'text'));
      return {
        type: 'resource',
        uri,
        ...(mime === null ? {} : { mime }),
        ...(text === null ? {} : { text: take(text, MAX_PART_TEXT) }),
      };
    }
    // A kind Faber has no name for is shown as it came.
    default:
      return jsonPart(block);
  }
}

/** Structured data beside the blocks; none when there is none or it is larger than a part may be. */
export function jsonPart(value: unknown): Part | null {
  if (value === null || value === undefined || Buffer.byteLength(valueText(value)) > MAX_PART_TEXT) return null;
  return { type: 'json', value: structuredClone(value) };
}

/** The names a server chose, cut to their limits. */
function bounded(found: Part): Part {
  switch (found.type) {
    case 'image':
      return { ...found, mime: take(found.mime, MAX_PART_MIME) };
    case 'resource':
      return {
        ...found,
        uri: take(found.uri, MAX_PART_URI),
        ...(found.mime === undefined ? {} : { mime: take(found.mime, MAX_PART_MIME) }),
      };
    case 'ui':
      return { ...found, uri: take(found.uri, MAX_PART_URI), mime: take(found.mime, MAX_PART_MIME) };
    default:
      return found;
  }
}

/** The parts of a result worth keeping. Its words are left out: every driver already puts them in the step's output. */
export function parts(blocks: unknown, more: Iterable<Part | null> = []): Part[] {
  const all = [...(Array.isArray(blocks) ? blocks.map(fromBlock) : []), ...more];
  return all
    .filter((p): p is Part => p !== null && p.type !== 'text')
    .slice(0, MAX_PARTS)
    .map(bounded);
}
