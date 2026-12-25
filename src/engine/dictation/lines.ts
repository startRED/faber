// The lines a worker said, taken one at a time.
export const queue = (): { push(line: string): void; close(): void; next(): Promise<string | null> } => {
  const said: string[] = [];
  const waiting: ((line: string | null) => void)[] = [];
  let closed = false;
  return {
    push(line) {
      const take = waiting.shift();
      if (take) take(line);
      else said.push(line);
    },
    close() {
      closed = true;
      for (const take of waiting.splice(0)) take(null);
    },
    next() {
      const line = said.shift();
      if (line !== undefined) return Promise.resolve(line);
      return closed ? Promise.resolve(null) : new Promise((done) => waiting.push(done));
    },
  };
};
