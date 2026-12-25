// Runs inside the app's own page while it is measured (feel.mjs): what the browser itself says of frames and long tasks,
// and how long from an input until the frame that shows its effect is out. The same words run in both apps.
(() => {
  const round = (n) => Math.round(n * 10) / 10;
  /** After the next frame is drawn: a task asked for in the frame's callback runs once its layout and paint are done, and an
   *  urgent one before what the page itself left for after that frame. */
  const drawn = () => new Promise((done) => requestAnimationFrame(() => void scheduler.postTask(() => done(performance.now()), { priority: 'user-blocking' })));
  /** From a click to the first frame shown after it, as the browser itself says (in steps of 8 ms). */
  let clicked = null;
  new PerformanceObserver((list) => { for (const e of list.getEntries()) if (e.name === 'click') clicked = e.duration; }).observe({ type: 'event', durationThreshold: 16 });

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
        worstFrame: round(Math.max(0, ...frames)),
        longTasks: tasks.length, longTasksMs: round(tasks.reduce((a, b) => a + b, 0)), worstTask: round(Math.max(0, ...tasks)),
        slow: slowest(slow, 12),
      };
    },
    /** Waits for `event`, then says when the page first changed and when `done` first held, both once drawn. */
    watch(event, done) {
      window.__feelResult = new Promise((answer) => {
        const give = setTimeout(() => answer({ failed: `never happened: ${done ?? 'any change'}` }), 40_000);
        addEventListener(event, (from) => {
          const start = from.timeStamp;
          clicked = null;
          const before = phase?.tasks.length ?? 0;
          let first;
          const seen = new MutationObserver(() => { seen.disconnect(); first = drawn(); });
          seen.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
          const holds = done ?? (() => first !== undefined);
          const look = () => {
            if (!holds()) return void requestAnimationFrame(look);
            void drawn().then(async (at) => {
              clearTimeout(give);
              const changed = await (first ?? at);
              // The browser says it once the frame is on the screen, after a moment. Under 16 ms it says nothing.
              await new Promise((said) => setTimeout(said, 150));
              answer({ first: round(changed - start), done: round(at - start), shown: clicked, task: round(Math.max(0, ...(phase?.tasks.slice(before) ?? []))) });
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
