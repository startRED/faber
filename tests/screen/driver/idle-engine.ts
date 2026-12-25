import { PerformanceObserver } from 'node:perf_hooks';

// The engine's worker is a thread, invisible in the process tree.
process.on('worker', (worker) => {
  const id = worker.threadId;
  worker.once('exit', (code) => console.error(`idle ${Date.now()} worker ${id} exit ${code}`));
});
new PerformanceObserver((list) => {
  for (const event of list.getEntries()) {
    console.error(`idle ${Math.round(performance.timeOrigin + event.startTime)} GC ${event.duration.toFixed(1)}ms`);
  }
}).observe({ entryTypes: ['gc'] });

await import('../../../src/host/main.ts');
