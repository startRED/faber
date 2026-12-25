// Timing shared by the two browser shells. Each conversation keeps its latest pending edit. Times are milliseconds of one
// steady clock, passed in.
import { localAppUrl } from '../browser.ts';

export const DEBOUNCE = 1500;
export const RELOAD_INTERVAL = 3000;
export const CAPTURE_INTERVAL = 10_000;

export function local(url: string): boolean {
  const host = localAppUrl(url)?.hostname;
  return host === 'localhost' || host === '127.0.0.1';
}

export class Clock<T> {
  private pending: { at: number; tab: T } | null = null;
  private waiting = false;
  private last: number | null = null;
  private shot: number | null = null;

  edited(now: number, tab: T): void {
    this.pending = { at: now + DEBOUNCE, tab };
  }

  start(live: boolean): boolean {
    if (!live || this.waiting || !this.pending) return false;
    this.waiting = true;
    return true;
  }

  deadline(): number | null {
    if (!this.pending) return null;
    return this.last === null ? this.pending.at : Math.max(this.pending.at, this.last + RELOAD_INTERVAL);
  }

  pause(): void {
    this.waiting = false;
  }

  takeReady(now: number): T | null {
    const at = this.deadline();
    if (at === null || now < at || !this.pending) return null;
    this.waiting = false;
    const { tab } = this.pending;
    this.pending = null;
    return tab;
  }

  newerEdit(): boolean {
    return this.pending !== null;
  }

  reloaded(now: number): void {
    this.last = now;
  }

  captureAt(settled: number): number {
    return this.shot === null ? settled : Math.max(settled, this.shot + CAPTURE_INTERVAL);
  }

  captured(now: number): void {
    this.shot = now;
  }
}

export type ReloadClocks = Map<string, Clock<null>>;
