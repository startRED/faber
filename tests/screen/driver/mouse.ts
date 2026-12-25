// The window as Windows sees it, through mouse.ps1. The commands that move the real mouse are for the proof of a hosted machine.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { createInterface } from 'node:readline';

export interface Mouse {
  /** What Windows takes each point of the page for: 1 is the page, 2 the title bar. */
  hit(points: ReadonlyArray<readonly [number, number]>): Promise<number[]>;
  /** The person's mouse and keyboard, by the words of mouse.ps1. */
  do(...words: Array<string | number>): Promise<string>;
  window(): Promise<{ left: number; top: number; width: number; height: number; maximized: boolean; systemMenu: boolean }>;
  close(): void;
}

export async function mouseOver(pid: number): Promise<Mouse> {
  const child = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(import.meta.dirname, 'mouse.ps1'), '-Process', String(pid)], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const answer = async (): Promise<string> => {
    const { value, done } = await lines.next();
    if (done) throw new Error('mouse.ps1 ended');
    if (value.startsWith('error')) throw new Error(value);
    return value;
  };
  const say = (words: string): Promise<string> => {
    child.stdin.write(`${words}\n`);
    return answer();
  };
  await answer();
  return {
    hit: async (points) => (await say(`hit ${points.flat().join(' ')}`)).split(' ').map(Number),
    do: (...words) => say(words.join(' ')),
    async window() {
      const [left = 0, top = 0, width = 0, height = 0, zoomed, menu] = (await say('window')).split(' ').map(Number);
      return { left, top, width, height, maximized: zoomed === 1, systemMenu: menu === 1 };
    },
    close: () => child.stdin.end(),
  };
}
