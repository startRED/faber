// How the engine's memory is collected. Imported before anything else of the engine, so that nothing is made under other rules.
//
// Left alone, V8 lets the space for new objects grow to 64 MB while the engine starts, and lets what is dropped pile up until it
// is several times what is held: opening one big conversation after another took the app over 500 MB. A collection at
// twice what is held still peaked at 508 to 519 MB there; at half as much again it is 476 to 503, for the same processor time.
// A space of 2 MB saved nothing more. The window has no such settings: there they
// saved 80 MB at the peak and made the longest task of a click about a third longer.
//
// A utility process takes neither `execArgv` nor the `js-flags` of the app for its own heap, which exists before the first
// line runs. V8 reads the first and the last each time it decides, and `--max-semi-space-size` when a worker thread is made.
import { setFlagsFromString } from 'node:v8';

for (const flag of ['--semi-space-growth-factor=1', '--max-semi-space-size=8', '--heap-growing-percent=50']) setFlagsFromString(flag);
