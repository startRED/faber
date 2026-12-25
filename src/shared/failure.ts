// How a command fails. Almost always it is an error key of the locale files (`error.*`), which crosses as plain text; a few
// add the field or the pairs the key is about, and cross as `{ key, detail, data }`. The screen reads both.
import type { Failure } from './screen.ts';

/** Thrown by anything a command runs. The message is the key, so a log stays readable; it never carries a person's text. */
export class Fail extends Error {
  readonly key: string;
  readonly detail: string | undefined;
  readonly data: unknown;
  constructor(key: string, detail?: string, data?: unknown) {
    super(key);
    this.name = 'Fail';
    this.key = key;
    this.detail = detail;
    this.data = data;
  }
}

/** The failure as it crosses to the screen, the command line and the AI's tools. */
export const failureOnWire = (fail: Fail): string | Failure => {
  if (fail.detail === undefined && fail.data === undefined) return fail.key;
  return { key: fail.key, ...(fail.detail === undefined ? {} : { detail: fail.detail }), ...(fail.data === undefined ? {} : { data: fail.data }) };
};
