// Declarations for the tests of scripts/reference-sync.mjs (tests/node/scripts/reference-sync.test.ts).
export function scrub(text: string): string;
export function scrubName(name: string): string;
export function isText(buf: Buffer): boolean;
export function readAsarHeader(buf: Buffer): {
  base: number;
  header: { files: Record<string, { files?: Record<string, { size: number; offset: string }> }> };
};
export function extractAsar(
  asarPath: string,
  targetDir: string,
  options?: { skip?: (rel: string) => boolean },
): { files: number; scrubbed: number; renamed: number };
export function copyTree(
  from: string,
  to: string,
  options?: { skip?: (rel: string) => boolean },
): { files: number; scrubbed: number; renamed: number };
export function findClaudeAppDir(): string | null;