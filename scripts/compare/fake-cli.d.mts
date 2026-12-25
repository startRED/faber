export function load(file: string): unknown[];
export class Replay {
  constructor(entries: unknown[], any?: boolean);
  feed(msg: object): object[];
  mismatches: string[];
}
