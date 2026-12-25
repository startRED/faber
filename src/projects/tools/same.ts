import { encode } from '../../shared/codec/json.ts';
import { toolItem } from '../../shared/codec/projects.ts';
import type { ToolItem } from '../../shared/projects.ts';

/** Two items are one only when every word of them is: a pin that moved is another item. */
export const sameItem = (a: ToolItem, b: ToolItem): boolean => encode(toolItem, a) === encode(toolItem, b);
