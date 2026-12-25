// How much room the history may take, in all and per folder. A part stays free for the recovery of a restore under way.
import { Fail } from '../../shared/failure.ts';

const MIB = 1024 * 1024;
export const FILE_LIMIT: number = 8 * MIB;
export const BASELINE_LIMIT: number = 64 * MIB;
export const PATH_LIMIT = 20_000;
export const TOTAL_LIMIT: number = 1024 * MIB;
export const FOLDER_LIMIT: number = 256 * MIB;
export const RECOVERY_RESERVE: number = 64 * MIB;
export const RETENTION: number = 30 * 24 * 60 * 60 * 1000;
/** The points one folder keeps. */
export const POINT_LIMIT = 100;

const storage = (): Fail => new Fail('error.rewind.storage');
export const isKey = (error: unknown, name: string): boolean => error instanceof Fail && error.key === `error.rewind.${name}`;
/** Whatever the disk said, a person reads that the history could not be used. */
export const asFail = (error: unknown): Fail => (error instanceof Fail ? error : storage());

export class Budget {
  total: number;
  free: number;
  readonly folders: Map<string, number>;
  constructor(free = 0, total = 0, folders: Map<string, number> = new Map()) {
    this.free = free;
    this.total = total;
    this.folders = folders;
  }
  of(folder: string): number {
    return this.folders.get(folder) ?? 0;
  }
  /** Is there room for a capture? Takes nothing yet: the parts of it reserve their own. */
  capture(folder: string, bytes: number, points: number): void {
    if (points >= POINT_LIMIT) throw new Fail('error.rewind.budget');
    if (this.free < TOTAL_LIMIT) throw new Fail('error.rewind.space');
    this.reserve(folder, bytes, false);
    this.change(folder, bytes, 0);
  }
  reserve(folder: string, bytes: number, recovery: boolean): void {
    const kept = recovery ? 0 : RECOVERY_RESERVE;
    if (this.total + bytes > TOTAL_LIMIT - kept || this.of(folder) + bytes > FOLDER_LIMIT - kept) throw new Fail('error.rewind.budget');
    this.change(folder, 0, bytes);
  }
  change(folder: string, before: number, after: number): void {
    const [total, own] = [this.total - before, this.of(folder) - before];
    if (total < 0 || own < 0) throw storage();
    this.total = total + after;
    this.folders.set(folder, own + after);
  }
}
