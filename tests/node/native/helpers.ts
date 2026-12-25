// Shared by the native tests. These run real processes, pipes and files: that is what the addon is for, and the one
// exception to "unit tests spawn no process".
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Readable } from 'node:stream';
import type { TestContext } from 'node:test';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { openPty, processes, spawn } from '../../../src/native/index.ts';
import type { NativeChild, NativePty, SpawnOptions } from '../../../src/native/types.ts';

export const windows = process.platform === 'win32';

const endings = new WeakMap<TestContext, (() => void | Promise<void>)[]>();
/** Runs `end` with the test, last registered first: a folder goes only after what was held open in it. */
export function atEnd(t: TestContext, end: () => void | Promise<void>): void {
  let list = endings.get(t);
  if (!list) {
    const mine: (() => void | Promise<void>)[] = list = [];
    endings.set(t, mine);
    t.after(async () => { while (mine.length) await mine.pop()?.(); });
  }
  list.push(end);
}

/** A folder of the test's own, gone with it. */
export function folder(t: TestContext): string {
  const made = mkdtempSync(path.join(tmpdir(), 'faber-native-'));
  // A program that just ended may keep its file for a moment.
  atEnd(t, () => rm(made, { recursive: true, force: true, maxRetries: 20, retryDelay: 20 }));
  return made;
}

/** Node running `script`, ended with the test whatever happens. */
export async function node(t: TestContext, script: string, options: Partial<SpawnOptions> = {}): Promise<NativeChild> {
  const child = await spawn({ file: process.execPath, args: ['-e', script], ...options });
  atEnd(t, () => { child.close(); });
  return child;
}

/** Answers what every terminal must: Windows asks where the cursor is before it shows anything. */
export function answerCursor(pty: NativePty): void {
  pty.output.on('data', (part: Buffer) => { if (part.includes('\x1b[6n')) pty.input.write('\x1b[1;1R'); });
}

/** Node running `script` in a terminal. */
export async function terminal(cwd: string, script: string, env: Record<string, string> = {}): Promise<NativePty> {
  const pty = await openPty({ file: process.execPath, args: ['-e', script], cwd, env, cols: 90, rows: 30 });
  answerCursor(pty);
  return pty;
}

export async function all(stream: Readable): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const part of stream) parts.push(part as Buffer);
  return Buffer.concat(parts);
}

/** Reads until `wanted` appears and returns everything read so far, leaving the stream open. */
export function until(stream: Readable, wanted: string | RegExp): Promise<string> {
  return new Promise((resolve, reject) => {
    let seen = '';
    const found = (): boolean => (typeof wanted === 'string' ? seen.includes(wanted) : wanted.test(seen));
    const stop = (): void => { stream.off('data', data).off('close', ended); };
    const data = (part: Buffer): void => { seen += part.toString(); if (found()) { stop(); resolve(seen); } };
    const ended = (): void => { stop(); reject(new Error(`ended before ${String(wanted)}: ${JSON.stringify(seen)}`)); };
    stream.on('data', data).on('close', ended);
  });
}

export function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

export const pause = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

export async function eventually(check: () => boolean, what: string, withinMs = 20_000): Promise<void> {
  const deadline = performance.now() + withinMs;
  while (!check()) {
    if (performance.now() > deadline) throw new Error(`never happened: ${what}`);
    await pause(10);
  }
}

/**
 * A child that starts a grandchild sharing its output, says the grandchild's pid, and then does `after`. Detached, so Node's
 * own job does not end the grandchild with its parent: only ours can.
 */
export const parent = (after: string): string => `
  const { spawn } = require('node:child_process');
  const kid = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit', detached: true });
  kid.on('spawn', () => { process.stdout.write('kid ' + kid.pid + '\\n', () => { ${after} }); });`;
export const kidOf = (text: string): number => Number(/kid (\d+)/.exec(text)?.[1]);

/** Runs `use` while the `nth` socket Node is asked for cannot be made, and answers the file numbers handed over until then. */
export async function withBrokenSocket(nth: number, use: () => Promise<void>): Promise<number[]> {
  const real = net.Socket;
  const given: number[] = [];
  class Broken extends real {
    constructor(options: net.SocketConstructorOpts & { fd: number }) {
      if (given.push(options.fd) === nth) throw new Error('no socket');
      super(options);
    }
  }
  net.Socket = Broken as typeof net.Socket;
  syncBuiltinESMExports();
  try { await use(); } finally {
    net.Socket = real;
    syncBuiltinESMExports();
  }
  return given;
}

/** The programs this process started that still run. */
export async function ownChildren(): Promise<number[]> {
  return (await processes()).filter((one) => one.parent === process.pid).map((one) => one.pid);
}

/** Fails, after ending them, when programs started since `before` still run 10 s from now. */
export async function noneLeft(before: readonly number[]): Promise<void> {
  const deadline = performance.now() + 10_000;
  for (;;) {
    const left = (await ownChildren()).filter((pid) => !before.includes(pid));
    if (!left.length) return;
    if (performance.now() > deadline) {
      for (const pid of left) process.kill(pid);
      throw new Error(`still running: ${left.join(', ')}`);
    }
    await pause(20);
  }
}

/** A folder where running a batch file leaves the file `ran`, and the ways to name one that must all be refused. */
export function batchFolder(t: TestContext): { dir: string; refused: Record<string, string> } {
  const dir = folder(t);
  for (const name of ['run.cmd', 'tool.cmd']) writeFileSync(path.join(dir, name), '@echo off\r\necho x> "%~dp0ran"\r\n');
  mkdirSync(path.join(dir, 'folder.exe'));
  const at = (name: string): string => `${dir}\\${name}`;
  return {
    dir,
    refused: {
      [at('run.cmd')]: 'InvalidInput', [at('run.CMD. .')]: 'InvalidInput', [at('run.cmd\\.')]: 'InvalidInput', [at('run.cmd\\x\\..')]: 'InvalidInput',
      [at('run.cmd::$DATA')]: 'InvalidInput', [at('run.cmd\0.exe')]: 'InvalidInput',
      // Only `tool.cmd` is there, which a search through PATHEXT would find.
      [at('tool.exe')]: 'NotFound', [at('folder.exe')]: 'NotFound',
    },
  };
}

export const cmd = path.join(process.env.SystemRoot ?? '', 'System32', 'cmd.exe');

export function garbageCollector(): () => void {
  setFlagsFromString('--expose-gc');
  return runInNewContext('gc') as () => void;
}
