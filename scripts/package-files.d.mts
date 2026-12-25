export interface Place { at: string; open: boolean }
export function walk(folder: string, at?: string): string[];
export function readsOf(file: string, text: string): { imports: string[]; places: Place[] };
export function needsOf(entries: string[], where: { staged: string; source: string; elsewhere?: string[]; bundled?: string[] }): { needed: string[]; missing: string[] };
