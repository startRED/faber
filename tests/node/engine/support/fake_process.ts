// A CLI that answers each message written to it with the lines a test gives; no program runs.
import type { DriverProcess } from '../../../../src/drivers/process.ts';

export interface FakeProcess extends DriverProcess {
  readonly wrote: readonly unknown[];
  readonly killed: () => boolean;
}
export const fakeProcess = (answers: (message: unknown) => readonly unknown[]): FakeProcess => {
  const wrote: unknown[] = [];
  let [killed, line] = [false, (_line: string): void => {}];
  let exit = (): void => {};
  return {
    wrote,
    killed: () => killed,
    stdin: {
      async write(text) {
        // A real CLI reads nothing of a line that has no end.
        if (!text.endsWith('\n')) return;
        const message: unknown = JSON.parse(text);
        wrote.push(message);
        for (const answer of answers(message)) {
          if (answer === 'exit') exit();
          else queueMicrotask(() => line(typeof answer === 'string' ? answer : JSON.stringify(answer)));
        }
      },
    },
    onLine: (listener) => void (line = listener),
    onExit: (listener) => void (exit = listener),
    kill: async () => (killed = true),
    ended: async () => ({ code: '0', stderr: '' }),
  };
};
