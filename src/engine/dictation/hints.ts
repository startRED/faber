// Words the recogniser is steered toward: the person's own and names from the project, cut to what one request carries.
export const LIMIT = 400;
const ENTRY = 48;

const lower = (text: string): string => text.replace(/[A-Z]/g, (c) => c.toLowerCase());

export function hotwords(list: readonly string[]): string {
  const kept: string[] = [];
  let length = 0;
  for (const raw of list) {
    const words = raw.replace(/\p{Cc}/gu, ' ').split(/\p{White_Space}+/u).filter((word) => word !== '').join(' ');
    const entry = [...words].slice(0, ENTRY).join('').replace(/^[,\p{White_Space}]+|(?<![,\p{White_Space}])[,\p{White_Space}]+$/gu, '').replaceAll(',', ' ');
    if (!/[\p{Alphabetic}\p{N}]/u.test(entry) || kept.some((k) => lower(k) === lower(entry))) continue;
    const added = [...entry].length + (kept.length === 0 ? 0 : 2);
    if (length + added > LIMIT) break;
    length += added;
    kept.push(entry);
  }
  return kept.join(', ');
}
