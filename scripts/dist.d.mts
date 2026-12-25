/** What runs by itself in the installed app, and the command line's own start. */
export const APP: string[];
export const CLI: string;
/** What the test edition's uninstaller runs. */
export const EDITION_REMOVE: string;
/** Puts what goes into the package in `to`; `screen` is the built screen, and `edition` the test edition's name. */
export function stageApp(to: string, version: string, screen?: string, edition?: string): void;
/** The files `entries` need, or an error that names what the package lacks. */
export function packedFor(entries: string[], staged: string): string[];
/** The files the installer puts in place, in their order. */
export function fileList(files: string[]): string[];
/** Fixed manifests for the two installers that did not write one. */
export const previousFiles: { one: string[]; two: string[] };
/** Joins the app's scripts in `staged` into a few files: which were written, and the modules inside them. */
export function joinApp(staged: string): Promise<{ files: string[]; modules: string[] }>;
