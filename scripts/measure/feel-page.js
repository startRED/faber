// Runs inside the app's own page while it is measured (feel.mjs): what the browser itself says of frames and long tasks,
// and how long from an input until the frame that shows its effect is out. The same words run in both apps.
(() => {
  const round = (n) => Math.round(n * 10) / 10;
  /** When the frame that shows the page as it is now is drawn. A size is told in the frame's own layout, the frame under way when
   *  one is; an urgent task asked for there runs once the frame is painted, before whatever else the page has waiting. A
   *  message did not: an answer of the engine that waited too, and its drawing, came first and were counted. */
  const drawn = () => new Promise((done) => {
    const size = new ResizeObserver(() => {
      size.disconnect();
      void scheduler.postTask(() => done(performance.now()), { priority: 'user-blocking' });
    });
    size.observe(document.documentElement);
  });

  let phase = null;
  const slowest = (list, n) => list.sort((a, b) => b.ms - a.ms).slice(0, n);
  new PerformanceObserver((list) => {
    for (const { duration } of list.getEntries()) phase?.tasks.push(duration);
  }).observe({ type: 'longtask' });
  try {
    new PerformanceObserver((list) => {
      if (!phase) return;
      for (const entry of list.getEntries()) {
        const end = entry.startTime + entry.duration;
        phase.slow.push({
          ms: round(entry.duration),
          layoutAndPaint: entry.styleAndLayoutStart ? round(end - entry.styleAndLayoutStart) : 0,
          scripts: slowest(entry.scripts.map((s) => ({ ms: round(s.duration), forcedLayout: round(s.forcedStyleAndLayoutDuration), by: s.invoker, at: `${s.sourceFunctionName || ''}@${s.sourceURL.split('/').at(-1)}:${s.sourceCharPosition}` })), 3),
        });
      }
    }).observe({ type: 'long-animation-frame' });
  } catch { /* an older browser */ }

  const frame = (now) => {
    if (phase) {
      if (phase.last !== undefined) phase.frames.push(now - phase.last);
      phase.last = now;
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  window.__feel = {
    begin() { phase = { from: performance.now(), tasks: [], slow: [], frames: [] }; },
    /** What happened since `begin`. A frame is dropped when the next one came a whole screen refresh late. */
    end() {
      const { from, tasks, slow, frames } = phase;
      phase = null;
      const refresh = 1000 / 60;
      return {
        ms: round(performance.now() - from), frames: frames.length,
        dropped: frames.reduce((sum, ms) => sum + Math.max(0, Math.round(ms / refresh) - 1), 0),
        worstFrame: round(frames.reduce((a, b) => Math.max(a, b), 0)),
        longTasks: tasks.length, longTasksMs: round(tasks.reduce((a, b) => a + b, 0)), worstTask: round(tasks.reduce((a, b) => Math.max(a, b), 0)),
        slow: slowest(slow, 12),
      };
    },
    /** Waits for `event`, then says when the page first changed, when `mark` and when `done` first held, each once drawn. While a
     *  reply streams its own words are a change too: only `mark` is surely of the click. */
    watch(event, done, mark) {
      window.__feelResult = new Promise((answer) => {
        const give = setTimeout(() => answer({ failed: `never happened: ${done ?? 'any change'}` }), 40_000);
        addEventListener(event, (from) => {
          const start = from.timeStamp;
          let first;
          let marked;
          const seen = new MutationObserver(() => {
            first ??= drawn();
            if (mark?.()) marked ??= drawn();
            if (marked || !mark) seen.disconnect();
          });
          seen.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
          const holds = done ?? (() => first !== undefined);
          const look = () => {
            if (!holds()) return void requestAnimationFrame(look);
            void drawn().then(async (at) => {
              clearTimeout(give);
              const changed = await (first ?? at);
              seen.disconnect();
              answer({ first: round(changed - start), done: round(at - start), marked: mark && round((await (marked ?? at)) - start) });
            });
          };
          // In the same task as the change when it is made at once, else in the frame that brings it.
          queueMicrotask(() => setTimeout(look));
        }, { capture: true, once: true });
      });
      return true;
    },
    /** Every key: from the keyboard event to the drawn frame that has the letter. */
    keys(box) {
      const times = [];
      const down = (event) => {
        const before = box.value.length;
        const start = event.timeStamp;
        const look = () => (box.value.length > before ? void drawn().then((at) => times.push(round(at - start))) : void setTimeout(look, 1));
        setTimeout(look);
      };
      box.addEventListener('keydown', down, { capture: true });
      return () => { box.removeEventListener('keydown', down, { capture: true }); return times; };
    },
  };

  // The engine answers a small question ten times a second: a wait here is what a click would wait too.
  let ask = null;
  const engine = async () => {
    ask ??= await (window.__TAURI_INTERNALS__
      ? (command) => window.__TAURI_INTERNALS__.invoke(command)
      : new Promise((ready) => {
        const waiting = new Map();
        let next = 0;
        addEventListener('message', ({ data, ports }) => {
          if (data !== 'faber:port' || !ports[0]) return;
          ports[0].addEventListener('message', ({ data: said }) => { waiting.get(said.id)?.(); waiting.delete(said.id); });
          ready((command) => new Promise((done) => { const id = `feel-${next++}`; waiting.set(id, done); ports[0].postMessage({ id, command, args: {} }); }));
        });
        // The page and this script share the new port; the page answers only to its own numbers.
        window.faberShell.connect();
      }));
    return ask;
  };
  /** How long one command takes, seen from the screen. */
  window.__feel.ask = async (command) => {
    const asked = await engine();
    const from = performance.now();
    await asked(command);
    return round(performance.now() - from);
  };
  window.__feel.pings = async () => {
    await engine();
    const times = [];
    let on = true;
    const loop = (async () => {
      while (on) {
        const from = performance.now();
        await ask('asks');
        times.push(round(performance.now() - from));
        await new Promise((done) => setTimeout(done, 100));
      }
    })();
    return async () => { on = false; await loop; return times; };
  };
})();
