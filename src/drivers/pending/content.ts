// What a tool returned besides plain words: pictures, resources, structured data.
// contract-request: belongs to src/core/content.ts (engine-core/src/content.rs).
import { MAX_PART_IMAGE, type Part } from '../contract.ts';
import { at, isObject, list, str, valueText } from '../json.ts';
import { byteLength, take } from '../text.ts';

/** How much of one result is kept. A picture past its size keeps its kind alone. */
export const MAX_PARTS = 16;
const MAX_PART_TEXT = 16_000;
const MAX_PART_URI = 2048;
const MAX_PART_MIME = 128;

/** Structured data beside the blocks; none when there is none or it is larger than a part may be. */
export const jsonPart = (value: unknown): Part[] =>
  value !== null && value !== undefined && byteLength(valueText(value)) <= MAX_PART_TEXT ? [{ type: 'json', value }] : [];

const image = (block: unknown): Part[] => {
  const source = isObject(at(block, 'source')) ? at(block, 'source') : block;
  const mime = str(at(source, 'media_type')) ?? str(at(source, 'mimeType'));
  if (mime === undefined) return [];
  const data = str(at(source, 'data'));
  return [{ type: 'image', mime: take(mime, MAX_PART_MIME), ...(data !== undefined && byteLength(data) <= MAX_PART_IMAGE && { data }) }];
};
const resource = (from: unknown): Part[] => {
  const uri = str(at(from, 'uri'));
  if (uri === undefined) return [];
  const mime = str(at(from, 'mimeType'));
  const cutUri = take(uri, MAX_PART_URI);
  const cutMime = mime === undefined ? undefined : take(mime, MAX_PART_MIME);
  if (uri.startsWith('ui://')) return [{ type: 'ui', uri: cutUri, mime: cutMime ?? '' }];
  const words = str(at(from, 'text'));
  return [
    {
      type: 'resource',
      uri: cutUri,
      ...(cutMime !== undefined && { mime: cutMime }),
      ...(words !== undefined && { text: take(words, MAX_PART_TEXT) }),
    },
  ];
};
/** One content block in the shapes of MCP and of Claude Code. Words are left out: the step's output has them. */
const fromBlock = (block: unknown): Part[] => {
  switch (at(block, 'type')) {
    case 'text':
      return [];
    case 'image':
      return image(block);
    case 'resource':
      return resource(at(block, 'resource'));
    case 'resource_link':
      return resource(block);
    default:
      // A kind Faber has no name for is shown as it came.
      return typeof at(block, 'type') === 'string' ? jsonPart(block) : [];
  }
};

/** The parts of a result worth keeping. */
export const parts = (blocks: unknown, more: readonly Part[] = []): Part[] => [...list(blocks).flatMap(fromBlock), ...more].slice(0, MAX_PARTS);
