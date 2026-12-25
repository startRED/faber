/** A project decision this conversation was given: by its place and content, or (from an older Faber) its first line. */
export type KeptDecision = string | { id: string; hash: string; files?: string[]; stale?: boolean };
