type Result = { name: string; ok: boolean; message: string; ms: number };
export function options(argv: string[]): { filter: string | undefined; shards: number; parts: number[]; jobs: number; app: string; build: boolean; out: string };
export function pageFilter(filter: string | undefined, part: number, shards: number, files?: string): string | undefined;
export function parseReport(text: string): Result[];
export function quarantine(text: string): Set<string>;
export function tolerated(env: Record<string, string | undefined>): boolean;
export function judge(results: Result[], run: { filter: string | undefined; listed: Set<string> }): { code: number; passed: number; failed: Result[]; held: Result[]; lines: string[] };
