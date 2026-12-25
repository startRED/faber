/** What runs by itself in the installed app, and the command line's own start. */
export const APP: string[];
export const CLI: string;
/** Puts what goes into the package in `to`; `screen` is the built screen. */
export function stageApp(to: string, version: string, smoke: boolean, screen?: string): void;
/** The files `entries` need, or an error that names what the package lacks. */
export function packedFor(entries: string[], staged: string): string[];
